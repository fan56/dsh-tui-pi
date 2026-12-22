/**
 * Session retention lock — the startup janitor that prunes jsonl session
 * directories outside "300 kept / 90 days / 72h idle" when explicitly enabled
 * (src/retention.ts; OFF by default since 3.5.0). Pure
 * selector coverage (age/count boundaries, idle guard, the protected set
 * = current session ∪ pending /resume target), knob resolution through
 * the precedence chain (settings.yaml explicit > env > default, invalid
 * fallbacks, MAX_COUNT<=0 disable) plus fs integration: a real temp store
 * tree, real removals, bucket and stray-file safety, rm-failure
 * isolation, symlink skipping. Also the notice-bridge integration: the
 * pass and its settings warnings never write raw stderr; their messages
 * are held pending until a TUI registers its notice sink, delivered once,
 * dropped when none does (the bridge's own unit tests live in
 * test/notice-bridge.test.mjs).
 * Also the projection-cache sweep that rides the same pass (src/retention.ts
 * `sweepProjectionCache`): stale `session_projcache/<id>.json` records die
 * only past both C1 guards (readable store root + non-empty live set) and
 * the 72h freshness guard, batched 50 at a time with 200ms yields; live,
 * fresh, `.bak` and directory entries survive; failures are swallowed.
 * Runs against the built lib/ (pretest).
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readdir, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  RETENTION_MAX_AGE_DAYS,
  RETENTION_MAX_COUNT,
  RETENTION_MIN_IDLE_HOURS,
  RETENTION_MIN_IDLE_MS,
  collectRetentionCandidates,
  resolveRetentionConfig,
  runSessionRetention,
  runSessionRetentionOnce,
  selectRetentionDeletions,
  sessionStoreRoot,
} from '../lib/retention.js'
import {
  resetNoticeBridge,
  setNoticeSink,
  takePendingNotices,
} from '../lib/notice-bridge.js'

const DAY = 24 * 60 * 60 * 1000
const NOW = 1_800_000_000_000
const policy = (over = {}) => ({ maxCount: 3, maxAgeDays: 7, minIdleMs: RETENTION_MIN_IDLE_MS, now: NOW, ...over })
// Since 3.5.0 the janitor is off by default; passes that must actually run
// opt in explicitly through the settings seam.
const ENABLED = { readSettings: async () => ({ enabled: true }) }

const cand = (id, mtimeMs, dir = `/store/p/${id}`) => ({ id, dir, mtimeMs })

/**
 * Run fn with BOTH terminal-output channels captured — console.warn AND the
 * raw process.stderr.write it funnels into (a regression could bypass
 * console and write to the stream directly) — and return every captured
 * chunk. Nothing reaches the terminal while captured: the point is to
 * prove the alt-screen stays clean even before any sink exists.
 */
async function captureTerminalOutput(fn) {
  const chunks = []
  const originalWrite = process.stderr.write
  const originalWarn = console.warn
  process.stderr.write = chunk => { chunks.push(String(chunk)); return true }
  console.warn = (...args) => { chunks.push(args.join(' ') + '\n') }
  try {
    await fn()
  } finally {
    process.stderr.write = originalWrite
    console.warn = originalWarn
  }
  return chunks
}

// ------------------------------------------------------------- pure: age --

test('age rule deletes sessions strictly older than the window; the boundary survives', () => {
  const cutoff = NOW - 7 * DAY
  const doomed = selectRetentionDeletions(
    [cand('older', cutoff - 1), cand('exactly-at-cutoff', cutoff), cand('fresh', NOW)],
    policy(),
  )
  assert.deepEqual(doomed.map(c => c.id), ['older'])
})

test('age rule fires regardless of how many sessions exist', () => {
  // A single long-idle session is deleted even though the count cap (3)
  // is nowhere near reached — the two rules are a union.
  const doomed = selectRetentionDeletions([cand('lone-ancient', NOW - 8 * DAY)], policy())
  assert.deepEqual(doomed.map(c => c.id), ['lone-ancient'])
})

test('the shipped window keeps younger sessions and prunes only past it', () => {
  // The regression this suite pins: under an overly short window, a real
  // session idle for two weeks was deleted at startup before it could ever
  // be /resume'd. With the shipped window (RETENTION_MAX_AGE_DAYS), 15d/25d
  // sessions survive and only strictly-past-window ones are pruned.
  const cutoff = NOW - RETENTION_MAX_AGE_DAYS * DAY
  const pool = [
    cand('day15', NOW - 15 * DAY),
    cand('day25', NOW - 25 * DAY),
    cand('past-window', cutoff - 1),
  ]
  const doomed = selectRetentionDeletions(pool, policy({ maxAgeDays: RETENTION_MAX_AGE_DAYS }))
  assert.deepEqual(doomed.map(c => c.id), ['past-window'])
})

// ------------------------------------------------------------ pure: count --

test('count rule deletes beyond the cap only after the idle guard', () => {
  // Four sessions, all touched within the last hour: ranked, the 4th is
  // beyond cap 3 but IDLE-PROTECTED (mtime within the shipped guard) —
  // nothing dies.
  const recent = [cand('s1', NOW - 1000), cand('s2', NOW - 2000), cand('s3', NOW - 3000), cand('s4', NOW - 4000)]
  assert.deepEqual(selectRetentionDeletions(recent, policy()).map(c => c.id), [])
  // Same four, but idle strictly past the shipped guard: the count rule
  // now collects s4 only.
  const idle = recent.map(c => ({ ...c, mtimeMs: NOW - RETENTION_MIN_IDLE_MS - 1000 + c.mtimeMs - NOW }))
  assert.deepEqual(selectRetentionDeletions(idle, policy()).map(c => c.id), ['s4'])
})

test('count rule: the cap boundary is exact — rank maxCount survives, maxCount+1 dies', () => {
  // Cap 3 with sessions ranked 1..5, all idle beyond 72h but inside 7
  // days: only the two OLDEST (rank 4 and 5) are beyond the cap.
  const ranked = [1, 2, 3, 4, 5].map(i => cand(`s${i}`, NOW - i * DAY))
  assert.deepEqual(selectRetentionDeletions(ranked, policy()).map(c => c.id), ['s4', 's5'])
  // One fewer session than the cap: nothing is beyond rank 3.
  assert.deepEqual(selectRetentionDeletions(ranked.slice(0, 3), policy()), [])
})

test('both rules union: an old session inside the cap still dies via the age rule', () => {
  // 3 sessions, cap 3 (nothing beyond the cap), but two exceed 7 days.
  const doomed = selectRetentionDeletions(
    [cand('fresh', NOW), cand('day8', NOW - 8 * DAY), cand('day9', NOW - 9 * DAY)],
    policy(),
  )
  assert.deepEqual(doomed.map(c => c.id), ['day8', 'day9']) // pool order
})

