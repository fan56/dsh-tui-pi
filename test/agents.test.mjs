/**
 * `/agents` panel & host `dsh-subagent-registry` toggle/external-`agy` tests
 * (src/agents.ts → lib/agents.js). Runs against built lib/.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { SettingsConflictError } from '@deepseek-ai/dsh-settings'
import {
  AGY_AGENT_NAME,
  AGY_MODEL_FAMILIES,
  AGY_THINKING_VALUES,
  SUBAGENT_REGISTRY_NS,
  computeDisabledAgents,
  mutateSubagentRegistry,
  openAgentManager,
  readSubagentRegistryState,
  setAgentEnabled,
  setAgentSwitch,
  setAgyBackground,
  setAgyModel,
  setAgyThinking,
} from '../lib/agents.js'
import { initI18n, setLocale } from '../lib/i18n/index.js'
import { darkTheme } from '../lib/theme/index.js'

initI18n({ id: 'en' })
setLocale('en')

const stripAnsi = line => line.replace(/\x1b\[[0-9;]*m/g, '')

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

/** Fake cordis Context + `settings` service for `dsh-subagent-registry`. */
function makeRegistryContext(initialValue = {}, options = {}) {
  const ctx = new Context()
  const {
    includeNamespace = true,
    writable = true,
    initialRevision = 1,
    conflictOnce = false,
    conflictAlways = false,
    conflictInjectedDisabled,
    conflictInjectedSwitches,
    hostError,
    exposeService = true,
  } = options

  let state = clone(initialValue)
  let revision = initialRevision
  let remainingConflicts = conflictOnce ? 1 : 0
  const calls = []

  const settings = {
    writable,
    describe() {
      if (!includeNamespace) return []
      return [{ ns: SUBAGENT_REGISTRY_NS, revision, value: clone(state) }]
    },
    async mutate(ns, ops, expectedRevision) {
      calls.push({ ns, ops: clone(ops), expectedRevision, revision })
      if (hostError !== undefined) {
        throw new Error(hostError)
      }
      if (conflictAlways || remainingConflicts > 0) {
        if (remainingConflicts > 0) remainingConflicts--
        if (Array.isArray(conflictInjectedDisabled)) {
          state = { ...state, disabledAgents: [...conflictInjectedDisabled] }
        }
        if (conflictInjectedSwitches !== undefined) {
          state = { ...state, agentSwitches: clone(conflictInjectedSwitches) }
        }
        revision += 1
        throw new SettingsConflictError('stale revision')
      }
      if (expectedRevision !== undefined && expectedRevision !== revision) {
        throw new SettingsConflictError('revision mismatch')
      }
      const next = { ...state }
      for (const op of ops) {
        if (op.op === 'set' && op.path.length === 1) {
          next[op.path[0]] = clone(op.value)
        } else if (op.op === 'unset' && op.path.length === 1) {
          delete next[op.path[0]]
        }
      }
      state = next
      revision += 1
    },
  }

  if (exposeService) {
    ctx.provide('settings', settings)
  }

  return {
    ctx,
    getState: () => clone(state),
    getRevision: () => revision,
    calls,
  }
}

/** Fake pi-tui TUI capturing overlays via PanelHost.showOverlay. */
function makeFakeTui() {
  const overlays = []
  let unfocused = 0
  const activeTop = () => {
    for (let i = overlays.length - 1; i >= 0; i--) {
      if (overlays[i].visible) return overlays[i]
    }
    return undefined
  }
  const tui = {
    showOverlay(component) {
      const entry = { component, visible: true }
      overlays.push(entry)
      return {
        hide() { entry.visible = false },
      }
    },
    requestRender() {},
  }
  return {
    tui,
    restoreFocus: () => { unfocused += 1 },
    focusCount: () => unfocused,
    render(width = 110) {
      const top = activeTop()
      assert.ok(top !== undefined, 'expected an active overlay')
      return top.component.render(width).map(stripAnsi).join('\n')
    },
    async press(key) {
      const top = activeTop()
      assert.ok(top !== undefined, `cannot send key ${JSON.stringify(key)} with no active overlay`)
      top.component.handleInput(key)
      // Flush microtasks + async mutate turns
      await new Promise(resolve => setImmediate(resolve))
      await new Promise(resolve => setImmediate(resolve))
    },
    hasActiveOverlay: () => activeTop() !== undefined,
  }
}

