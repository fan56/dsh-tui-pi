/**
 * External widget file dock (src/live-widgets.ts ExternalWidgetFile).
 *
 * The dock used to re-scan `$DSH_HOME/tui-widgets` inside `render()` —
 * readdirSync + statSync on EVERY frame (iron rule 1: render never
 * re-scans). It now paints a cached snapshot and refreshes it off the
 * render path: `fs.watch` on the directory (50ms debounce) plus a stat-only
 * fallback poll (2s) that covers a directory created after mount or a lost
 * watcher.
 *
 * These tests pin the contract that regressed:
 *  - render performs ZERO filesystem calls (monkeypatched fs counters);
 *  - a write is picked up by the watcher and repaints exactly once;
 *  - the per-session `.<pid>.lines` filter and the `#` metadata skip;
 *  - clipping is grapheme-aware (CJK) via clipToWidth, not String.length;
 *  - dispose() closes every handle and stops further repaints.
 *
 * Runs against the built lib/ (pnpm test → pretest build).
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
// The NAMED binding is what lib/ itself imports — the positive control below
// must go through the same binding, otherwise a removed
// `syncBuiltinESMExports()` would leave the control green while the real
// calls escaped the counters (a false PASS).
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ExternalWidgetFile,
  WIDGET_FALLBACK_POLL_MS,
  WIDGET_WATCH_DEBOUNCE_MS,
  tuiWidgetsDir,
} from '../lib/live-widgets.js'
import { visibleWidth } from '../lib/text.js'

/**
 * Wait until `check()` passes or the ceiling elapses.
 *
 * Fixed sleeps are the flake source on a busy machine (FSEvents latency plus
 * the 50ms debounce; the poll cadence). Poll the actual condition instead, and
 * only use a generous ceiling as a guard against hanging the suite. The
 * ceiling is NOT a per-case timeout — a failing case still fails, it just
 * fails by exhausting the ceiling rather than by a lucky millisecond count.
 */