test('count-rule idle boundary is exact: idle == 72h survives, idle > 72h dies', () => {
  const idleCutoff = NOW - RETENTION_MIN_IDLE_MS
  const doomed = selectRetentionDeletions(
    [cand('keep', NOW), cand('keep2', NOW - 1), cand('keep3', NOW - 2), cand('at-72h-exactly', idleCutoff), cand('just-past-72h', idleCutoff - 1)],
    policy(),
  )
  // 'at-72h-exactly' is rank 4 (beyond cap 3) but idle EXACTLY the guard
  // — the strict `<` keeps it (same boundary semantics as the age rule).
  // 'just-past-72h' is rank 5 and strictly older than the guard — dies.
  assert.deepEqual(doomed.map(c => c.id), ['just-past-72h'])
})

test('ranking is by mtime, not input order; ties break by id deterministically', () => {
  const shuffled = [cand('z-newest', NOW - 1 * DAY), cand('m-old', NOW - 5 * DAY), cand('a-oldest', NOW - 6 * DAY), cand('b-tied', NOW - 5 * DAY), cand('y-fresh', NOW - 1000)]
  // Ranked newest→oldest: y-fresh, z-newest, then the NOW-5d tie broken
  // by id (b-tied rank 3, m-old rank 4), a-oldest rank 5. Beyond cap 3:
  // m-old and a-oldest — both idle > 72h and inside 7 days (count rule,
  // not age). Output preserves input (pool) order.
  assert.deepEqual(selectRetentionDeletions(shuffled, policy()).map(c => c.id), ['m-old', 'a-oldest'])
})

// ------------------------------------------- pure: protected session set --

test('the current session is never deleted and never consumes a cap slot', () => {
  // Current is the OLDEST and beyond the cap — still exempt from both
  // rules.
  const doomed = selectRetentionDeletions(
    [cand('fresh', NOW), cand('fresh2', NOW - 1), cand('fresh3', NOW - 2), cand('the-current', NOW - 6 * DAY)],
    policy(),
    ['the-current'],
  )
  assert.deepEqual(doomed.map(c => c.id), [])
  // Slot-freedom check: 5 sessions, the current one the NEWEST (rank 1
  // material). See the second half below.
  const pool = [
    cand('the-current', NOW),
    cand('d1', NOW - 2 * DAY),
    cand('d2', NOW - 3 * DAY),
    cand('d3', NOW - 4 * DAY),
    cand('d4', NOW - 5 * DAY),
  ]
  const doomedIds = selectRetentionDeletions(pool, policy(), ['the-current']).map(c => c.id)
  // Only the oldest non-current session (d4) is beyond the cap: the
  // exempt current session does NOT consume one of the 3 slots — had it
  // ranked, d3 would have been pushed to rank 4 and deleted too.
  assert.deepEqual(doomedIds, ['d4'])
})

test('empty-string current session id is treated as absent', () => {
  const doomed = selectRetentionDeletions([cand('old', NOW - 8 * DAY)], policy(), [''])
  assert.deepEqual(doomed.map(c => c.id), ['old'])
})

test('an empty store selects nothing', () => {
  assert.deepEqual(selectRetentionDeletions([], policy()), [])
})

// ------------------------------------------------------------ pure: defaults --

test('shipped default constants are pinned numerically: 300 kept, 90 days, 72h idle guard', () => {
  assert.equal(RETENTION_MAX_COUNT, 300)
  assert.equal(RETENTION_MAX_AGE_DAYS, 90)
  assert.equal(RETENTION_MIN_IDLE_HOURS, 72)
  assert.equal(RETENTION_MIN_IDLE_MS, 72 * 60 * 60 * 1000)
})

test('defaults match the shipped policy: 300 kept, 90 days, 72h idle guard', () => {
  // RETENTION_MAX_COUNT + 5 hourly-staggered sessions (all idle-protected):
  // only the 5 ranked beyond the cap are collected. Verifies
  // RETENTION_MAX_COUNT is the real cap. The age rule is switched off
  // (infinite window) so the pool's 12-day span cannot leak age deletions
  // into what must stay a pure count-rule assertion.
  const pool = Array.from({ length: RETENTION_MAX_COUNT + 5 }, (_, i) => cand(`s${i}`, NOW - i * 60 * 60 * 1000))
  const doomed = selectRetentionDeletions(pool, policy({ maxCount: RETENTION_MAX_COUNT, maxAgeDays: Number.POSITIVE_INFINITY }), ['nope'])
  assert.equal(doomed.length, 5)
  assert.deepEqual(
    doomed.map(c => c.id).sort(),
    Array.from({ length: 5 }, (_, i) => `s${RETENTION_MAX_COUNT + i}`),
  )
})

// ------------------------------------------------------------ env knobs --

test('resolveRetentionConfig: defaults when the environment and settings are silent — OFF by default', () => {
  assert.deepEqual(resolveRetentionConfig({}), {
    maxCount: 300,
    maxAgeDays: 90,
    minIdleMs: 72 * 60 * 60 * 1000,
    enabled: false,
  })
  assert.deepEqual(resolveRetentionConfig({}, {}), {
    maxCount: 300,
    maxAgeDays: 90,
    minIdleMs: 72 * 60 * 60 * 1000,
    enabled: false,
  })
})

test('resolveRetentionConfig: enabled contract (explicit true/false, inference, invalid, maxCount<=0)', () => {
  // enabled: true with no other knobs uses the shipped 300/90/72 defaults.
  assert.deepEqual(resolveRetentionConfig({}, { enabled: true }), {
    maxCount: 300,
    maxAgeDays: 90,
    minIdleMs: 72 * 60 * 60 * 1000,
    enabled: true,
  })
  // enabled: false wins over every numeric knob (settings or env).
  assert.equal(
    resolveRetentionConfig({ DSH_TUI_RETENTION_MAX_COUNT: '5' }, { enabled: false, maxCount: 5, maxAgeDays: 10 }).enabled,
    false,
  )
  // enabled absent: any valid explicit numeric knob turns the pass on.
  assert.equal(resolveRetentionConfig({}, { maxAgeDays: 10 }).enabled, true)
  assert.equal(resolveRetentionConfig({ DSH_TUI_RETENTION_MIN_IDLE_HOURS: '12' }).enabled, true)
  // Migration promise: all three numeric keys configured with enabled omitted stays ON.
  assert.equal(resolveRetentionConfig({}, { maxCount: 300, maxAgeDays: 90, minIdleHours: 72 }).enabled, true)
  // enabled absent and no valid explicit numeric knob (empty or invalid): off.
  assert.equal(resolveRetentionConfig({ DSH_TUI_RETENTION_MAX_AGE_DAYS: 'abc' }, { maxCount: 1.5 }).enabled, false)
  // maxCount <= 0 forces off even with enabled: true.
  assert.equal(resolveRetentionConfig({}, { enabled: true, maxCount: 0 }).enabled, false)
  assert.equal(resolveRetentionConfig({ DSH_TUI_RETENTION_MAX_COUNT: '0' }, { enabled: true }).enabled, false)
})

