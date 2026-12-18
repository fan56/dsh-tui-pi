/**
 * Resize-triggered transcript relayout guard.
 *
 * The resize timer fires outside every other try/catch on the render path —
 * pi-tui's frame callback and the command dispatcher are not on it — so a
 * throw from `renderer.relayout()` would escape the 0ms timer as an uncaught
 * exception and kill the TUI process on a terminal resize. Keep the failure
 * contained and report it through the caller's notice channel (never stderr:
 * raw writes paint over the alt-screen, issue #5).
 */

import { t } from './i18n/index.ts'

/** Minimal seam: anything exposing the transcript's `relayout()`. */
export interface RelayoutTarget {
  relayout(): void
}

/**
 * Run `renderer.relayout()` without letting a throw escape the timer.
 * Failures go to `report` once (traced through the shared notice bridge by
 * the caller); a throwing reporter is itself contained so the timer callback
 * can never throw.
 */
export function runRelayoutGuarded(
  renderer: RelayoutTarget,
  report: (message: string) => void,
): void {
  try {
    renderer.relayout()
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    try {
      report(t('tui.relayout.failed', { error: detail }))
    } catch {
      /* reporting must never escape the timer either */
    }
  }
}