async function waitFor(check, ceilingMs, label = 'condition') {
  const startedAt = Date.now()
  for (;;) {
    if (check()) return Date.now() - startedAt
    if (Date.now() - startedAt > ceilingMs) {
      throw new Error(`${label} not met within ${ceilingMs}ms`)
    }
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

/** Ceiling generous enough for FSEvents + debounce on a loaded workstation. */
const WATCH_CEILING_MS = WIDGET_WATCH_DEBOUNCE_MS * 40

/**
 * A throwaway `$DSH_HOME`. Each test gets its own so the module's lazy
 * `tuiWidgetsDir()` resolution stays honest (it reads the env per call) and
 * no test can leak a stale `.lines` into another.
 */
function withHome(fn) {
  const home = mkdtempSync(join(tmpdir(), 'widget-file-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const restore = () => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(home, { recursive: true, force: true })
  }
  return Promise.resolve(fn(home)).finally(restore)
}

/** Write one widget file for THIS process (the per-session contract). */
function writeOwn(home, name, text) {
  const dir = join(home, 'tui-widgets')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${name}.${process.pid}.lines`), text)
}

/**
 * Count the fs calls a block makes. `syncBuiltinESMExports()` is REQUIRED:
 * an `import { readdirSync } from 'node:fs'` binding is snapshotted at link
 * time, so patching `fs.readdirSync` alone would leave the counter at zero
 * whether or not the code under test actually called it (a false PASS).
 */
function countFsCalls(fn) {
  const counters = { readdir: 0, read: 0, stat: 0 }
  const { readdirSync, readFileSync, statSync } = fs
  fs.readdirSync = (...args) => { counters.readdir += 1; return readdirSync(...args) }
  fs.readFileSync = (...args) => { counters.read += 1; return readFileSync(...args) }
  fs.statSync = (...args) => { counters.stat += 1; return statSync(...args) }
  syncBuiltinESMExports()
  try {
    return { counters, value: fn() }
  } finally {
    fs.readdirSync = readdirSync
    fs.readFileSync = readFileSync
    fs.statSync = statSync
    syncBuiltinESMExports()
  }
}

test('the fs counter harness actually intercepts lib/ calls (control)', () => withHome(async () => {
  // Negative control for the zero-IO assertions below: if this fails, the
  // counter is blind and every "0 calls" result means nothing.
  //
  // It calls the NAMED import (same binding lib/ uses) rather than
  // `fs.readdirSync`; only `syncBuiltinESMExports()` makes the named binding
  // observe the monkeypatch, so this control also proves the sync is in place.
  mkdirSync(tuiWidgetsDir(), { recursive: true })
  const { counters, value } = countFsCalls(() => readdirSync(tuiWidgetsDir()))
  assert.ok(Array.isArray(value))
  assert.equal(counters.readdir, 1, 'the harness sees a named-binding readdirSync')
}))

test('a missing widgets dir renders zero rows and costs no fs calls per frame', () => withHome(async () => {
  const widget = new ExternalWidgetFile()
  let repaints = 0
  widget.start(() => { repaints += 1 })
  try {
    const { counters, value } = countFsCalls(() => {
      let rows = []
      for (let i = 0; i < 100; i += 1) rows = widget.render(80)
      return rows
    })
    assert.deepEqual(value, [], 'no widget files → zero rows')
    assert.deepEqual(counters, { readdir: 0, read: 0, stat: 0 },
      'render() must not touch the filesystem — the refresh belongs to the watcher/poll')
    assert.equal(repaints, 0, 'nothing changed → no repaint')
  } finally {
    widget.dispose()
  }
}))

test('a NON-EMPTY snapshot also renders 100 frames with zero fs calls', () => withHome(async home => {
  // The empty-dir case short-circuits at `lines.length === 0` and never
  // reaches the clipping path. This case keeps real rows in the cache, so the
  // whole render body (line clipping included) runs 100 times.
  const widget = new ExternalWidgetFile()
  writeOwn(home, 'dsh-live', 'alpha\nbeta 中文\n')
  let repaints = 0
  widget.start(() => { repaints += 1 })
  try {
    assert.deepEqual(widget.render(80), ['alpha', 'beta 中文'], 'precondition: rows are cached')
    const { counters, value } = countFsCalls(() => {
      let rows = []
      for (let i = 0; i < 100; i += 1) rows = widget.render(80)
      return rows
    })
    assert.deepEqual(value, ['alpha', 'beta 中文'], 'the cached snapshot is still painted')
    assert.deepEqual(counters, { readdir: 0, read: 0, stat: 0 },
      'a non-empty render() is IO-free too — no re-stat of the files it already cached')
  } finally {
    widget.dispose()
  }
}))

test('the dock renders this process’s non-metadata rows and ignores foreign sessions', () => withHome(async home => {
  // Construct FIRST: the mount wipe removes this pid's stale files (a
  // previous tui killed mid-run), so anything written before it is gone by
  // design. Sibling pids are never touched.
  mkdirSync(join(home, 'tui-widgets'), { recursive: true })
  writeFileSync(join(home, 'tui-widgets', `dsh-other.${process.pid + 1}.lines`), 'foreign\n')
  const widget = new ExternalWidgetFile()
  writeOwn(home, 'dsh-demo', 'alpha\n# owner: demo\n\nbeta\n')
  widget.start(() => {})
  try {
    assert.deepEqual(widget.render(80), ['alpha', 'beta'],
      'blank lines and # metadata are skipped, foreign-pid files are filtered out')
  } finally {
    widget.dispose()
  }
}))

test('a directory created after mount is discovered by the fallback poll', () => withHome(async home => {
  const widget = new ExternalWidgetFile()
  let repaints = 0
  widget.start(() => { repaints += 1 })
  try {
    assert.deepEqual(widget.render(80), [], 'precondition: no widgets dir yet')
    writeOwn(home, 'dsh-late', 'late row\n')
    // The watch could not attach (ENOENT at mount) — the poll must notice the
    // newly created directory within its own cadence, without any render IO.
    await waitFor(() => widget.render(80).length > 0, WIDGET_FALLBACK_POLL_MS * 4 + WATCH_CEILING_MS,
      'the late directory is discovered by the fallback poll')
    assert.deepEqual(widget.render(80), ['late row'], 'the late directory is picked up')
    assert.ok(repaints >= 1, 'the discovered content repainted the dock')
  } finally {
    widget.dispose()
  }
}))

test('a widget write is picked up by the watcher and repaints exactly once', () => withHome(async home => {
  const widget = new ExternalWidgetFile()
  writeOwn(home, 'dsh-demo', 'first\n')
  let repaints = 0
  widget.start(() => { repaints += 1 })
  try {
    assert.deepEqual(widget.render(80), ['first'])
    // The mount refresh already reported the initial snapshot; count from here.
    const baseline = repaints
    writeOwn(home, 'dsh-demo', 'second\n')
    await waitFor(() => widget.render(80)[0] === 'second', WATCH_CEILING_MS, 'the rewrite reaches the cache')
    assert.deepEqual(widget.render(80), ['second'], 'the rewrite reached the cache')
    assert.equal(repaints - baseline, 1, 'the 50ms debounce coalesced the write into ONE repaint')

    // An identical rewrite changes no row → no repaint at all. Sleep past the
    // debounce so a repaint WOULD have fired by now if the row had changed.
    writeOwn(home, 'dsh-demo', 'second\n')
    await new Promise(resolve => setTimeout(resolve, WIDGET_WATCH_DEBOUNCE_MS * 8))
    assert.deepEqual(widget.render(80), ['second'])
    assert.equal(repaints - baseline, 1, 'an unchanged snapshot never repaints')
  } finally {
    widget.dispose()
  }
}))

test('rows are clipped by terminal width, grapheme-aware (CJK never cut in half)', () => withHome(async home => {
  // 12 full-width characters = 24 columns. A bare String.length slice would
  // cut mid-glyph and overflow the terminal; clipToWidth keeps whole graphemes.
  const line = '漢'.repeat(12)
  const widget = new ExternalWidgetFile()
  writeOwn(home, 'dsh-cjk', `${line}\n`)
  widget.start(() => {})
  try {
    const rows = widget.render(200)
    assert.deepEqual(rows, [line], 'a row that fits passes through untouched')
    for (const width of [8, 9, 16, 23]) {
      const [row] = widget.render(width)
      assert.ok(visibleWidth(row) <= width, `row fits ${width} columns (got ${visibleWidth(row)})`)
      // Whole graphemes only: the textual content (minus the ellipsis) must be
      // a clean repetition of the source glyph — no lone surrogate, no half.
      const body = row.endsWith('…') ? row.slice(0, -1) : row
      assert.match(body, /^(漢)*$/u, `no split glyph at width ${width}: ${JSON.stringify(row)}`)
      assert.ok(body.length > 0, `the widest whole-grapheme prefix is kept (width ${width})`)
    }
  } finally {
    widget.dispose()
  }
}))

test('a vanished widgets dir clears the rows and repaints once', () => withHome(async home => {
  const widget = new ExternalWidgetFile()
  writeOwn(home, 'dsh-demo', 'live row\n')
  let repaints = 0
  widget.start(() => { repaints += 1 })
  try {
    assert.deepEqual(widget.render(80), ['live row'], 'precondition: the row is cached')
    const baseline = repaints
    // A writer that owns the dir can remove it (or the whole $DSH_HOME can be
    // swept); the dock must not keep painting rows for a directory that is gone.
    rmSync(join(home, 'tui-widgets'), { recursive: true, force: true })
    await waitFor(() => widget.render(80).length === 0, WIDGET_FALLBACK_POLL_MS * 4 + WATCH_CEILING_MS,
      'the vanished directory clears the rows')
    assert.deepEqual(widget.render(80), [], 'a vanished dir renders zero rows')
    assert.equal(repaints - baseline, 1, 'the disappearance repainted exactly once')
  } finally {
    widget.dispose()
  }
}))

/**
 * Force the dock into its watch-less state and prove the poll still sees an
 * in-place rewrite.
 *
 * This is the A1/B1 scenario: a watch is lost (inotify limit, or the watched
 * directory removed and re-created — Linux/macOS deliver one `rename` and
 * then nothing, never an `error`). An in-place content rewrite does NOT move
 * the parent directory's mtime, so a poll that only stat'ed the directory
 * would go permanently stale. The dock closes the dead watcher itself; here
 * we close it directly so the case does not depend on kernel-specific event
 * delivery.
 */
test('without a watcher, the poll signature tracks an in-place rewrite (dir mtime does not move)', () => withHome(async home => {
  const widget = new ExternalWidgetFile()
  writeOwn(home, 'dsh-live', 'before\n')
  let repaints = 0
  widget.start(() => { repaints += 1 })
  try {
    assert.deepEqual(widget.render(80), ['before'], 'precondition: the row is cached')
    // Drop the watcher — the poll stays armed. Reached through the compiled
    // instance because a platform-dropped watch is not reproducible on demand;
    // `assert.ok` below fails loudly if the field is ever renamed, instead of
    // silently turning this case into a no-op.
    const attached = widget.watcher
    assert.ok(attached, 'precondition: a watcher was attached')
    attached.close()
    widget.watcher = undefined

    const dirMtimeBefore = fs.statSync(join(home, 'tui-widgets')).mtimeMs
    const signatureBefore = widget.pollSignatureNow()
    writeOwn(home, 'dsh-live', 'after\n')
    const dirMtimeAfter = fs.statSync(join(home, 'tui-widgets')).mtimeMs
    assert.equal(dirMtimeAfter, dirMtimeBefore,
      'precondition: an in-place rewrite leaves the directory mtime alone')

    // The decisive assertion: the watch-less signature must move even though
    // the directory did not. A "stat the directory only" poll fails here.
    assert.notEqual(widget.pollSignatureNow(), signatureBefore,
      'the watch-less poll signature sees the in-place rewrite')

    const baseline = repaints
    // This waitFor is the END-TO-END half only, and on its own it proves
    // little: the first watch-less tick always differs from the directory
    // shape above, so even an mtime-only signature would repaint here. The
    // decisive assertion is the direct `pollSignatureNow()` comparison above;
    // this one only shows the poll actually reaches the render cache.
    await waitFor(() => widget.render(80)[0] === 'after',
      WIDGET_FALLBACK_POLL_MS * 4 + WATCH_CEILING_MS,
      'the watch-less poll picks up the in-place rewrite')
    assert.equal(repaints - baseline, 1, 'the rewrite repainted exactly once')
  } finally {
    widget.dispose()
  }
}))

/**
 * THE correctness case for the fallback poll.
 *
 * Scenario: the watcher is dead but nothing knows it. On Linux, removing a
 * watched directory silently kills the watch while the inode number is freed
 * for reuse — so the dock can hold a dead handle whose directory is byte-for-
 * byte "the same inode" as the one on disk (observed in CI: 8785924 ->
 * 8785924). An inode comparison cannot see this. The inode check is a latency
 * optimisation, not a liveness signal.
 *
 * The poll is therefore the ONLY thing that can prove the content is fresh,
 * which means it must fingerprint the FILES on every tick, with or without a
 * watcher attached. This test fakes exactly that state — a watcher that looks
 * alive and an inode that looks unchanged — and requires the poll to notice an
 * in-place rewrite anyway.
 *
 * It goes red against the "stat the directory only while a watcher is
 * attached" design, which is why it exists.
 */
test('a dead watcher with an unchanged inode still gets its rewrite from the poll', () => withHome(async home => {
  const widget = new ExternalWidgetFile()
  writeOwn(home, 'dsh-live', 'first\n')
  let repaints = 0
  widget.start(() => { repaints += 1 })
  try {
    assert.deepEqual(widget.render(80), ['first'], 'precondition: the row is cached')

    // Fake "the watcher is alive but useless": keep a non-undefined handle so
    // the code takes its watched path, while the handle itself can no longer
    // deliver anything. The inode is left matching on purpose.
    const dead = widget.watcher
    assert.ok(dead, 'precondition: a watcher was attached')
    dead.close()
    widget.watcher = dead
    widget.watchedIno = fs.statSync(join(home, 'tui-widgets')).ino
    const signatureWithDeadWatcher = widget.pollSignatureNow()

    const dirMtimeBefore = fs.statSync(join(home, 'tui-widgets')).mtimeMs
    const inoBefore = fs.statSync(join(home, 'tui-widgets')).ino
    const baseline = repaints

    // In-place rewrite: different content AND size, same directory.
    writeOwn(home, 'dsh-live', 'second, longer\n')

    // Preconditions that make the case decisive: nothing about the DIRECTORY
    // moved, so only a per-file fingerprint can see the change.
    assert.equal(fs.statSync(join(home, 'tui-widgets')).mtimeMs, dirMtimeBefore,
      'precondition: an in-place rewrite leaves the directory mtime alone')
    assert.equal(fs.statSync(join(home, 'tui-widgets')).ino, inoBefore,
      'precondition: the directory inode did not change')

    assert.notEqual(widget.pollSignatureNow(), signatureWithDeadWatcher,
      'the poll signature must track the files even while a watcher is attached')

    await waitFor(() => widget.render(80)[0] === 'second, longer',
      WIDGET_FALLBACK_POLL_MS * 4 + WATCH_CEILING_MS,
      'the poll delivers the rewrite despite the dead watcher')
    assert.equal(repaints - baseline, 1, 'the rewrite repainted exactly once')
  } finally {
    widget.dispose()
  }
}))

/**
 * B2 regression: the file signature must not rely on `mtimeMs` alone.
 *
 * On HFS+ / ext3 (1s) and FAT (2s) two rewrites inside one mtime tick are
 * indistinguishable by mtime. Simulated deterministically: pin the mtime to a
 * fixed instant T, take a signature, rewrite the content WITH A DIFFERENT SIZE,
 * then pin the mtime back to the SAME T. Both pins are the same `utimesSync`
 * call with the same argument, so they round identically — an mtime-only
 * signature is therefore byte-identical and cannot notice anything, exactly as
 * on a 1-second-granularity filesystem.
 */
test('the file signature also tracks size and ctime, not just mtime (coarse-mtime filesystems)', () => withHome(async home => {
  const widget = new ExternalWidgetFile()
  writeOwn(home, 'dsh-live', 'before\n')
  widget.start(() => {})
  try {
    assert.deepEqual(widget.render(80), ['before'], 'precondition: the row is cached')
    const attached = widget.watcher
    assert.ok(attached, 'precondition: a watcher was attached')
    attached.close()
    widget.watcher = undefined

    const path = join(home, 'tui-widgets', `dsh-live.${process.pid}.lines`)
    // A fixed instant, whole seconds: two utimesSync calls with this exact
    // argument round to the same stored value on any filesystem.
    const PINNED_AT = new Date('2026-01-02T03:04:05Z')
    fs.utimesSync(path, PINNED_AT, PINNED_AT)
    const pinnedMtime = fs.statSync(path).mtimeMs
    const signatureBefore = widget.pollSignatureNow()

    // Different CONTENT and a different SIZE, then pin the mtime back.
    writeFileSync(path, 'after, and clearly longer\n')
    fs.utimesSync(path, PINNED_AT, PINNED_AT)
    assert.equal(fs.statSync(path).mtimeMs, pinnedMtime,
      'precondition: the rewrite left the mtime bit-identical (a 1s-granularity fs)')

    assert.notEqual(widget.pollSignatureNow(), signatureBefore,
      'size/ctime catch a rewrite that mtime alone cannot distinguish')
  } finally {
    widget.dispose()
  }
}))

/**
 * The `dropStaleWatch()` half of the design, tested directly.
 *
 * `dropStaleWatch()` is a LATENCY optimisation, not correctness: the poll
 * fingerprints the files every tick, so nothing can go stale. What it buys is
 * that when the watched directory really is a different inode, the dead handle
 * is replaced on the spot, so widget updates return to 50ms instead of waiting
 * out the 2s poll — and the stale handle is released rather than lingering.
 *
 * Tested by faking the only state that triggers it without a real swap: leave
 * a handle attached (so `attachWatch()` early-returns) while pointing
 * `watchedIno` at a different number, which is exactly what a re-created
 * directory looks like. Skipped when the platform genuinely reuses the inode
 * number, because then there is nothing stale to detect — the poll covers it.
 */
test('a mismatched watched inode drops the handle on the next refresh', () => withHome(async home => {
  const widget = new ExternalWidgetFile()
  writeOwn(home, 'dsh-live', 'first\n')
  widget.start(() => {})
  try {
    assert.deepEqual(widget.render(80), ['first'], 'precondition: the row is cached')
    const realIno = fs.statSync(join(home, 'tui-widgets')).ino
    const live = widget.watcher
    assert.ok(live, 'precondition: a watcher was attached')

    // Pretend the handle belongs to a directory that no longer exists.
    widget.watchedIno = realIno + 1
    const signatureBefore = widget.pollSignatureNow()

    // Any refresh path must notice and swap the handle. Drive it through the
    // public poll tick rather than the private method.
    writeOwn(home, 'dsh-live', 'second\n')
    // The drop happens on the refresh path and the re-attach on the next poll
    // tick, so wait for the END state, not for the drop alone.
    await waitFor(() => widget.watcher !== undefined && widget.watcher !== live
      && widget.watchedIno === realIno,
      WIDGET_FALLBACK_POLL_MS * 2 + WATCH_CEILING_MS,
      'the stale handle is dropped and a live one records the on-disk inode')
    assert.notEqual(widget.pollSignatureNow(), signatureBefore,
      'the signature moved with the rewrite')
  } finally {
    widget.dispose()
  }
}))

/**
 * B1 regression: remove the directory, re-create it, overwrite the file IN
 * PLACE. The watcher must be re-attached (a zombie handle would make
 * `attachWatch()` a no-op forever), so the rewrite is seen.
 */
test('a directory removed and re-created is watched again, and an in-place rewrite is seen', () => withHome(async home => {
  const widget = new ExternalWidgetFile()
  writeOwn(home, 'dsh-live', 'first\n')
  let repaints = 0
  widget.start(() => { repaints += 1 })
  try {
    assert.deepEqual(widget.render(80), ['first'], 'precondition: the row is cached')

    rmSync(join(home, 'tui-widgets'), { recursive: true, force: true })
    await waitFor(() => widget.render(80).length === 0,
      WIDGET_FALLBACK_POLL_MS * 4 + WATCH_CEILING_MS, 'the removal clears the rows')

    // The invariant behind B1, asserted directly because it is the only part
    // that is decidable on every platform: on Linux inotify watches the INODE,
    // so a removed directory's watch is dead forever; macOS FSEvents watches
    // the PATH and happens to keep working. A surviving `this.watcher` would
    // make attachWatch() early-return on Linux and the re-created directory
    // would never be watched — the event-carrying re-create below only catches
    // that on Linux, so pin the state itself here.
    await waitFor(() => widget.watcher === undefined,
      WIDGET_FALLBACK_POLL_MS * 4 + WATCH_CEILING_MS,
      'a dead watcher is dropped instead of kept as a zombie handle')

    // Re-create and write in one go: no rename, so the directory mtime moves
    // exactly once (at creation) and never again for the rewrite below.
    writeOwn(home, 'dsh-live', 'second\n')
    await waitFor(() => widget.render(80)[0] === 'second',
      WIDGET_FALLBACK_POLL_MS * 4 + WATCH_CEILING_MS, 'the re-created directory is picked up')

    // The title says "watched again", so assert exactly that: the re-attach is
    // synchronous inside the same poll tick that refreshed, so no extra wait
    // is needed. Without this the case would pass even if the dock never
    // watched again — the 2s poll below would still deliver the rewrite.
    assert.ok(widget.watcher, 'a watcher is attached to the re-created directory')

    // Isolation, not a wait: one full poll cadence so the rewrite below cannot
    // be served by the create event that came with the re-create.
    await new Promise(resolve => setTimeout(resolve, WIDGET_FALLBACK_POLL_MS))
    const baseline = repaints
    writeOwn(home, 'dsh-live', 'third\n')
    await waitFor(() => widget.render(80)[0] === 'third',
      WIDGET_FALLBACK_POLL_MS * 4 + WATCH_CEILING_MS,
      'the in-place rewrite after a re-create is discovered')
    assert.equal(repaints - baseline, 1, 'the post-re-create rewrite repainted exactly once')
  } finally {
    widget.dispose()
  }
}))

/**
 * B1 residual (fast delete-and-recreate): the directory disappears and comes
 * back WITHOUT the dock ever observing an empty directory — `rm -rf dir &&
 * mkdir dir` inside one debounce window, or a `mv dir dir.bak && mkdir dir`
 * swap. `readdirSync` succeeds throughout, so the readdir-failure branch never
 * runs, and on Linux inotify the old handle watches a dead directory and never
 * fires again.
 *
 * This is the case that made an inode-comparison design look right and then
 * fail in CI: ext4 reuses the freed inode number, so "inode unchanged" says
 * nothing about whether the watch is alive. The poll therefore fingerprints the
 * FILES on every tick, and this test asserts only what is actually guaranteed:
 * the dock keeps refreshing across such a swap.
 */
test('a directory swapped under us (never seen missing) keeps refreshing, even if the inode is reused', () => withHome(async home => {
  const widget = new ExternalWidgetFile()
  writeOwn(home, 'dsh-live', 'first\n')
  let repaints = 0
  widget.start(() => { repaints += 1 })
  try {
    assert.deepEqual(widget.render(80), ['first'], 'precondition: the row is cached')

    // Swap WITHOUT an observable gap: remove and immediately re-create.
    //
    // The new directory's inode number is deliberately NOT asserted to differ.
    // On Linux the removed directory's inode is released for reuse as soon as
    // the watch goes away, and ext4 handed the very same number straight back
    // in CI (observed: 8785924 -> 8785924). That is exactly why the fallback
    // poll does not treat "inode unchanged" as a liveness signal.
    rmSync(join(home, 'tui-widgets'), { recursive: true, force: true })
    mkdirSync(join(home, 'tui-widgets'), { recursive: true })
    writeOwn(home, 'dsh-live', 'second\n')

    // The poll must reconcile this on its own — no render() drives it, and no
    // watcher event can be assumed (the old handle is dead on Linux).
    await waitFor(() => widget.render(80)[0] === 'second',
      WIDGET_FALLBACK_POLL_MS * 4 + WATCH_CEILING_MS,
      'the swap is reconciled by the poll')

    // A further rewrite must still arrive: whatever happened to the handle,
    // the dock is not permanently stale. (Whether the handle was swapped is
    // covered separately by the mismatched-inode case above; it is a latency
    // concern, not a freshness one.)
    writeOwn(home, 'dsh-live', 'after\n')
    // The rewritten file is picked up even though the directory never looked
    // absent to the dock. (Served by the watcher on Linux, by either path on
    // macOS — the assertion that matters is the inode reconciliation above.)
    await waitFor(() => widget.render(80)[0] === 'after',
      WIDGET_FALLBACK_POLL_MS * 4 + WATCH_CEILING_MS,
      'the swap does not lose subsequent updates')
  } finally {
    widget.dispose()
  }
}))

test('dispose closes the watcher, releases the poll timer and stops repainting', () => withHome(async home => {
  const baselineHandles = process._getActiveHandles().length
  const widget = new ExternalWidgetFile()
  writeOwn(home, 'dsh-demo', 'before\n')
  let repaints = 0
  widget.start(() => { repaints += 1 })
  assert.deepEqual(widget.render(80), ['before'])
  const baseline = repaints
  widget.dispose()
  const afterDisposeHandles = process._getActiveHandles().length
  assert.ok(afterDisposeHandles <= baselineHandles + 1,
    `dispose released its handles (${baselineHandles} → ${afterDisposeHandles})`)

  writeOwn(home, 'dsh-demo', 'after\n')
  // Nothing should happen, so this is a deliberate quiet window (not a wait
  // for a condition): one full poll cadence plus debounce.
  await new Promise(resolve => setTimeout(resolve, WIDGET_FALLBACK_POLL_MS + WIDGET_WATCH_DEBOUNCE_MS * 4))
  assert.equal(repaints - baseline, 0, 'a disposed dock never repaints again')
  assert.deepEqual(widget.render(80), ['before'],
    'render keeps serving the last snapshot (no IO, no resurrection)')
}))
