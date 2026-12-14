/**
 * Per-workspace Orchestrator activation memory tests (orchestrator-autosave.ts).
 * A fake settings seam drives the whole flow — no TUI, no real settings file.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { initI18n, setLocale } from '../lib/i18n/index.js'
import { resetNoticeBridge, setNoticeSink } from '../lib/notice-bridge.js'
import { autoActivateSelection, rememberActivation } from '../lib/orchestrator-autosave.js'

initI18n({ id: 'en' })
setLocale('en')

const CWD = '/repo/a'

/** Settings values with the loop fully configured; `workspaces` per test. */
function orcValues(workspaces, extra = {}) {
  return {
    enabled: true,
    workspaceScoped: true,
    planner: { provider: 'zai', model: 'glm-5.4', effort: 'max' },
    executor: { provider: 'zai', model: 'glm-5.3-flash', effort: 'high' },
    workspaces,
    ...extra,
  }
}

/** Fake settings service: records mutate calls, optional failure injection. */
function fakeSettings(value, { revision = 7, failFirst = 0, failAlways = 0 } = {}) {
  const calls = []
  let remainingFirst = failFirst
  let remainingAlways = failAlways
  let currentRevision = revision
  return {
    calls,
    describe() {
      return [{ ns: 'dsh-orchestrator', value, revision: currentRevision }]
    },
    async mutate(ns, ops, rev) {
      calls.push({ ns, ops, rev })
      if (remainingAlways > 0) {
        remainingAlways -= 1
        throw Object.assign(new Error('write failed'), { name: 'SettingsConflictError' })
      }
      if (remainingFirst > 0) {
        remainingFirst -= 1
        currentRevision += 1
        throw Object.assign(new Error('conflict'), { name: 'SettingsConflictError' })
      }
      return undefined
    },
  }
}

function ctxWith(settings) {
  return { get: name => (name === 'settings' ? settings : undefined) }
}

test('autoActivateSelection: enabled cwd yields the virtual route, other cwd undefined', () => {
  const settings = fakeSettings(orcValues({ [CWD]: { enabled: true } }))
  assert.deepEqual(autoActivateSelection(ctxWith(settings), CWD), {
    provider: 'dsh-orchestrator',
    model: 'orchestrator',
  })
  assert.equal(autoActivateSelection(ctxWith(settings), '/repo/other'), undefined)
  assert.equal(autoActivateSelection({ get: () => undefined }, CWD), undefined)
})

// Regression guard for the Linux boot unload: settings.describe() re-emits
// `settings/document-updated`, and a failing host listener (the theme sink
// reaching applyTheme during its TDZ) surfaces as an AggregateError. At boot
// this call sits on runTui's synchronous path, so it must degrade to undefined
// instead of throwing into the render effect. Platform-independent by design.
test('autoActivateSelection: a describe() that throws AggregateError degrades to undefined without throwing', () => {
  const settings = {
    describe() {
      throw new AggregateError(
        [new Error('settings/document-updated listener failed')],
        'applyTheme temporal dead zone',
      )
    },
    async mutate() {},
  }
  let result
  assert.doesNotThrow(() => { result = autoActivateSelection(ctxWith(settings), CWD) })
  assert.equal(result, undefined)
})

test('rememberActivation: writes one workspace-enabled op at the current revision', async () => {
  const settings = fakeSettings(orcValues({}))
  await rememberActivation(ctxWith(settings), CWD)
  assert.equal(settings.calls.length, 1)
  assert.equal(settings.calls[0].ns, 'dsh-orchestrator')
  assert.equal(settings.calls[0].rev, 7)
  assert.deepEqual(settings.calls[0].ops, [
    { op: 'set', path: ['workspaces', CWD, 'enabled'], value: true },
  ])
})

test('rememberActivation: already-enabled cwd performs no write', async () => {
  const settings = fakeSettings(orcValues({ [CWD]: { enabled: true } }))
  await rememberActivation(ctxWith(settings), CWD)
  assert.equal(settings.calls.length, 0)
})

test('rememberActivation: retries once on a conflict', async () => {
  const settings = fakeSettings(orcValues({}), { failFirst: 1 })
  await rememberActivation(ctxWith(settings), CWD)
  assert.equal(settings.calls.length, 2, 'one failed attempt + one retry')
  assert.equal(settings.calls[1].rev, 8, 'retry uses the re-read revision')
})

test('rememberActivation: a second failure emits exactly one notice', async () => {
  resetNoticeBridge()
  const notices = []
  setNoticeSink(message => notices.push(message))
  const settings = fakeSettings(orcValues({}), { failAlways: 2 })
  await rememberActivation(ctxWith(settings), CWD)
  assert.equal(settings.calls.length, 2)
  assert.equal(notices.length, 1, 'exactly one notice')
  assert.match(notices[0], /workspace/i)
  resetNoticeBridge()
})

test('rememberActivation: missing settings service and empty cwd are no-ops', async () => {
  await rememberActivation({ get: () => undefined }, CWD)
  const settings = fakeSettings(orcValues({}))
  await rememberActivation(ctxWith(settings), '')
  assert.equal(settings.calls.length, 0)
})

test('rememberActivation: unscoped workspace writes nothing', async () => {
  const settings = fakeSettings(orcValues({}, { workspaceScoped: false }))
  await rememberActivation(ctxWith(settings), CWD)
  assert.equal(settings.calls.length, 0)
})

test('rememberActivation: a conflict resolved by another writer causes no second write and no notice', async () => {
  resetNoticeBridge()
  const notices = []
  setNoticeSink(message => notices.push(message))
  // First mutate conflicts; by the retry the workspace is already enabled
  // (someone else won the race) — so there is nothing left to write.
  const value = orcValues({})
  let calls = 0
  const settings = {
    describe() {
      return [{ ns: 'dsh-orchestrator', value, revision: 7 }]
    },
    async mutate(ns, ops, rev) {
      calls += 1
      // Simulate the other writer: flip the shared value to enabled.
      value.workspaces[CWD] = { enabled: true }
      throw Object.assign(new Error('conflict'), { name: 'SettingsConflictError' })
    },
  }
  await rememberActivation(ctxWith(settings), CWD)
  assert.equal(calls, 1, 'the retry must not fire an empty ops mutate')
  assert.equal(notices.length, 0, 'no misleading failure notice')
  resetNoticeBridge()
})