async function withTempHome(files, fn) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tui-pi-agents-'))
  const agentsPath = join(root, 'agents')
  mkdirSync(agentsPath, { recursive: true })
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(agentsPath, name), content, 'utf8')
  }
  const prevDshHome = process.env.DSH_HOME
  const prevHome = process.env.HOME
  process.env.DSH_HOME = root
  process.env.HOME = root
  try {
    return await fn({ root, agentsPath })
  } finally {
    if (prevDshHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevDshHome
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
    rmSync(root, { recursive: true, force: true })
  }
}

const OLDFOX_MD = [
  '---',
  'name: oldfox',
  'display_name: Old Fox',
  'description: "Advisor role for review"',
  'model: deepseek/deepseek-chat',
  'deep: 2',
  '---',
  '',
  'You are Old Fox.',
].join('\n') + '\n'

const WORKHORSE_MD = [
  '---',
  'name: workhorse',
  'description: "Implementation worker"',
  'deep: 1',
  '---',
  '',
  'You are Workhorse.',
].join('\n') + '\n'

// ------------------------------------------------ pure settings helper tests --

test('readSubagentRegistryState: absent service / absent ns / normal / null agyThinking / read-only', () => {
  const noService = makeRegistryContext({}, { exposeService: false })
  assert.deepEqual(readSubagentRegistryState(noService.ctx), {
    available: false,
    writable: false,
    revision: undefined,
    disabledAgents: [],
    agyEnabled: false,
    agyModel: '',
    agyThinking: '',
    agyBackground: true,
    agentSwitches: {},
  })

  const noNs = makeRegistryContext({}, { includeNamespace: false })
  assert.equal(readSubagentRegistryState(noNs.ctx).available, false)

  const populated = makeRegistryContext({
    disabledAgents: [' workhorse ', '', 'workhorse', 'oldfox', 42],
    agyEnabled: true,
    agyModel: ' gemini-4-neon ',
    agyThinking: null,
    agyBackground: false,
    agentSwitches: {
      oldfox: { model: 'openai/gpt-5.4', thinking: 'high' },
      agy: { model: 'ignored/model' },
    },
  }, { writable: false, initialRevision: 7 })
  assert.deepEqual(readSubagentRegistryState(populated.ctx), {
    available: true,
    writable: false,
    revision: 7,
    disabledAgents: ['workhorse', 'oldfox'],
    agyEnabled: true,
    agyModel: 'gemini-4-neon',
    agyThinking: '',
    agyBackground: false,
    agentSwitches: {
      oldfox: { model: 'openai/gpt-5.4', thinking: 'high' },
    },
  })
})

test('computeDisabledAgents: toggles idempotently while preserving order', () => {
  assert.deepEqual(computeDisabledAgents(['a', 'b'], 'c', false), ['a', 'b', 'c'])
  assert.deepEqual(computeDisabledAgents(['a', 'b'], 'b', false), ['a', 'b'])
  assert.deepEqual(computeDisabledAgents(['a', 'b', 'c'], 'b', true), ['a', 'c'])
  assert.deepEqual(computeDisabledAgents(['a', 'c'], 'b', true), ['a', 'c'])
})