test('resolveRetentionConfig: a non-boolean enabled emits one notice and counts as OFF', () => {
  resetNoticeBridge()
  const notices = []
  setNoticeSink(message => { notices.push(message) })
  try {
    const config = resolveRetentionConfig({ DSH_TUI_RETENTION_MAX_COUNT: '5' }, { enabled: 'yes' })
    assert.equal(config.enabled, false, 'invalid enabled is off even with explicit numeric knobs')
    assert.equal(notices.length, 1)
    assert.match(notices[0], /^settings dsh-tui\.retention\.enabled: invalid value "yes" — treating retention as disabled$/)
  } finally {
    resetNoticeBridge()
  }
})

test('resolveRetentionConfig: valid overrides apply; hours convert to ms', () => {
  assert.deepEqual(
    resolveRetentionConfig({
      DSH_TUI_RETENTION_MAX_COUNT: '5',
      DSH_TUI_RETENTION_MAX_AGE_DAYS: '30',
      DSH_TUI_RETENTION_MIN_IDLE_HOURS: '2.5',
    }),
    { maxCount: 5, maxAgeDays: 30, minIdleMs: 2.5 * 60 * 60 * 1000, enabled: true },
  )
  // A zero-hour idle guard is legal: the count rule fires immediately
  // past the cap (aggressive, but the user's explicit choice).
  assert.equal(resolveRetentionConfig({ DSH_TUI_RETENTION_MIN_IDLE_HOURS: '0' }).minIdleMs, 0)
})

test('resolveRetentionConfig: MAX_COUNT <= 0 disables retention; the knobs still resolve', () => {
  for (const raw of ['0', '-1']) {
    const config = resolveRetentionConfig({ DSH_TUI_RETENTION_MAX_COUNT: raw })
    assert.equal(config.enabled, false, raw)
    // The raw sentinel is preserved verbatim (nobody reads it — the
    // disabled pass returns before consuming any knob); the OTHER knobs
    // still resolve to their defaults.
    assert.equal(config.maxCount, Number(raw), raw)
    assert.equal(config.maxAgeDays, RETENTION_MAX_AGE_DAYS, raw)
  }
  assert.equal(resolveRetentionConfig({ DSH_TUI_RETENTION_MAX_COUNT: '12' }).enabled, true)
})

test('resolveRetentionConfig: invalid values fall back to the defaults', () => {
  // Non-numeric, empty, fractional count, or out of range (age must be
  // > 0, idle hours >= 0, count must be an integer) — a typo must never
  // silently widen or gut the policy.
  const bad = [
    { DSH_TUI_RETENTION_MAX_COUNT: 'abc' },
    { DSH_TUI_RETENTION_MAX_COUNT: '' },
    { DSH_TUI_RETENTION_MAX_COUNT: '100.5' },
    { DSH_TUI_RETENTION_MAX_COUNT: '-1.5' },
    { DSH_TUI_RETENTION_MAX_AGE_DAYS: '0' },
    { DSH_TUI_RETENTION_MAX_AGE_DAYS: '-7' },
    { DSH_TUI_RETENTION_MAX_AGE_DAYS: 'one week' },
    { DSH_TUI_RETENTION_MIN_IDLE_HOURS: '-1' },
    { DSH_TUI_RETENTION_MIN_IDLE_HOURS: 'later' },
  ]
  for (const env of bad) {
    const config = resolveRetentionConfig(env)
    // Invalid env is not an explicit knob, so the default-off policy stays off.
    assert.deepEqual(
      [config.maxCount, config.maxAgeDays, config.minIdleMs, config.enabled],
      [RETENTION_MAX_COUNT, RETENTION_MAX_AGE_DAYS, RETENTION_MIN_IDLE_MS, false],
      JSON.stringify(env),
    )
  }
})

test('resolveRetentionConfig: a fractional env MAX_COUNT is invalid env — the count rule stays armed at the default', async () => {
  // The regression shape: 100.5 parses finite and positive, so the old
  // env layer accepted it — but `ranked[100.5]` is undefined forever and
  // the count loop never collected anything (the rule died silently). A
  // non-integer env count is invalid env: silent fall to the default,
  // same as any other garbage (only the settings layer notices).
  resetNoticeBridge()
  let config
  const chunks = await captureTerminalOutput(() => {
    config = resolveRetentionConfig({ DSH_TUI_RETENTION_MAX_COUNT: '100.5' })
  })
  try {
    assert.equal(config.maxCount, RETENTION_MAX_COUNT, 'fractional count falls to the shipped default')
    assert.equal(config.enabled, false, 'invalid env neither enables nor overrides the default-off policy')
    assert.deepEqual(chunks, [], 'env-level fallbacks are silent on every channel')
    assert.deepEqual(takePendingNotices(), [], 'and they emit no notice either')
    // And the count rule genuinely fires at the resolved cap: 5 idle
    // sessions ranked beyond the cap are collected (had 100.5 won,
    // this selection would return [] — the silent-death symptom). The
    // age rule stays off (infinite window) — pure count-rule assertion.
    const pool = Array.from({ length: RETENTION_MAX_COUNT + 5 }, (_, i) => cand(`s${i}`, NOW - i * 60 * 60 * 1000))
    const doomed = selectRetentionDeletions(
      pool,
      policy({ maxCount: config.maxCount, maxAgeDays: Number.POSITIVE_INFINITY }),
    )
    assert.deepEqual(
      doomed.map(c => c.id).sort(),
      Array.from({ length: 5 }, (_, i) => `s${RETENTION_MAX_COUNT + i}`),
      'the count rule collects beyond the default cap',
    )
  } finally {
    resetNoticeBridge()
  }
})

// ------------------------------------------------ settings precedence --

test('resolveRetentionConfig: explicit settings outrank env; env outranks defaults', () => {
  const settings = { maxCount: 42, maxAgeDays: 30, minIdleHours: 3 }
  assert.deepEqual(
    resolveRetentionConfig({
      DSH_TUI_RETENTION_MAX_COUNT: '5',
      DSH_TUI_RETENTION_MAX_AGE_DAYS: '14',
      DSH_TUI_RETENTION_MIN_IDLE_HOURS: '2',
    }, settings),
    { maxCount: 42, maxAgeDays: 30, minIdleMs: 3 * 60 * 60 * 1000, enabled: true },
    'settings wins on every knob',
  )
  // No settings section: the env layer governs.
  assert.deepEqual(
    resolveRetentionConfig({ DSH_TUI_RETENTION_MAX_COUNT: '5' }, undefined),
    { maxCount: 5, maxAgeDays: RETENTION_MAX_AGE_DAYS, minIdleMs: RETENTION_MIN_IDLE_MS, enabled: true },
  )
  // A partial settings section overrides only the present fields; the
  // absent ones keep flowing through env → default.
  const partial = resolveRetentionConfig(
    { DSH_TUI_RETENTION_MAX_COUNT: '5', DSH_TUI_RETENTION_MIN_IDLE_HOURS: '2' },
    { maxAgeDays: 30 },
  )
  assert.deepEqual(
    [partial.maxCount, partial.maxAgeDays, partial.minIdleMs],
    [5, 30, 2 * 60 * 60 * 1000],
  )
  // Everything silent: the defaults (off by default).
  assert.deepEqual(resolveRetentionConfig({}, {}), {
    maxCount: RETENTION_MAX_COUNT,
    maxAgeDays: RETENTION_MAX_AGE_DAYS,
    minIdleMs: RETENTION_MIN_IDLE_MS,
    enabled: false,
  })
})

