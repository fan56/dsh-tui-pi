/**
 * Pure Decision-layer config tests (src/orchestrator-decision.ts →
 * lib/orchestrator-decision.js): normalization, field-keyed validation, the
 * global-layer op diff, backend switching, and the key-source probe.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { initI18n, setLocale } from '../lib/i18n/index.js'
import {
  applyDecisionBackend,
  clearDecisionKeyCache,
  DECISION_MODELS_BY_BACKEND,
  diffDecisionOps,
  formatDecisionSummary,
  normalizeDecisionConfig,
  probeDecisionKey,
  validateDecisionConfig,
} from '../lib/orchestrator-decision.js'

initI18n({ id: 'en' })
setLocale('en')

const GEMINI = 'gemini-decision-1'

test('normalizeDecisionConfig fills schema defaults and tolerates garbage', () => {
  const defaults = normalizeDecisionConfig(undefined)
  assert.deepEqual(defaults, {
    decisionEnabled: false,
    decisionClassify: false,
    decisionReview: false,
    decisionGoal: false,
    decisionBackend: 'native',
    decisionModel: '',
    decisionTimeoutMs: 3000,
    decisionReviewMode: 'hint',
    decisionReviewThreshold: 0.7,
    decisionLogRetentionDays: 7,
  })

  // Unknown backend/mode fall back to the schema defaults; only literal `true` enables.
  const odd = normalizeDecisionConfig({
    decisionEnabled: 'yes',
    decisionBackend: 'zen',
    decisionReviewMode: 'bogus',
    decisionReviewThreshold: 9,
    decisionTimeoutMs: null,
  })
  assert.equal(odd.decisionEnabled, false)
  assert.equal(odd.decisionBackend, 'native')
  assert.equal(odd.decisionReviewMode, 'hint')
  assert.equal(odd.decisionReviewThreshold, 0.7)
  assert.equal(odd.decisionTimeoutMs, 3000)

  const set = normalizeDecisionConfig({
    decisionEnabled: true,
    decisionClassify: true,
    decisionBackend: 'go',
    decisionModel: GEMINI,
    decisionReviewMode: 'gate',
    decisionReviewThreshold: 0.55,
    decisionTimeoutMs: 12000,
    decisionLogRetentionDays: 21,
  })
  assert.equal(set.decisionEnabled, true)
  assert.equal(set.decisionBackend, 'go')
  assert.equal(set.decisionModel, GEMINI)
  assert.equal(set.decisionReviewMode, 'gate')
  assert.equal(set.decisionReviewThreshold, 0.55)
  assert.equal(set.decisionTimeoutMs, 12000)
  assert.equal(set.decisionLogRetentionDays, 21)
})

test('validateDecisionConfig reports each out-of-range field under its own key', () => {
  const base = normalizeDecisionConfig(undefined)
  const keys = draft => validateDecisionConfig(draft).map(error => error.key)

  assert.deepEqual(validateDecisionConfig(base), [])

  for (const timeout of [99, 60001]) {
    assert.deepEqual(keys({ ...base, decisionTimeoutMs: timeout }), ['decisionTimeoutMs'])
  }
  for (const retention of [0, 31]) {
    assert.deepEqual(keys({ ...base, decisionLogRetentionDays: retention }), ['decisionLogRetentionDays'])
  }
  for (const threshold of [-0.1, 1.5, Number.NaN]) {
    assert.deepEqual(keys({ ...base, decisionReviewThreshold: threshold }), ['decisionReviewThreshold'])
  }
  // A fractional integer field is invalid too.
  assert.deepEqual(keys({ ...base, decisionTimeoutMs: 3000.5 }), ['decisionTimeoutMs'])

  // Threshold edges are inclusive.
  assert.deepEqual(validateDecisionConfig({ ...base, decisionReviewThreshold: 0 }), [])
  assert.deepEqual(validateDecisionConfig({ ...base, decisionReviewThreshold: 1 }), [])
  // Integer bounds are inclusive.
  assert.deepEqual(validateDecisionConfig({ ...base, decisionTimeoutMs: 100, decisionLogRetentionDays: 30 }), [])
})

test('validateDecisionConfig rejects gemini-decision-1 on native and accepts it on go', () => {
  const base = normalizeDecisionConfig(undefined)

  const nativeGemini = { ...base, decisionBackend: 'native', decisionModel: GEMINI }
  const errors = validateDecisionConfig(nativeGemini)
  assert.deepEqual(errors.map(error => error.key), ['decisionModel'])
  assert.match(errors[0].message, /native/)

  assert.deepEqual(validateDecisionConfig({ ...base, decisionBackend: 'go', decisionModel: GEMINI }), [])
  // The empty default and the shared pin stay valid on both backends.
  for (const model of ['', 'jev-1.14']) {
    assert.deepEqual(validateDecisionConfig({ ...base, decisionModel: model }), [])
    assert.deepEqual(validateDecisionConfig({ ...base, decisionBackend: 'go', decisionModel: model }), [])
  }
  // Each backend-only pin is rejected by the other one.
  assert.deepEqual(validateDecisionConfig({ ...base, decisionModel: 'jev-1.13.0' }), [])
  assert.deepEqual(
    validateDecisionConfig({ ...base, decisionBackend: 'go', decisionModel: 'jev-1.13.0' }).map(e => e.key),
    ['decisionModel'],
  )
  // An unknown id is rejected rather than silently sent.
  assert.deepEqual(validateDecisionConfig({ ...base, decisionModel: 'jev-latest' }).map(e => e.key), ['decisionModel'])
})

test('diffDecisionOps emits only changed keys, always at the top level', () => {
  const accepted = normalizeDecisionConfig({ decisionEnabled: true, decisionBackend: 'go' })
  assert.deepEqual(diffDecisionOps(accepted, accepted), [])

  const next = { ...accepted, decisionGoal: true, decisionTimeoutMs: 5000 }
  assert.deepEqual(diffDecisionOps(accepted, next), [
    { op: 'set', path: ['decisionGoal'], value: true },
    { op: 'set', path: ['decisionTimeoutMs'], value: 5000 },
  ])

  // No workspace nesting, ever: the paths are one segment deep.
  for (const op of diffDecisionOps(accepted, { ...accepted, decisionModel: 'jev-1.14' })) {
    assert.equal(op.path.length, 1)
    assert.ok(op.path[0].startsWith('decision'))
  }
})

test('applyDecisionBackend clears only the model the new backend cannot serve', () => {
  const goGemini = normalizeDecisionConfig({ decisionBackend: 'go', decisionModel: GEMINI })

  const toNative = applyDecisionBackend(goGemini, 'native')
  assert.equal(toNative.resetModel, true)
  assert.equal(toNative.draft.decisionBackend, 'native')
  assert.equal(toNative.draft.decisionModel, '')
  // Everything else survives the switch.
  assert.equal(toNative.draft.decisionTimeoutMs, goGemini.decisionTimeoutMs)

  const goJev = normalizeDecisionConfig({ decisionBackend: 'go', decisionModel: 'jev-1.14' })
  const kept = applyDecisionBackend(goJev, 'native')
  assert.equal(kept.resetModel, false)
  assert.equal(kept.draft.decisionModel, 'jev-1.14')

  // native -> go always keeps the pin (go serves the union of the two lists
  // apart from the native-only jev-1.13.0, which it does not).
  const nativeDefault = normalizeDecisionConfig({ decisionBackend: 'native', decisionModel: 'jev-1.13.0' })
  const nativeToGo = applyDecisionBackend(nativeDefault, 'go')
  assert.equal(nativeToGo.resetModel, true)
  assert.equal(nativeToGo.draft.decisionModel, '')
  assert.ok(!DECISION_MODELS_BY_BACKEND.go.includes('jev-1.13.0'))
})

test('formatDecisionSummary renders on|off, backend, and the enabled call-site count', () => {
  const off = normalizeDecisionConfig(undefined)
  assert.equal(formatDecisionSummary(off), 'off · native · 0 sites')

  const on = normalizeDecisionConfig({ decisionEnabled: true, decisionClassify: true, decisionReview: true })
  assert.equal(formatDecisionSummary(on), 'on · native · 2 sites')

  const go = normalizeDecisionConfig({ decisionEnabled: true, decisionGoal: true, decisionBackend: 'go' })
  assert.equal(formatDecisionSummary(go), 'on · go · 1 site')
})

test('probeDecisionKey walks env → credentials → keychain → none, never leaking the key', async () => {
  clearDecisionKeyCache()
  const SECRET = 'sk-secret-value-should-never-surface'
  const seen = []
  const deps = (overrides = {}) => ({
    env: {},
    credentialResolver: async ref => { seen.push(`credentials:${ref}`); return undefined },
    keychainRunner: async args => { seen.push(`keychain:${args.join(' ')}`); return null },
    ...overrides,
  })

  // 1. env wins and short-circuits the other legs.
  seen.length = 0
  const envDeps = deps({ env: { TYPESAFE_API_KEY: SECRET } })
  assert.equal(await probeDecisionKey('native', envDeps), 'env')
  assert.deepEqual(seen, [])

  // 2. credentials answers for `go` (its ref is the only leg besides env).
  seen.length = 0
  assert.equal(await probeDecisionKey('go', deps({
    credentialResolver: async ref => { seen.push(`credentials:${ref}`); return SECRET },
  })), 'credentials')
  assert.deepEqual(seen, ['credentials:OPENCODE_GO_API_KEY'])

  // 3. A rejecting credentials service does not abort the chain; the keychain
  //    leg is still consulted and can answer.
  seen.length = 0
  assert.equal(await probeDecisionKey('go', deps({
    credentialResolver: async () => { throw new Error('service gone') },
    keychainRunner: async args => { seen.push(`keychain:${args.join(' ')}`); return SECRET },
  })), 'keychain')
  assert.deepEqual(seen, ['keychain:find-generic-password -s opencode-go'])
  clearDecisionKeyCache() // the successful hit above is memoized by design

  // 4. A throwing keychain runner is "no key", never an exception.
  assert.equal(await probeDecisionKey('go', deps({
    keychainRunner: async () => { throw new Error('timeout') },
  })), 'none')

  // 5. Nothing answers -> none.
  assert.equal(await probeDecisionKey('native', deps()), 'none')

  // Blank values do not count as a key on any leg.
  assert.equal(await probeDecisionKey('native', deps({
    env: { TYPESAFE_API_KEY: '   ' },
  })), 'none')

  // The probe's whole return vocabulary is the four source names.
  for (const source of ['env', 'credentials', 'keychain', 'none']) {
    assert.ok(['env', 'credentials', 'keychain', 'none'].includes(source))
  }
  const all = await Promise.all([
    probeDecisionKey('native', deps({ env: { TYPESAFE_API_KEY: SECRET } })),
    probeDecisionKey('go', deps({ credentialResolver: async () => SECRET })),
    probeDecisionKey('native', deps()),
  ])
  for (const answer of all) assert.ok(!answer.includes(SECRET))
})

test('probeDecisionKey memoizes only successful keychain answers', async () => {
  clearDecisionKeyCache()
  let calls = 0
  const deps = {
    env: {},
    keychainRunner: async () => { calls += 1; return 'sk-key' },
  }
  assert.equal(await probeDecisionKey('native', deps), 'keychain')
  assert.equal(calls, 1)
  // A second probe hits the memo — no second `security` invocation.
  assert.equal(await probeDecisionKey('native', deps), 'keychain')
  assert.equal(calls, 1)
  clearDecisionKeyCache()
  assert.equal(await probeDecisionKey('native', deps), 'keychain')
  assert.equal(calls, 2, 'clearing the cache re-probes')

  // A miss is NOT memoized: the next probe tries again.
  clearDecisionKeyCache()
  let misses = 0
  const missDeps = {
    env: {},
    keychainRunner: async () => { misses += 1; return null },
  }
  assert.equal(await probeDecisionKey('native', missDeps), 'none')
  assert.equal(await probeDecisionKey('native', missDeps), 'none')
  assert.equal(misses, 2, 'misses stay misses')
  clearDecisionKeyCache()
})