test('registry mutators: file toggle, external agy atomic toggle, conflict merge, double conflict, host refusal, read-only & unavailable', async () => {
  // File agent toggle only updates disabledAgents
  const fileHarness = makeRegistryContext({ disabledAgents: [] })
  const r1 = await setAgentEnabled(fileHarness.ctx, 'oldfox', false, false)
  assert.equal(r1.ok, true)
  assert.deepEqual(fileHarness.getState().disabledAgents, ['oldfox'])
  assert.equal(fileHarness.getState().agyEnabled, undefined)

  // External agy atomic toggle syncs agyEnabled + disabledAgents
  const agyHarness = makeRegistryContext({ agyEnabled: false, disabledAgents: ['agy', 'oldfox'] })
  const onRes = await setAgentEnabled(agyHarness.ctx, AGY_AGENT_NAME, true, true)
  assert.equal(onRes.ok, true)
  assert.equal(agyHarness.getState().agyEnabled, true)
  assert.deepEqual(agyHarness.getState().disabledAgents, ['oldfox'])

  const offRes = await setAgentEnabled(agyHarness.ctx, AGY_AGENT_NAME, false, true)
  assert.equal(offRes.ok, true)
  assert.equal(agyHarness.getState().agyEnabled, false)
  assert.deepEqual(agyHarness.getState().disabledAgents, ['oldfox', 'agy'])

  // Model / thinking / background writers write exact types (never null)
  await setAgyModel(agyHarness.ctx, 'claude-opus-5-5')
  await setAgyThinking(agyHarness.ctx, '')
  await setAgyBackground(agyHarness.ctx, false)
  assert.equal(agyHarness.getState().agyModel, 'claude-opus-5-5')
  assert.equal(agyHarness.getState().agyThinking, '')
  assert.equal(agyHarness.getState().agyBackground, false)

  // Conflict retry re-reads and merges concurrent change
  const conflictHarness = makeRegistryContext(
    { disabledAgents: [] },
    { conflictOnce: true, conflictInjectedDisabled: ['workhorse'] },
  )
  const merged = await setAgentEnabled(conflictHarness.ctx, 'oldfox', false, false)
  assert.equal(merged.ok, true)
  assert.equal(conflictHarness.calls.length, 2)
  assert.deepEqual(conflictHarness.getState().disabledAgents, ['workhorse', 'oldfox'])

  // Double conflict returns conflict error
  const alwaysConflict = makeRegistryContext({ disabledAgents: [] }, { conflictAlways: true })
  const failedConflict = await mutateSubagentRegistry(alwaysConflict.ctx, () => [
    { op: 'set', path: ['disabledAgents'], value: ['oldfox'] },
  ])
  assert.equal(failedConflict.ok, false)
  assert.match(failedConflict.error, /concurrently/i)

  // Host refusal preserves exact error verbatim
  const refused = makeRegistryContext({}, {
    hostError: 'Configuration for "dsh-subagent-registry" is overridden by a home patch or command-line overlay',
  })
  const refusedRes = await setAgyBackground(refused.ctx, true)
  assert.equal(refusedRes.ok, false)
  assert.equal(refusedRes.error, 'Configuration for "dsh-subagent-registry" is overridden by a home patch or command-line overlay')

  // Read-only & unavailable decline before calling mutate
  const ro = makeRegistryContext({}, { writable: false })
  assert.equal((await setAgentEnabled(ro.ctx, 'oldfox', false)).ok, false)
  assert.equal(ro.calls.length, 0)
  assert.equal((await setAgentSwitch(ro.ctx, 'oldfox', { model: 'openai/gpt-5' })).ok, false)
  assert.equal(ro.calls.length, 0)
  const unavail = makeRegistryContext({}, { includeNamespace: false })
  assert.equal((await setAgentEnabled(unavail.ctx, 'oldfox', false)).ok, false)
  assert.equal(unavail.calls.length, 0)
  assert.equal((await setAgentSwitch(unavail.ctx, 'oldfox', { model: 'openai/gpt-5' })).ok, false)
  assert.equal(unavail.calls.length, 0)
})

test('setAgentSwitch: writes atomically, clears thinking without dropping model, preserves siblings, and retries conflict', async () => {
  const swHarness = makeRegistryContext({
    agentSwitches: { workhorse: { model: 'anthropic/claude-sonnet-4' } },
  })
  const w1 = await setAgentSwitch(swHarness.ctx, 'oldfox', { model: 'openai/gpt-5.4', thinking: 'high' })
  assert.equal(w1.ok, true)
  assert.deepEqual(swHarness.getState().agentSwitches, {
    workhorse: { model: 'anthropic/claude-sonnet-4' },
    oldfox: { model: 'openai/gpt-5.4', thinking: 'high' },
  })

  const w2 = await setAgentSwitch(swHarness.ctx, 'oldfox', { thinking: null })
  assert.equal(w2.ok, true)
  assert.deepEqual(swHarness.getState().agentSwitches, {
    workhorse: { model: 'anthropic/claude-sonnet-4' },
    oldfox: { model: 'openai/gpt-5.4' },
  })

  const conflictSw = makeRegistryContext(
    { agentSwitches: { oldfox: { model: 'openai/gpt-5.4' } } },
    {
      conflictOnce: true,
      conflictInjectedSwitches: {
        oldfox: { model: 'openai/gpt-5.4' },
        workhorse: { model: 'google/gemini-2.5-pro', thinking: 'medium' },
      },
    },
  )
  const w3 = await setAgentSwitch(conflictSw.ctx, 'oldfox', { thinking: 'low' })
  assert.equal(w3.ok, true)
  assert.equal(conflictSw.calls.length, 2)
  assert.deepEqual(conflictSw.getState().agentSwitches, {
    oldfox: { model: 'openai/gpt-5.4', thinking: 'low' },
    workhorse: { model: 'google/gemini-2.5-pro', thinking: 'medium' },
  })
})