test('resolveRetentionConfig: settings maxCount <= 0 disables retention (the documented off switch)', () => {
  for (const maxCount of [0, -3]) {
    const config = resolveRetentionConfig(
      { DSH_TUI_RETENTION_MAX_COUNT: '500' },
      { maxCount },
    )
    assert.equal(config.enabled, false, `maxCount ${maxCount} disables despite env`)
    // The sentinel is preserved verbatim (the disabled pass returns before
    // consuming any knob); the other knobs still resolve.
    assert.equal(config.maxCount, maxCount)
    assert.equal(config.maxAgeDays, RETENTION_MAX_AGE_DAYS)
  }
  // A positive settings maxCount re-enables even against a disabling env.
  assert.equal(resolveRetentionConfig({ DSH_TUI_RETENTION_MAX_COUNT: '0' }, { maxCount: 12 }).enabled, true)
})

test('resolveRetentionConfig: invalid settings values emit one notice each and fall to the next level', () => {
  resetNoticeBridge()
  const notices = []
  setNoticeSink(message => { notices.push(message) })
  try {
    // Type error, non-integer count, non-positive age, negative idle: each
    // present-but-invalid field is rejected with exactly one notice (the
    // shared bridge — the sink is registered, so delivery is direct), and
    // the chain continues at the env layer.
    const config = resolveRetentionConfig(
      {
        DSH_TUI_RETENTION_MAX_COUNT: '5',
        DSH_TUI_RETENTION_MAX_AGE_DAYS: '14',
        DSH_TUI_RETENTION_MIN_IDLE_HOURS: '2',
      },
      { maxCount: 'many', maxAgeDays: 0, minIdleHours: -1.5 },
    )
    assert.deepEqual(
      config,
      { maxCount: 5, maxAgeDays: 14, minIdleMs: 2 * 60 * 60 * 1000, enabled: true },
      'invalid settings fell through to env on every knob',
    )
    assert.equal(notices.length, 3, 'one notice per invalid field')
    assert.match(notices[0], /^settings dsh-tui\.retention\.maxCount: invalid value "many" — falling back to environment\/default$/)
    assert.match(notices[1], /dsh-tui\.retention\.maxAgeDays: invalid value 0 —/)
    assert.match(notices[2], /dsh-tui\.retention\.minIdleHours: invalid value -1\.5 —/)

    // Invalid settings with no env either → the defaults (still one notice).
    notices.length = 0
    assert.deepEqual(
      resolveRetentionConfig({}, { maxCount: 42.5, maxAgeDays: Number.NaN, minIdleHours: 'later' }),
      { maxCount: RETENTION_MAX_COUNT, maxAgeDays: RETENTION_MAX_AGE_DAYS, minIdleMs: RETENTION_MIN_IDLE_MS, enabled: false },
    )
    assert.equal(notices.length, 3)

    // Absent fields never notice; valid values never notice.
    notices.length = 0
    resolveRetentionConfig({}, { maxCount: 7, maxAgeDays: undefined, minIdleHours: 0 })
    assert.deepEqual(notices, [])
  } finally {
    resetNoticeBridge()
  }
})

test('runSessionRetention honors explicit settings over env (loosened window keeps old logs)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-set-'))
  const prev = process.env.DSH_TUI_RETENTION_MAX_AGE_DAYS
  process.env.DSH_TUI_RETENTION_MAX_AGE_DAYS = '7'
  try {
    const now = Date.now()
    const ancient = await makeSession(dir, 'proj', 'nine-days', now - 9 * DAY)
    // settings.yaml says 30 days — the deliberate persistent choice wins
    // over the ambient env (which alone would delete the 9-day log).
    const result = await runSessionRetention({
      root: dir,
      projcacheDir: join(dir, 'projcache'),
      maxCount: 3,
      getSessionId: () => undefined,
      readSettings: async () => ({ maxAgeDays: 30 }),
      now,
    })
    assert.deepEqual(result, { removed: 0, failed: 0 })
    assert.equal(await stat(ancient).then(() => true, () => false), true)
  } finally {
    if (prev === undefined) delete process.env.DSH_TUI_RETENTION_MAX_AGE_DAYS
    else process.env.DSH_TUI_RETENTION_MAX_AGE_DAYS = prev
    await rm(dir, { recursive: true, force: true })
  }
})

test('runSessionRetention: settings maxCount 0 disables the pass even with env set; a throwing readSettings degrades', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-off2-'))
  const prev = process.env.DSH_TUI_RETENTION_MAX_COUNT
  process.env.DSH_TUI_RETENTION_MAX_COUNT = '500'
  try {
    const now = Date.now()
    const ancient = await makeSession(dir, 'proj', 'ancient', now - 100 * DAY)
    const disabled = await runSessionRetention({
      root: dir,
      projcacheDir: join(dir, 'projcache'),
      maxCount: 3,
      getSessionId: () => undefined,
      readSettings: async () => ({ maxCount: 0 }),
      now,
    })
    assert.deepEqual(disabled, { removed: 0, failed: 0 })
    assert.equal(await stat(ancient).then(() => true, () => false), true)

    // A readSettings that rejects must never fail the pass: it proceeds on
    // env (500 — nothing beyond the count cap; the age rule still fires).
    const degraded = await runSessionRetention({
      root: dir,
      projcacheDir: join(dir, 'projcache'),
      maxCount: 3,
      getSessionId: () => undefined,
      readSettings: async () => { throw new Error('settings unavailable') },
      now,
    })
    assert.deepEqual(degraded, { removed: 1, failed: 0 })
    assert.equal(await stat(ancient).then(() => true, () => false), false)
  } finally {
    if (prev === undefined) delete process.env.DSH_TUI_RETENTION_MAX_COUNT
    else process.env.DSH_TUI_RETENTION_MAX_COUNT = prev
    await rm(dir, { recursive: true, force: true })
  }
})

test('runSessionRetention honors DSH_TUI_RETENTION_MAX_AGE_DAYS (loosened window keeps old logs)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-env-'))
  const prev = process.env.DSH_TUI_RETENTION_MAX_AGE_DAYS
  process.env.DSH_TUI_RETENTION_MAX_AGE_DAYS = '30'
  try {
    const now = Date.now()
    const ancient = await makeSession(dir, 'proj', 'nine-days', now - 9 * DAY)
    const result = await runSessionRetention({ ...ENABLED, root: dir, projcacheDir: join(dir, 'projcache'), maxCount: 3, getSessionId: () => undefined, now })
    assert.deepEqual(result, { removed: 0, failed: 0 })
    assert.equal(await stat(ancient).then(() => true, () => false), true)
  } finally {
    if (prev === undefined) delete process.env.DSH_TUI_RETENTION_MAX_AGE_DAYS
    else process.env.DSH_TUI_RETENTION_MAX_AGE_DAYS = prev
    await rm(dir, { recursive: true, force: true })
  }
})

