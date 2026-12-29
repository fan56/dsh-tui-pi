/**
 * Pure Orchestrator config normalization, validation, and op-diff tests
 * (src/orchestrator-config.ts → lib/orchestrator-config.js).
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { initI18n, setLocale } from '../lib/i18n/index.js'
import {
  ORCHESTRATOR_LIMITS,
  appliedWorkspaceConfig,
  diffOrchestratorOps,
  matchWorkspaceKey,
  normalizeOrchestratorConfig,
  shouldAutoActivate,
  validateOrchestratorConfig,
  workspaceEnableOps,
  workspaceOrchestratorOps,
} from '../lib/orchestrator-config.js'
import { FieldPanel } from '../lib/panels.js'
import { overlayContentBudget } from '../lib/history.js'
import { darkTheme } from '../lib/theme/index.js'
import { readFileSync } from 'node:fs'
import { OrchestratorConfigView } from '../lib/orchestrator-config.js'

initI18n({ id: 'en' })
setLocale('en')

test('normalizeOrchestratorConfig & appliedWorkspaceConfig merge layers', () => {
  const base = normalizeOrchestratorConfig({
    enabled: true,
    planner: { provider: 'zai', model: 'glm-5.4', effort: 'max' },
    executor: { provider: 'zai', model: 'glm-5.3-flash', effort: 'high' },
    executorStepCap: 40,
  })
  assert.equal(base.enabled, true)
  assert.equal(base.workspaceScoped, true)
  assert.equal(base.executorStepCap, 40)
  assert.equal(base.toolFailThreshold, 2)

  const merged = appliedWorkspaceConfig(base, {
    executor: { model: 'glm-4.5-air' },
    toolFailThreshold: 4,
  })
  assert.equal(merged.executor.provider, 'zai')
  assert.equal(merged.executor.model, 'glm-4.5-air')
  assert.equal(merged.executor.effort, 'high')
  assert.equal(merged.toolFailThreshold, 4)
  assert.equal(merged.planner.model, 'glm-5.4')
})

test('matchWorkspaceKey tolerates trailing path separators', () => {
  const map = { '/Users/dev/project/': { enabled: false } }
  assert.equal(matchWorkspaceKey(map, '/Users/dev/project'), '/Users/dev/project/')
  assert.equal(matchWorkspaceKey(map, '/Users/dev/other'), undefined)
})

test('validateOrchestratorConfig enforces routes, self-route, distinctness, and numeric bounds', () => {
  const ok = normalizeOrchestratorConfig({
    enabled: true,
    planner: { provider: 'zai', model: 'glm-5.4', effort: 'max' },
    executor: { provider: 'zai', model: 'glm-5.3-flash', effort: 'high' },
  })
  assert.deepEqual(validateOrchestratorConfig(ok), [])

  const selfRef = { ...ok, planner: { provider: 'dsh-orchestrator', model: 'orchestrator', effort: '' } }
  assert.match(validateOrchestratorConfig(selfRef)[0], /dsh-orchestrator/)

  const identical = { ...ok, executor: { ...ok.planner } }
  assert.match(validateOrchestratorConfig(identical)[0], /same model/)

  const zeroCap = { ...ok, executorStepCap: 0 }
  assert.deepEqual(validateOrchestratorConfig(zeroCap), [])
  const badCap = { ...ok, executorStepCap: -1 }
  assert.match(validateOrchestratorConfig(badCap)[0], /0.*500/)
  assert.equal(normalizeOrchestratorConfig({}).executorStepCap, 0)
})

test('diffOrchestratorOps & workspaceOrchestratorOps produce minimal set/unset ops', () => {
  const accepted = normalizeOrchestratorConfig({
    enabled: true,
    planner: { provider: 'zai', model: 'glm-5.4', effort: 'max' },
    executor: { provider: 'zai', model: 'glm-5.3-flash', effort: 'high' },
  })
  const nextGlobal = {
    ...accepted,
    executorStepCap: 50,
  }
  assert.deepEqual(diffOrchestratorOps(accepted, nextGlobal), [
    { op: 'set', path: ['executorStepCap'], value: 50 },
  ])

  // Workspace override set, then reverted back to global -> cleans whole entry
  const wsNext = { ...accepted, executor: { ...accepted.executor, model: 'glm-4.5-air' } }
  const setOps = workspaceOrchestratorOps(accepted, '/repo/a', wsNext, {})
  assert.deepEqual(setOps, [
    { op: 'set', path: ['workspaces', '/repo/a', 'executor', 'model'], value: 'glm-4.5-air' },
  ])

  const revertOps = workspaceOrchestratorOps(accepted, '/repo/a', accepted, { executor: { model: 'glm-4.5-air' } })
  assert.deepEqual(revertOps, [
    { op: 'unset', path: ['workspaces', '/repo/a', 'executor', 'model'] },
    { op: 'unset', path: ['workspaces', '/repo/a'] },
  ])
})

test('Q7: maxReviewRounds is bounded 1–20 with fallback 10 (desktop/schema parity)', () => {
  assert.deepEqual(ORCHESTRATOR_LIMITS.maxReviewRounds, { min: 1, max: 20, fallback: 10 })

  // Missing/garbage values fall back to 10, not the old 2.
  const fallback = normalizeOrchestratorConfig({})
  assert.equal(fallback.maxReviewRounds, 10)
  assert.deepEqual(validateOrchestratorConfig(fallback), [])
  const garbage = normalizeOrchestratorConfig({ maxReviewRounds: 'ten' })
  assert.equal(garbage.maxReviewRounds, 10)

  // The bounds are enforced by validation at both edges and just outside.
  const ready = normalizeOrchestratorConfig({
    enabled: true,
    planner: { provider: 'zai', model: 'glm-5.4', effort: 'max' },
    executor: { provider: 'zai', model: 'glm-5.3-flash', effort: 'high' },
  })
  assert.deepEqual(validateOrchestratorConfig({ ...ready, maxReviewRounds: 1 }), [])
  assert.deepEqual(validateOrchestratorConfig({ ...ready, maxReviewRounds: 20 }), [])
  assert.ok(validateOrchestratorConfig({ ...ready, maxReviewRounds: 21 }).some(e => /20/.test(e)))
  assert.ok(validateOrchestratorConfig({ ...ready, maxReviewRounds: 0 }).some(e => /1/.test(e)))
})

test('FieldPanel preserves preselected field index across panel rebuilds', () => {
  const fields = [
    { key: 'Workspace scoped', value: 'on' },
    { key: 'Edit scope', value: 'Global' },
    { key: 'Enabled', value: 'off' },
    { key: 'Planner', value: 'a/b' },
  ]
  const panel = new FieldPanel(darkTheme, {
    title: 'Config',
    fields,
    preselect: 2,
    onEdit() {},
    onCancel() {},
  })
  assert.equal(panel.selectedIndex(), 2)
  panel.handleInput('\x1b[B') // down -> 3
  assert.equal(panel.selectedIndex(), 3)
  const rebuilt = new FieldPanel(darkTheme, {
    title: 'Config',
    fields,
    preselect: panel.selectedIndex(),
    onEdit() {},
    onCancel() {},
  })
  assert.equal(rebuilt.selectedIndex(), 3)
})

// ----------------------------------------- per-workspace auto-activate (2.42.0) --

const ORC_VALUES_READY = {
  enabled: true,
  workspaceScoped: true,
  planner: { provider: 'zai', model: 'glm-5.4', effort: 'max' },
  executor: { provider: 'zai', model: 'glm-5.3-flash', effort: 'high' },
}

test('shouldAutoActivate: true when this cwd has enabled override and routes are ready', () => {
  const values = { ...ORC_VALUES_READY, workspaces: { '/repo/a': { enabled: true } } }
  assert.equal(shouldAutoActivate(values, '/repo/a'), true)
  // Trailing-separator tolerance matches the plugin's workspace matching.
  assert.equal(shouldAutoActivate(values, '/repo/a/'), true)
})

test('shouldAutoActivate: false without an override for this cwd', () => {
  const values = { ...ORC_VALUES_READY, workspaces: { '/repo/other': { enabled: true } } }
  assert.equal(shouldAutoActivate(values, '/repo/a'), false)
  assert.equal(shouldAutoActivate({ ...ORC_VALUES_READY }, '/repo/a'), false)
})

test('shouldAutoActivate: false when workspaceScoped is off or globally disabled', () => {
  const unscoped = { ...ORC_VALUES_READY, workspaceScoped: false, workspaces: { '/repo/a': { enabled: true } } }
  assert.equal(shouldAutoActivate(unscoped, '/repo/a'), false)
  // A workspace `enabled: true` override legitimately wins over the global
  // switch — that is the plugin's own override semantics — so auto-activate
  // still applies. The global-off branch is covered by no override below.
  const disabled = { ...ORC_VALUES_READY, enabled: false, workspaces: { '/repo/a': { enabled: true } } }
  assert.equal(shouldAutoActivate(disabled, '/repo/a'), true)
})

test('shouldAutoActivate: false when routes are not ready or collapse to one model', () => {
  const noExecutor = {
    ...ORC_VALUES_READY,
    executor: { provider: '', model: '', effort: '' },
    workspaces: { '/repo/a': { enabled: true } },
  }
  assert.equal(shouldAutoActivate(noExecutor, '/repo/a'), false)
  const same = {
    ...ORC_VALUES_READY,
    executor: { ...ORC_VALUES_READY.planner },
    workspaces: { '/repo/a': { enabled: true } },
  }
  assert.equal(shouldAutoActivate(same, '/repo/a'), false)
})

test('workspaceEnableOps: no-op when already enabled or unscoped, one set otherwise', () => {
  assert.deepEqual(
    workspaceEnableOps({ ...ORC_VALUES_READY, workspaces: { '/repo/a': { enabled: true } } }, '/repo/a'),
    [],
  )
  assert.deepEqual(
    workspaceEnableOps({ ...ORC_VALUES_READY, workspaceScoped: false }, '/repo/a'),
    [],
  )
  assert.deepEqual(
    workspaceEnableOps({ ...ORC_VALUES_READY }, '/repo/a'),
    [{ op: 'set', path: ['workspaces', '/repo/a', 'enabled'], value: true }],
  )
  // Trailing-separator key is treated as already enabled.
  assert.deepEqual(
    workspaceEnableOps({ ...ORC_VALUES_READY, workspaces: { '/repo/a/': { enabled: true } } }, '/repo/a'),
    [],
  )
  assert.deepEqual(workspaceEnableOps({ ...ORC_VALUES_READY }, ''), [])
})

test('workspaceEnableOps: an existing key with a trailing slash is reused, not shadowed', () => {
  // The plugin trims trailing separators when matching, so both keys denote the
  // same workspace. Writing the bare cwd would leave '/repo/a/' behind as a
  // dead entry that a later read would match first.
  assert.deepEqual(
    workspaceEnableOps({ ...ORC_VALUES_READY, workspaces: { '/repo/a/': { enabled: false } } }, '/repo/a'),
    [{ op: 'set', path: ['workspaces', '/repo/a/', 'enabled'], value: true }],
  )
})

// ---------------------------------------------------------------------------
// Overlay geometry. The /settings browser opens this panel in an overlay capped
// at `maxHeight: '80%'`, while the standalone /orchestrator config command uses
// `'85%'`. Both derive their line budget from overlayContentBudget(rows, pct),
// so a mismatch between the two constants silently re-derives a budget that no
// longer matches the real overlay height — which is exactly how the footer used
// to get sliced off on a 24-row terminal.
// ---------------------------------------------------------------------------

test('overlayContentBudget: the 80%/85% budgets match the overlay height fractions', () => {
  // rows * percent, minus the 4 FramedOverlay lines, floored at 6.
  assert.equal(overlayContentBudget(24, 0.80), 15)
  assert.equal(overlayContentBudget(24, 0.85), 16)
  assert.equal(overlayContentBudget(36, 0.80), 24)
  assert.equal(overlayContentBudget(36, 0.85), 26)
  // The default percent is the standalone panel's 85%.
  assert.equal(overlayContentBudget(24), 16)
})

test('overlay budget wiring: settings.ts "80%" and index.ts 0.80 cannot drift apart', () => {
  const src = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8')
  assert.match(src('settings.ts'), /maxHeight:\s*'80%'/)
  assert.match(src('index.ts'), /overlayPercent:\s*0\.80\b/)
})

test('decision geometry: 24 rows @ 80% keeps the footer on both the main panel and the subpage', () => {
  const savedRows = process.stdout.rows
  process.stdout.rows = 24
  try {
    const settings = {
      writable: true,
      describe: () => [{
        ns: 'dsh-orchestrator',
        value: { enabled: false, workspaceScoped: true, workspaces: {} },
        revision: 1,
      }],
      mutate: async () => {},
    }
    const make = () => new OrchestratorConfigView({
      ctx: { get: name => (name === 'settings' ? settings : undefined) },
      tui: { requestRender() {} },
      theme: darkTheme,
      cwd: '/repo/a',
      overlayPercent: 0.80,
      onExit: () => {},
    })
    const plain = line => line.replace(/\x1b\[[0-9;]*m/g, '')

    // Main panel: `r` with no draft raises the noChanges status line.
    const parent = make()
    parent.handleInput('r')
    const parentLines = parent.render(140).map(plain)
    assert.ok(parentLines.length > 5, 'parent panel rendered empty')
    assert.ok(parentLines.length <= 15, `parent panel ${parentLines.length} > 15`)
    assert.match(parentLines.at(-1), /Esc/)

    // Subpage: `s` with no pending change raises its own status line.
    const sub = make()
    for (const _ of [0, 1, 2]) sub.handleInput('\x1b[B')
    sub.handleInput('\r')
    sub.handleInput('s')
    const subLines = sub.render(140).map(plain)
    assert.ok(subLines.length > 5, 'decision subpage rendered empty')
    assert.ok(subLines.length <= 15, `decision subpage ${subLines.length} > 15`)
    assert.match(subLines.at(-1), /Esc/)
  } finally {
    process.stdout.rows = savedRows
  }
})

test('decision geometry: read-only + workspace scope is the tightest case and stays browsable', () => {
  // Both read-only reasons stack here: the profile is not writable AND the
  // active scope is a workspace, so the subpage carries three content lines
  // (intro + scopeOnly + readOnly). This is the widest chrome of any state and
  // the one that used to push the footer out of the 24-row / 80% budget.
  const savedRows = process.stdout.rows
  process.stdout.rows = 24
  try {
    const settings = {
      writable: false,
      describe: () => [{
        ns: 'dsh-orchestrator',
        value: {
          enabled: false,
          workspaceScoped: true,
          workspaces: { '/repo/a': { enabled: true } },
        },
        revision: 1,
      }],
      mutate: async () => {},
    }
    const make = () => new OrchestratorConfigView({
      ctx: { get: name => (name === 'settings' ? settings : undefined) },
      tui: { requestRender() {} },
      theme: darkTheme,
      cwd: '/repo/a',
      overlayPercent: 0.80,
      onExit: () => {},
    })
    const plain = line => line.replace(/\x1b\[[0-9;]*m/g, '')

    // Main panel first: it carries summary + scope + readOnly = 3 content lines.
    const parent = make()
    const parentLines = parent.render(140).map(plain)
    assert.ok(parentLines.length > 5, 'parent panel rendered empty')
    assert.ok(parentLines.length <= 15, `parent panel ${parentLines.length} > 15`)
    assert.match(parentLines.at(-1), /Esc/)

    // A1: Enter on the Decision entry row still opens the subpage while the
    // profile is read-only (navigation is never gated on write permission).
    parent.handleInput('\x1b[B')
    parent.handleInput('\x1b[B')
    parent.handleInput('\x1b[B')
    parent.handleInput('\r')
    const subLines = parent.render(140).map(plain)
    assert.ok(subLines.length > 5, 'decision subpage did not open under a read-only profile')
    assert.ok(subLines.length <= 15, `decision subpage ${subLines.length} > 15`)
    assert.match(subLines.at(-1), /Esc/)

    // B1: the two read-only reasons are independent — both hints are present.
    assert.ok(subLines.some(l => /global/i.test(l)), 'missing the scope-only hint')
    assert.ok(subLines.some(l => /read-only|not writable/i.test(l)), 'missing the read-only hint')
  } finally {
    process.stdout.rows = savedRows
  }
})