// ----------------------------------------- interactive openAgentManager tests --

test('interactive: table renders STATE column, Space/e toggles file agent cleanly, and .md stays untouched', async () => {
  await withTempHome({ 'oldfox.md': OLDFOX_MD, 'workhorse.md': WORKHORSE_MD }, async ({ agentsPath }) => {
    const mdPath = join(agentsPath, 'oldfox.md')
    const mdBefore = readFileSync(mdPath, 'utf8')
    const harness = makeRegistryContext({ disabledAgents: [] })
    const fake = makeFakeTui()

    const managerPromise = openAgentManager(harness.ctx, fake.tui, darkTheme, fake.restoreFocus)
    const initial = fake.render(120)
    assert.match(initial, /STATE/)
    assert.match(initial, /● on.*Old Fox/)
    assert.match(initial, /○ off.*agy \[ext\]/)

    // Cursor starts on oldfox (alphabetical before workhorse, before agy)
    await fake.press(' ')
    assert.deepEqual(harness.getState().disabledAgents, ['oldfox'])
    let afterOff = fake.render(120)
    assert.match(afterOff, /saved oldfox → ○ off/)
    assert.match(afterOff, /▸\s+○ off\s+│ Old Fox/)
    assert.equal(readFileSync(mdPath, 'utf8'), mdBefore)

    // `e` toggles back on and keeps cursor on Old Fox
    await fake.press('e')
    assert.deepEqual(harness.getState().disabledAgents, [])
    let afterOn = fake.render(120)
    assert.match(afterOn, /saved oldfox → ● on/)
    assert.match(afterOn, /▸\s+● on\s+│ Old Fox/)

    await fake.press('\x1b') // Esc closes manager
    const summary = await managerPromise
    assert.match(summary ?? '', /oldfox/)
    assert.equal(fake.hasActiveOverlay(), false)
  })
})

test('interactive: file agent fields show enabled at row 0 and toggle via Enter / Space', async () => {
  await withTempHome({ 'oldfox.md': OLDFOX_MD }, async () => {
    const harness = makeRegistryContext({ disabledAgents: [] })
    const fake = makeFakeTui()

    const managerPromise = openAgentManager(harness.ctx, fake.tui, darkTheme, fake.restoreFocus)
    await fake.press('\r') // Enter opens Old Fox fields
    const fieldsView = fake.render(110)
    assert.match(fieldsView, /enabled\s+│ ✎ ● on/)
    assert.match(fieldsView, /model\s+│ ✎ deepseek\/deepseek-chat/)
    assert.match(fieldsView, /thinking/)
    assert.match(fieldsView, /deep\s+│ ✎ 2/)

    // Enter on row 0 toggles disabled; Space toggles back on, cursor stays at row 0
    await fake.press('\r')
    assert.deepEqual(harness.getState().disabledAgents, ['oldfox'])
    assert.match(fake.render(110), /▸ enabled\s+│ ✎ ○ off/)

    await fake.press(' ')
    assert.deepEqual(harness.getState().disabledAgents, [])
    assert.match(fake.render(110), /▸ enabled\s+│ ✎ ● on/)

    await fake.press('\x1b') // back to table
    await fake.press('\x1b') // close manager
    await managerPromise
  })
})