test('DSH_TUI_RETENTION_MAX_COUNT=0 disables the whole pass — and a dep override does not re-enable it', async () => {
  // The documented escape hatch for concurrent processes (feishu remote,
  // headless runs) that read-attach old sessions long-term.
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-off-'))
  const prev = process.env.DSH_TUI_RETENTION_MAX_COUNT
  process.env.DSH_TUI_RETENTION_MAX_COUNT = '0'
  try {
    const now = Date.now()
    const ancient = await makeSession(dir, 'proj', 'ancient', now - 100 * DAY)
    const result = await runSessionRetention({ ...ENABLED, root: dir, projcacheDir: join(dir, 'projcache'), maxCount: 3, getSessionId: () => undefined, now })
    assert.deepEqual(result, { removed: 0, failed: 0 })
    assert.equal(await stat(ancient).then(() => true, () => false), true)
  } finally {
    if (prev === undefined) delete process.env.DSH_TUI_RETENTION_MAX_COUNT
    else process.env.DSH_TUI_RETENTION_MAX_COUNT = prev
    await rm(dir, { recursive: true, force: true })
  }
})

test('default config disables the whole pass: no session deletion and no projcache sweep', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-default-off-'))
  const saved = {}
  for (const key of ['DSH_TUI_RETENTION_MAX_COUNT', 'DSH_TUI_RETENTION_MAX_AGE_DAYS', 'DSH_TUI_RETENTION_MIN_IDLE_HOURS']) {
    saved[key] = process.env[key]
    delete process.env[key]
  }
  try {
    const now = Date.now()
    const ancient = await makeSession(dir, 'proj', 'ancient', now - 100 * DAY)
    const projcacheDir = join(dir, 'projcache')
    await mkdir(projcacheDir)
    const record = join(projcacheDir, 'dead-0000-4000-8000-000000000001.json')
    await writeFile(record, '{}')
    await utimes(record, new Date(now - 100 * 60 * 60 * 1000), new Date(now - 100 * 60 * 60 * 1000))
    const result = await runSessionRetention({
      root: dir,
      projcacheDir,
      readSettings: async () => ({}),
      getSessionId: () => undefined,
      now,
    })
    assert.deepEqual(result, { removed: 0, failed: 0 })
    assert.equal(await stat(ancient).then(() => true, () => false), true)
    assert.equal(await stat(record).then(() => true, () => false), true, 'projcache sweep stays off too')
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(dir, { recursive: true, force: true })
  }
})

// ------------------------------------------------- resume-in-flight race --

test('the protected set is current ∪ pending-resume target: neither is deleted nor consumes a cap slot', () => {
  // Both protected sessions are ancient and beyond the cap — still exempt
  // from both rules, and their absence from the ranking leaves the three
  // fresh sessions inside the cap untouched.
  const pool = [
    cand('fresh', NOW),
    cand('fresh2', NOW - 1),
    cand('fresh3', NOW - 2),
    cand('the-current', NOW - 6 * DAY),
    cand('resume-target', NOW - 8 * DAY),
  ]
  assert.deepEqual(selectRetentionDeletions(pool, policy(), ['the-current', 'resume-target']).map(c => c.id), [])
  // Drop either protection and that session dies (age rule for the
  // 8-day-old target, both rules for the 6-day-old current at cap 3).
  assert.deepEqual(
    selectRetentionDeletions(pool, policy(), ['the-current']).map(c => c.id),
    ['resume-target'],
  )
  assert.deepEqual(
    selectRetentionDeletions(pool, policy(), ['resume-target']).map(c => c.id),
    ['the-current'],
  )
})