test('interactive: external agy fields edit enabled/model/thinking/background and ignore v', async () => {
  await withTempHome({ 'oldfox.md': OLDFOX_MD }, async () => {
    const harness = makeRegistryContext({
      disabledAgents: ['agy'],
      agyEnabled: false,
      agyModel: '',
      agyThinking: '',
      agyBackground: true,
    })
    const fake = makeFakeTui()

    // preselect = 'agy' focuses agy [ext] row immediately
    const managerPromise = openAgentManager(harness.ctx, fake.tui, darkTheme, fake.restoreFocus, AGY_AGENT_NAME)
    assert.match(fake.render(120), /▸\s+○ off\s+│ agy \[ext\]/)

    await fake.press('\r') // open agy fields
    const agyView = fake.render(110)
    assert.match(agyView, /agy \[ext\]/)
    assert.match(agyView, /enabled\s+│ ✎ ○ off/)
    assert.match(agyView, /model\s+│ ✎ \(agy default\)/)
    assert.match(agyView, /thinking\s+│ ✎ \(default\)/)
    assert.match(agyView, /background\s+│ ✎ on/)
    assert.equal(/\bdeep\b/.test(agyView), false)

    // `v` (body viewer) is ignored on external agy
    await fake.press('v')
    assert.match(fake.render(110), /agy \[ext\]/)
    assert.equal(/system prompt/.test(fake.render(110)), false)

    // Toggle enabled ON -> sets both agyEnabled=true and removes 'agy' from disabledAgents
    await fake.press(' ')
    assert.equal(harness.getState().agyEnabled, true)
    assert.deepEqual(harness.getState().disabledAgents, [])
    assert.match(fake.render(110), /▸ enabled\s+│ ✎ ● on/)

    // `m` opens model family picker; Down selects first family ('gemini-4-neon')
    await fake.press('m')
    assert.match(fake.render(110), /● agy model family/)
    await fake.press('\x1b[B') // down -> gemini-4-neon
    await fake.press('\r')
    assert.equal(harness.getState().agyModel, AGY_MODEL_FAMILIES[0])
    assert.match(fake.render(110), /model\s+│ ✎ gemini-4-neon/)

    // `m` again -> Up selects '(agy default)' -> writes ''
    await fake.press('m')
    await fake.press('\x1b[A') // up -> (agy default)
    await fake.press('\r')
    assert.equal(harness.getState().agyModel, '')

    // `t` opens thinking picker; Down x3 -> 'high' (['', 'low', 'medium', 'high', 'xhigh'])
    await fake.press('t')
    assert.match(fake.render(110), /● agy thinking level/)
    await fake.press('\x1b[B')
    await fake.press('\x1b[B')
    await fake.press('\x1b[B')
    await fake.press('\r')
    assert.equal(harness.getState().agyThinking, AGY_THINKING_VALUES[2])
    assert.match(fake.render(110), /thinking\s+│ ✎ high/)

    // `t` again -> PageUp back to '(default)' -> writes '' (never null)
    await fake.press('t')
    await fake.press('\x1b[5~')
    await fake.press('\r')
    assert.equal(harness.getState().agyThinking, '')

    // `d` and `b` toggle background
    await fake.press('d')
    assert.equal(harness.getState().agyBackground, false)
    assert.match(fake.render(110), /background\s+│ ✎ off/)
    await fake.press('b')
    assert.equal(harness.getState().agyBackground, true)

    await fake.press('\x1b') // back to table
    await fake.press('\x1b') // close
    await managerPromise
  })
})

test('interactive: conflict retry merges concurrent disabled agent and host refusal displays verbatim error', async () => {
  await withTempHome({ 'oldfox.md': OLDFOX_MD, 'workhorse.md': WORKHORSE_MD }, async () => {
    const conflictHarness = makeRegistryContext(
      { disabledAgents: [] },
      { conflictOnce: true, conflictInjectedDisabled: ['workhorse'] },
    )
    const fake1 = makeFakeTui()
    const p1 = openAgentManager(conflictHarness.ctx, fake1.tui, darkTheme, fake1.restoreFocus)
    await fake1.press(' ') // disable oldfox while workhorse was disabled concurrently
    assert.deepEqual(conflictHarness.getState().disabledAgents, ['workhorse', 'oldfox'])
    const rendered1 = fake1.render(120)
    assert.match(rendered1, /○ off\s+│ Old Fox/)
    assert.match(rendered1, /○ off\s+│ workhorse/)
    await fake1.press('\x1b')
    await p1

    const refusedHarness = makeRegistryContext(
      { disabledAgents: [] },
      { hostError: 'Configuration for "dsh-subagent-registry" is overridden by a home patch or command-line overlay' },
    )
    const fake2 = makeFakeTui()
    const p2 = openAgentManager(refusedHarness.ctx, fake2.tui, darkTheme, fake2.restoreFocus)
    await fake2.press(' ')
    const rendered2 = fake2.render(160)
    assert.match(rendered2, /✘ Configuration for "dsh-subagent-registry" is overridden by a home patch or command-line/)
    assert.deepEqual(refusedHarness.getState().disabledAgents, [])
    await fake2.press('\x1b')
    await p2
  })
})

test('interactive: user agy.md (valid or broken) shadows built-in external agy with zero duplicate row', async () => {
  const validUserAgy = '---\nname: agy\ndescription: "User agy file"\ndeep: 1\n---\nbody\n'
  await withTempHome({ 'agy.md': validUserAgy }, async () => {
    const harness = makeRegistryContext({ agyEnabled: true, disabledAgents: [] })
    const fake = makeFakeTui()
    const p = openAgentManager(harness.ctx, fake.tui, darkTheme, fake.restoreFocus)
    const view = fake.render(120)
    assert.equal(view.includes('agy [ext]'), false)
    assert.match(view, /User agy file/)
    await fake.press('\x1b')
    await p
  })

  await withTempHome({ 'agy.md': 'not valid frontmatter\n', 'oldfox.md': OLDFOX_MD }, async () => {
    const harness = makeRegistryContext({ agyEnabled: true, disabledAgents: [] })
    const fake = makeFakeTui()
    const p = openAgentManager(harness.ctx, fake.tui, darkTheme, fake.restoreFocus)
    const view = fake.render(120)
    assert.equal(view.includes('agy [ext]'), false)
    assert.match(view, /Old Fox/)
    await fake.press('\x1b')
    await p
  })
})

test('interactive: zero .md files opens table when agy is exposed (l <-> limits), or limits when absent', async () => {
  // Zero files + registry present -> opens table with agy [ext]; l -> limits; Esc -> table
  await withTempHome({}, async () => {
    const harness = makeRegistryContext({ agyEnabled: false, disabledAgents: [] })
    const fake = makeFakeTui()
    const p = openAgentManager(harness.ctx, fake.tui, darkTheme, fake.restoreFocus)
    assert.match(fake.render(120), /agy \[ext\]/)
    await fake.press('l')
    assert.match(fake.render(120), /⚙ subagent/)
    await fake.press('\x1b') // back to table (not closed because items.length > 0)
    assert.match(fake.render(120), /agy \[ext\]/)
    await fake.press('\x1b') // closes
    await p
  })

  // Zero files + registry absent -> opens limits directly
  await withTempHome({}, async () => {
    const noReg = makeRegistryContext({}, { includeNamespace: false })
    const fake = makeFakeTui()
    const p = openAgentManager(noReg.ctx, fake.tui, darkTheme, fake.restoreFocus)
    assert.match(fake.render(120), /⚙ subagent/)
    await fake.press('\x1b')
    await p
  })
})

test('interactive: degrades honestly when registry is absent or read-only, and preserves state on reopen', async () => {
  await withTempHome({ 'oldfox.md': OLDFOX_MD }, async () => {
    const absent = makeRegistryContext({}, { includeNamespace: false })
    const fake1 = makeFakeTui()
    const p1 = openAgentManager(absent.ctx, fake1.tui, darkTheme, fake1.restoreFocus)
    assert.match(fake1.render(120), /—\s+│ Old Fox/)
    await fake1.press(' ')
    assert.match(fake1.render(120), /✘ host settings do not expose dsh-subagent-registry/)
    await fake1.press('\x1b')
    await p1

    const ro = makeRegistryContext({ disabledAgents: ['oldfox'], agyEnabled: true, agyModel: 'gemini-4-neon' }, { writable: false })
    const fake2 = makeFakeTui()
    const p2 = openAgentManager(ro.ctx, fake2.tui, darkTheme, fake2.restoreFocus)
    await fake2.press(' ')
    assert.match(fake2.render(120), /✘ host settings are read-only/)
    await fake2.press('\x1b')
    await p2

    // Persist then reopen: second open sees updated state from settings.describe()
    const shared = makeRegistryContext({ disabledAgents: [], agyEnabled: false, agyModel: '' })
    const first = makeFakeTui()
    const pf = openAgentManager(shared.ctx, first.tui, darkTheme, first.restoreFocus)
    await first.press(' ') // disable oldfox
    await first.press('\x1b[B') // down -> agy [ext]
    await first.press(' ') // enable agy
    await first.press('\r') // open agy fields
    await first.press('m')
    await first.press('\x1b[B') // gemini-4-neon
    await first.press('\r')
    await first.press('\x1b')
    await first.press('\x1b')
    await pf

    const second = makeFakeTui()
    const ps = openAgentManager(shared.ctx, second.tui, darkTheme, second.restoreFocus)
    const reopened = second.render(120)
    assert.match(reopened, /○ off\s+│ Old Fox/)
    assert.match(reopened, /● on\s+│ agy \[ext\]\s+│ gemini-4-neon/)
    await second.press('\x1b')
    await ps
  })
})