test('runSessionRetention protects a pending resume target that lands after the walk (re-poll)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-res-'))
  try {
    const now = Date.now()
    const doomedDir = await makeSession(dir, 'proj', 'ancient-a', now - 9 * DAY)
    const targetDir = await makeSession(dir, 'proj', 'resume-target', now - 10 * DAY)
    // Selection sees no live session and no pending resume; the target
    // "lands" only after the walk — the re-poll before its removal must
    // save it even though selection already doomed it.
    let polled = 0
    const result = await runSessionRetention({
      ...ENABLED,
      root: dir,
      projcacheDir: join(dir, 'projcache'),
      maxCount: 3,
      maxAgeDays: 7,
      getSessionId: () => undefined,
      getResumingSessionId: () => (polled++ === 0 ? undefined : 'resume-target'),
      now,
    })
    assert.deepEqual(result, { removed: 1, failed: 0 })
    // Once for selection, once per doomed candidate, once more for the
    // projection-cache sweep's protected-set union (same re-poll getter).
    assert.equal(polled, 4)
    assert.equal(await stat(doomedDir).then(() => true, () => false), false)
    assert.equal(await stat(targetDir).then(() => true, () => false), true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('runSessionRetention deletes nothing while a resume target is protected from the start', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-res2-'))
  try {
    const now = Date.now()
    const target = await makeSession(dir, 'proj', 'resume-target', now - 10 * DAY)
    const result = await runSessionRetention({
      ...ENABLED,
      root: dir,
      projcacheDir: join(dir, 'projcache'),
      maxCount: 3,
      getSessionId: () => undefined,
      getResumingSessionId: () => 'resume-target',
      now,
    })
    assert.deepEqual(result, { removed: 0, failed: 0 })
    assert.equal(await stat(target).then(() => true, () => false), true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------- walk --

/**
 * Build `<root>/<project>/<session>/session.jsonl[.zstd]` fixtures with
 * pinned log mtimes (utimes), the sessions.test.mjs pattern.
 */
async function makeSession(root, project, id, mtimeMs, name = 'session.jsonl') {
  const dir = join(root, project, id)
  await mkdir(dir, { recursive: true })
  const file = join(dir, name)
  await writeFile(file, '{}\n', 'utf8')
  await utimes(file, new Date(mtimeMs), new Date(mtimeMs))
  return dir
}

test('collectRetentionCandidates walks directories only and takes the newest log mtime', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-ret-'))
  try {
    await makeSession(dir, 'proj-a', 'sess-1', 111)
    // zstd sibling naming.
    await makeSession(dir, 'proj-b', 'sess-2', 222, 'session.jsonl.zstd')
    // Raw + compressed coexist: the newer of the two wins.
    const both = join(dir, 'proj-c', 'sess-3')
    await mkdir(both, { recursive: true })
    await writeFile(join(both, 'session.jsonl'), 'x', 'utf8')
    await utimes(join(both, 'session.jsonl'), new Date(100), new Date(100))
    await writeFile(join(both, 'session.jsonl.zstd'), 'y', 'utf8')
    await utimes(join(both, 'session.jsonl.zstd'), new Date(300), new Date(300))
    // Noise that must NOT become a candidate: empty project bucket,
    // empty session dir (no log), flat bucket file, root-level file.
    await mkdir(join(dir, 'proj-empty'), { recursive: true })
    await mkdir(join(dir, 'proj-a', 'no-log-dir'), { recursive: true })
    await writeFile(join(dir, 'proj-a', 'flat.jsonl'), 'x', 'utf8')
    await writeFile(join(dir, 'stray.txt'), 'x', 'utf8')

    const candidates = await collectRetentionCandidates(dir)
    const byId = new Map(candidates.map(c => [c.id, c]))
    assert.equal(candidates.length, 3)
    assert.equal(byId.get('sess-1').mtimeMs, 111)
    assert.equal(byId.get('sess-2').mtimeMs, 222)
    assert.equal(byId.get('sess-3').mtimeMs, 300)
    assert.ok(byId.get('sess-1').dir.endsWith(join('proj-a', 'sess-1')))
    assert.equal(byId.has('no-log-dir'), false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('collectRetentionCandidates recognizes the v4 artifact names (dsh 0.1.7-rc.1 log layout)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-ret-'))
  try {
    // The current host generation: compressed v4 name.
    await makeSession(dir, 'proj-a', 'sess-v4', 444, 'session.v4.jsonl.zstd')
    // Raw v4 sibling naming.
    await makeSession(dir, 'proj-b', 'sess-v4-raw', 445, 'session.v4.jsonl')
    const candidates = await collectRetentionCandidates(dir)
    const byId = new Map(candidates.map(c => [c.id, c]))
    assert.equal(candidates.length, 2)
    assert.equal(byId.get('sess-v4').mtimeMs, 444)
    assert.equal(byId.get('sess-v4-raw').mtimeMs, 445)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('collectRetentionCandidates resolves an empty list for a missing root', async () => {
  const candidates = await collectRetentionCandidates(join(tmpdir(), 'dsh-tui-nope-' + Date.now()))
  assert.deepEqual(candidates, [])
})

test('sessionStoreRoot resolves $DSH_HOME/sessions (core convention, no $DSH_SESSION_ROOT)', async () => {
  const prev = process.env.DSH_HOME
  const prevRoot = process.env.DSH_SESSION_ROOT
  try {
    // A set $DSH_SESSION_ROOT must NOT win: the core writer only reads
    // $DSH_HOME, so retention must resolve exactly the same tree.
    process.env.DSH_SESSION_ROOT = '/tmp/elsewhere-sessions'
    process.env.DSH_HOME = '/tmp/dsh-home-x'
    assert.equal(sessionStoreRoot(), join('/tmp/dsh-home-x', 'sessions'))
    delete process.env.DSH_HOME
    delete process.env.DSH_SESSION_ROOT
    assert.ok(sessionStoreRoot().endsWith(join('.dsh', 'sessions')))
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prev
    if (prevRoot === undefined) delete process.env.DSH_SESSION_ROOT
    else process.env.DSH_SESSION_ROOT = prevRoot
  }
})

// -------------------------------------------------------------- fs pass --

test('runSessionRetention deletes the right directories and keeps buckets + strays', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-run-'))
  try {
    const now = Date.now()
    const ages = { 'd-age': 9 * DAY, 'k-fresh': 1000, 'k-recent': 2 * DAY, 'k-protected': 3 * 60 * 1000, 'd-idle-out': 5 * DAY }
    const made = {}
    for (const [id, age] of Object.entries(ages)) made[id] = await makeSession(dir, 'proj', id, now - age)
    // Stray flat file inside the bucket survives untouched.
    await writeFile(join(dir, 'proj', 'stray-flat.jsonl'), 'x', 'utf8')
    await mkdir(join(dir, 'empty-bucket'), { recursive: true })

    const result = await runSessionRetention({
      ...ENABLED,
      root: dir,
      projcacheDir: join(dir, 'projcache'),
      maxCount: 3,
      maxAgeDays: 7,
      // No live session in this pass.
      getSessionId: () => undefined,
      now,
    })
    assert.deepEqual(result, { removed: 2, failed: 0 })

    const exists = async p => { try { await stat(p); return true } catch { return false } }
    assert.equal(await exists(made['d-age']), false) // age rule
    assert.equal(await exists(made['d-idle-out']), false) // count rule: rank 4 of 5, idle > 72h
    for (const id of ['k-fresh', 'k-recent', 'k-protected']) assert.equal(await exists(made[id]), true, id)
    // Project buckets, the empty bucket, and every stray file survive.
    assert.equal(await exists(join(dir, 'proj')), true)
    assert.equal(await exists(join(dir, 'proj', 'stray-flat.jsonl')), true)
    assert.equal(await exists(join(dir, 'empty-bucket')), true)
    assert.deepEqual((await readdir(join(dir, 'proj'))).sort(), ['k-fresh', 'k-protected', 'k-recent', 'stray-flat.jsonl'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('runSessionRetention re-checks the current session before every removal', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-cur-'))
  try {
    const now = Date.now()
    // Two ancient sessions; the "live" one lands after the walk — the
    // re-poll before each rm must save it even though selection already
    // doomed it.
    const doomedDir = await makeSession(dir, 'proj', 'ancient-a', now - 9 * DAY)
    const currentDir = await makeSession(dir, 'proj', 'ancient-live', now - 10 * DAY)
    let polled = 0
    const getSessionId = () => (polled++ === 0 ? undefined : 'ancient-live')
    const result = await runSessionRetention({
      ...ENABLED,
      root: dir,
      projcacheDir: join(dir, 'projcache'),
      maxCount: 3,
      maxAgeDays: 7,
      getSessionId,
      now,
    })
    assert.deepEqual(result, { removed: 1, failed: 0 })
    // Once for selection, once per doomed removal, once more for the
    // projection-cache sweep's protected-set union (same re-poll getter).
    assert.equal(polled, 4)
    assert.equal(await stat(doomedDir).then(() => true, () => false), false)
    assert.equal(await stat(currentDir).then(() => true, () => false), true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('runSessionRetention is silent, non-fatal and inert on a missing root', async () => {
  const result = await runSessionRetention({
    ...ENABLED,
    root: join(tmpdir(), 'dsh-tui-missing-' + Date.now()),
    getSessionId: () => undefined,
  })
  assert.deepEqual(result, { removed: 0, failed: 0 })
})

test('a failed rm counts as failed and never stops the remaining removals', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-fail-'))
  try {
    const now = Date.now()
    const lockedDir = await makeSession(dir, 'locked-proj', 'ancient-locked', now - 9 * DAY)
    const openDir = await makeSession(dir, 'open-proj', 'ancient-open', now - 9 * DAY)
    // Removing a child requires WRITE permission on its parent bucket:
    // 0555 keeps the walk alive (readdir/stat need only r-x) but breaks
    // every rm inside the bucket — a real-world EACCES failure shape.
    await chmod(join(dir, 'locked-proj'), 0o555)
    const result = await runSessionRetention({
      ...ENABLED,
      root: dir,
      projcacheDir: join(dir, 'projcache'),
      maxCount: 3,
      maxAgeDays: 7,
      getSessionId: () => undefined,
      now,
    })
    assert.deepEqual(result, { removed: 1, failed: 1 })
    // The locked directory survived intact; the failure did not stop the
    // removal in the other bucket.
    assert.equal(await stat(lockedDir).then(() => true, () => false), true)
    assert.equal(await stat(openDir).then(() => true, () => false), false)
  } finally {
    await chmod(join(dir, 'locked-proj'), 0o755).catch(() => {})
    await rm(dir, { recursive: true, force: true })
  }
})

test('a session-level symlink to a directory is skipped by the walk (lstat semantics)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-link-'))
  try {
    const real = await makeSession(dir, 'proj', 'real-session', 111)
    // A symlinked session entry: readdir(withFileTypes) classifies entries
    // via lstat, so isDirectory() is false and the walk must not follow
    // the link — deleting "through" it would target a directory other
    // than the store-owned path, and double-walking would double-count.
    await symlink(real, join(dir, 'proj', 'linked-session'))
    const candidates = await collectRetentionCandidates(dir)
    assert.deepEqual(candidates.map(c => c.id), ['real-session'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// ------------------------------------------------------- notice bridge --

test('runSessionRetention holds the result as a pending notice when no sink is registered (never stderr)', async () => {
  resetNoticeBridge()
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-note-'))
  try {
    const now = Date.now()
    await makeSession(dir, 'proj', 'ancient', now - 9 * DAY)
    let result
    const chunks = await captureTerminalOutput(() =>
      runSessionRetention({ ...ENABLED, root: dir, projcacheDir: join(dir, 'projcache'), maxCount: 3, maxAgeDays: 7, getSessionId: () => undefined, now }).then(r => { result = r }))
    assert.deepEqual(result, { removed: 1, failed: 0 })
    // The old raw stderr line is gone entirely — a TUI-less run must not
    // write anything to the terminal, on EITHER channel (console.warn or
    // a direct process.stderr.write).
    assert.deepEqual(chunks, [], 'no raw stderr output on any channel')
    assert.deepEqual(takePendingNotices(), ['Session retention: removed 1'])
    assert.deepEqual(takePendingNotices(), [], 'pending consumed exactly once')
  } finally {
    resetNoticeBridge()
    await rm(dir, { recursive: true, force: true })
  }
})

test('a sink registered before the pass receives the result directly; a later sink never replays it', async () => {
  resetNoticeBridge()
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-note2-'))
  try {
    const now = Date.now()
    await makeSession(dir, 'proj', 'ancient-a', now - 9 * DAY)
    await makeSession(dir, 'proj', 'ancient-b', now - 10 * DAY)
    const seen = []
    setNoticeSink(message => { seen.push(message) })
    const result = await runSessionRetention({ ...ENABLED, root: dir, projcacheDir: join(dir, 'projcache'), maxCount: 3, maxAgeDays: 7, getSessionId: () => undefined, now })
    assert.deepEqual(result, { removed: 2, failed: 0 })
    assert.deepEqual(seen, ['Session retention: removed 2'])
    assert.deepEqual(takePendingNotices(), [], 'nothing held pending')
    // One-shot semantics: registering another sink (e.g. after /reload)
    // must not redeliver the already-consumed result.
    const late = []
    setNoticeSink(message => { late.push(message) })
    assert.deepEqual(late, [])
  } finally {
    resetNoticeBridge()
    await rm(dir, { recursive: true, force: true })
  }
})

test('a pass that removes nothing emits no notice (neither sink nor pending)', async () => {
  resetNoticeBridge()
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-note3-'))
  try {
    const now = Date.now()
    await makeSession(dir, 'proj', 'fresh', now - 1000)
    const seen = []
    setNoticeSink(message => { seen.push(message) })
    const result = await runSessionRetention({ ...ENABLED, root: dir, projcacheDir: join(dir, 'projcache'), maxCount: 3, getSessionId: () => undefined, now })
    assert.deepEqual(result, { removed: 0, failed: 0 })
    assert.deepEqual(seen, [])
    setNoticeSink(undefined)
    assert.deepEqual(takePendingNotices(), [])
  } finally {
    resetNoticeBridge()
    await rm(dir, { recursive: true, force: true })
  }
})

test('the notice names failed removals alongside removed ones', async () => {
  resetNoticeBridge()
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-note4-'))
  try {
    const now = Date.now()
    await makeSession(dir, 'locked-proj', 'ancient-locked', now - 9 * DAY)
    await makeSession(dir, 'open-proj', 'ancient-open', now - 9 * DAY)
    // Same EACCES shape as the rm-isolation test above: removing a child
    // needs WRITE on the parent bucket.
    await chmod(join(dir, 'locked-proj'), 0o555)
    let message
    setNoticeSink(m => { message = m })
    const result = await runSessionRetention({ ...ENABLED, root: dir, projcacheDir: join(dir, 'projcache'), maxCount: 3, maxAgeDays: 7, getSessionId: () => undefined, now })
    assert.deepEqual(result, { removed: 1, failed: 1 })
    assert.equal(message, 'Session retention: removed 1, failed 1')
  } finally {
    resetNoticeBridge()
    await chmod(join(dir, 'locked-proj'), 0o755).catch(() => {})
    await rm(dir, { recursive: true, force: true })
  }
})

// ------------------------------------------------------------- one-shot --

test('runSessionRetentionOnce runs once per process across /reload-style re-invocations', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-once-'))
  try {
    const now = Date.now()
    // Pin an explicit 7-day window so the 9-day-old fixture is "ancient"
    // regardless of the shipped default.
    const ancient = await makeSession(dir, 'proj', 'ancient', now - 9 * DAY)
    const first = await runSessionRetentionOnce({ ...ENABLED, root: dir, projcacheDir: join(dir, 'projcache'), maxCount: 3, maxAgeDays: 7, getSessionId: () => undefined, now })
    assert.deepEqual(first, { removed: 1, failed: 0 })
    assert.equal(await stat(ancient).then(() => true, () => false), false)
    // The /reload re-run: a fresh module load would re-run apply(); the
    // process-global flag must make this pass a no-op even though new
    // ancient sessions appeared.
    const fresh = await makeSession(dir, 'proj', 'ancient-2', now - 9 * DAY)
    const second = await runSessionRetentionOnce({ ...ENABLED, root: dir, projcacheDir: join(dir, 'projcache'), maxCount: 3, maxAgeDays: 7, getSessionId: () => undefined, now })
    assert.deepEqual(second, { removed: 0, failed: 0 })
    assert.equal(await stat(fresh).then(() => true, () => false), true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// ------------------------------------------------- projection-cache sweep --

// The sweep always clocks against real time (`deps.now` is NOT forwarded),
// so fixture records are aged relative to the real clock: 100h is safely
// past the 72h freshness guard, "fresh" records are never touched.
const SWEEP_OLD = new Date(Date.now() - 100 * 60 * 60 * 1000)
const STALE = (path) => utimes(path, SWEEP_OLD, SWEEP_OLD)
const exists = (path) => stat(path).then(() => true, () => false)

test('the projection-cache sweep removes only stale dead records (live, fresh, .bak, dirs survive)', async () => {
  resetNoticeBridge()
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-sweep-'))
  try {
    const projcacheDir = join(dir, 'storages', 'session_projcache', 'sessions')
    await mkdir(projcacheDir, { recursive: true })
    // Three live sessions across the log generations, so liveness goes
    // through the shared SESSION_LOG_FILE_NAMES walker.
    await makeSession(dir, 'proj-a', '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa', Date.now(), 'session.jsonl')
    await makeSession(dir, 'proj-a', '22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb', Date.now(), 'session.jsonl.zstd')
    await makeSession(dir, 'proj-b', '33333333-cccc-4ccc-8ccc-cccccccccccc', Date.now(), 'session.v4.jsonl')
    // A live id with NO log dir — protected only via getSessionId.
    const CURRENT = '44444444-dddd-4ddd-8ddd-dddddddddddd'
    const keep = [
      '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      '22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      '33333333-cccc-4ccc-8ccc-cccccccccccc',
      CURRENT,
    ]
    for (const id of keep) await writeFile(join(projcacheDir, `${id}.json`), '{}')
    const deadOld = [
      'd1eadaa1-0000-4000-8000-000000000001',
      'd2eadaa2-0000-4000-8000-000000000002',
      'd3eadaa3-0000-4000-8000-000000000003',
      'd4eadaa4-0000-4000-8000-000000000004',
    ]
    for (const id of deadOld) await writeFile(join(projcacheDir, `${id}.json`), '{}')
    const freshDead = 'd5eadaa5-0000-4000-8000-000000000005'
    await writeFile(join(projcacheDir, `${freshDead}.json`), '{}')
    const bakDead = 'd6eadaa6-0000-4000-8000-000000000006'
    await writeFile(join(projcacheDir, `${bakDead}.json.bak`), '{}')
    const dirEntry = join(projcacheDir, 'd7eadaa7-0000-4000-8000-000000000007.json')
    await mkdir(dirEntry)
    for (const id of deadOld) await STALE(join(projcacheDir, `${id}.json`))
    await STALE(join(projcacheDir, `${bakDead}.json.bak`))

    const seen = []
    setNoticeSink(message => { seen.push(message) })
    const result = await runSessionRetention({
      ...ENABLED,
      root: dir,
      projcacheDir,
      getSessionId: () => CURRENT,
    })
    // Retention itself removed nothing (3 fresh sessions, under the cap);
    // only the sweep fired its notice.
    assert.deepEqual(result, { removed: 0, failed: 0 })
    for (const id of deadOld) {
      assert.equal(await exists(join(projcacheDir, `${id}.json`)), false, `${id} removed`)
    }
    for (const id of keep) {
      assert.equal(await exists(join(projcacheDir, `${id}.json`)), true, `${id} kept`)
    }
    assert.equal(await exists(join(projcacheDir, `${freshDead}.json`)), true, 'fresh (<72h) dead record kept')
    assert.equal(await exists(join(projcacheDir, `${bakDead}.json.bak`)), true, '.bak kept')
    assert.equal(await exists(dirEntry), true, 'directory entry kept (only files deleted)')
    assert.deepEqual(seen, ['projection cache swept: 4 removed'])
  } finally {
    resetNoticeBridge()
    await rm(dir, { recursive: true, force: true })
  }
})

test('sweep guards: an unreadable store root or an empty live set refuses to delete anything', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-sweepg-'))
  try {
    // Guard ①: the store root does not exist ⇒ liveness evidence would be
    // empty — refuse before touching the projcache.
    const projcacheA = join(dir, 'projcache-a')
    await mkdir(projcacheA)
    const recordA = join(projcacheA, 'a1eadaa1-0000-4000-8000-000000000001.json')
    await writeFile(recordA, '{}')
    await STALE(recordA)
    await runSessionRetention({ ...ENABLED, root: join(dir, 'nonexistent'), projcacheDir: projcacheA })
    assert.equal(await exists(recordA), true)

    // Guard ②: readable root, but the walk finds no logs and nothing is
    // protected ⇒ zero evidence, refuse to bulk-delete.
    const emptyRoot = join(dir, 'empty-root')
    await mkdir(join(emptyRoot, 'proj-empty'), { recursive: true })
    const projcacheB = join(dir, 'projcache-b')
    await mkdir(projcacheB)
    const recordB = join(projcacheB, 'a2eadaa2-0000-4000-8000-000000000002.json')
    await writeFile(recordB, '{}')
    await STALE(recordB)
    await runSessionRetention({ ...ENABLED, root: emptyRoot, projcacheDir: projcacheB })
    assert.equal(await exists(recordB), true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('sweep deletion is batched: 120 records in 3 batches with 200ms yields between them', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-sweepb-'))
  try {
    // A real readable store with one live session — both guards must pass.
    await makeSession(dir, 'proj', 'live-one', Date.now())
    const batchDir = join(dir, 'projcache')
    await mkdir(batchDir)
    const dead = []
    for (let i = 0; i < 120; i++) {
      const file = join(batchDir, `b${String(i).padStart(7, '0')}-0000-4000-8000-0000000000xx.json`)
      await writeFile(file, '{}')
      await STALE(file)
      dead.push(file)
    }
    const t0 = Date.now()
    await runSessionRetention({ ...ENABLED, root: dir, projcacheDir: batchDir, getSessionId: () => undefined })
    const elapsed = Date.now() - t0
    for (const file of dead) assert.equal(await exists(file), false)
    // 120 = 50 + 50 + 20: two inter-batch pauses of 200ms each (allow a
    // little scheduler slack — the point is the yields actually happened).
    assert.ok(elapsed >= 380, `elapsed ${elapsed}ms >= 2x200ms of batch pauses`)
    assert.deepEqual(await readdir(batchDir), [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('sweep failure isolation: a read-only dir counts failures and never throws; a later pass succeeds', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-sweeph-'))
  try {
    await makeSession(dir, 'proj', 'live-one', Date.now())
    const hostileDir = join(dir, 'projcache')
    await mkdir(hostileDir)
    const record = join(hostileDir, 'h1eadaa1-0000-4000-8000-000000000001.json')
    await writeFile(record, '{}')
    await STALE(record)
    // 0555 makes every unlink fail (EACCES) — the sweep must swallow each
    // failure and never reject; the whole pass stays non-fatal.
    await chmod(hostileDir, 0o555)
    await runSessionRetention({ ...ENABLED, root: dir, projcacheDir: hostileDir, getSessionId: () => undefined })
    assert.equal(await exists(record), true)
    // Once writable again, the next pass removes the same record.
    await chmod(hostileDir, 0o755)
    await runSessionRetention({ ...ENABLED, root: dir, projcacheDir: hostileDir, getSessionId: () => undefined })
    assert.equal(await exists(record), false)
  } finally {
    await chmod(join(dir, 'projcache'), 0o755).catch(() => {})
    await rm(dir, { recursive: true, force: true })
  }
})

test('sweep removes old-generation session-<id>.json records like any other dead record', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-tui-sweepo-'))
  try {
    await makeSession(dir, 'proj', 'live-one', Date.now())
    const projcacheDir = join(dir, 'projcache')
    await mkdir(projcacheDir)
    const record = join(projcacheDir, 'session-o1eadaa1-0000-4000-8000-000000000001.json')
    await writeFile(record, '{}')
    await STALE(record)
    await runSessionRetention({ ...ENABLED, root: dir, projcacheDir, getSessionId: () => undefined })
    assert.equal(await exists(record), false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