test('interactive: agentSwitches override frontmatter, show source labels, and refuse edits without fallback when unavailable', async () => {
  await withTempHome({ 'oldfox.md': OLDFOX_MD }, async ({ agentsPath }) => {
    const mdBefore = readFileSync(join(agentsPath, 'oldfox.md'), 'utf8')
    const harness = makeRegistryContext({
      disabledAgents: [],
      agentSwitches: { oldfox: { model: 'openai/gpt-5.4', thinking: 'high' } },
    })
    const fake = makeFakeTui()
    const p = openAgentManager(harness.ctx, fake.tui, darkTheme, fake.restoreFocus, 'oldfox')
    await fake.press('\r')
    const switchedFields = fake.render(120)
    assert.match(switchedFields, /model\s+│ ✎ openai\/gpt-5\.4 \[switch\]/)
    assert.match(switchedFields, /thinking\s+│ ✎ high \[switch\]/)
    assert.match(switchedFields, /agentSwitches/)
    await fake.press('\x1b')
    await fake.press('\x1b')
    await p

    // When registry settings are unavailable, pressing m/t refuses honestly without touching .md
    const noReg = makeRegistryContext({}, { includeNamespace: false })
    const fakeNoReg = makeFakeTui()
    const p2 = openAgentManager(noReg.ctx, fakeNoReg.tui, darkTheme, fakeNoReg.restoreFocus, 'oldfox')
    await fakeNoReg.press('\r')
    const unavailFields = fakeNoReg.render(120)
    assert.match(unavailFields, /model\s+│ deepseek\/deepseek-chat \[frontmatter\]/)
    assert.equal(/model\s+│ ✎/.test(unavailFields), false)
    await fakeNoReg.press('m')
    assert.match(fakeNoReg.render(120), /✘ host settings do not expose dsh-subagent-registry/)
    assert.equal(readFileSync(join(agentsPath, 'oldfox.md'), 'utf8'), mdBefore)
    await fakeNoReg.press('\x1b')
    await fakeNoReg.press('\x1b')
    await p2
  })
})

test('interactive: zh-CN localization renders agy [外部], ● 开启, ○ 关闭 and table Space toggles agy atomically', async () => {
  await withTempHome({ 'oldfox.md': OLDFOX_MD }, async () => {
    setLocale('zh-CN')
    try {
      const harness = makeRegistryContext({ disabledAgents: ['agy'], agyEnabled: false })
      const fake = makeFakeTui()
      const p = openAgentManager(harness.ctx, fake.tui, darkTheme, fake.restoreFocus)
      const view = fake.render(120)
      assert.match(view, /● 开启.*Old Fox/)
      assert.match(view, /○ 关闭.*agy \[外部\]/)

      // Move to agy row and toggle ON directly from the table
      await fake.press('\x1b[B')
      await fake.press(' ')
      assert.equal(harness.getState().agyEnabled, true)
      assert.deepEqual(harness.getState().disabledAgents, [])
      assert.match(fake.render(120), /▸\s+● 开启\s+│ agy \[外部\]/)

      // Toggle back OFF from the table
      await fake.press('e')
      assert.equal(harness.getState().agyEnabled, false)
      assert.deepEqual(harness.getState().disabledAgents, ['agy'])

      await fake.press('\x1b')
      await p
    } finally {
      setLocale('en')
    }
  })
})
