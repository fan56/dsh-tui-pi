/**
 * The fork-at-turn confirmation dialog — the /history browser's `f` key.
 *
 * Mounts as its own overlay ON TOP of the open browser (the browser stays
 * mounted underneath and keeps the keyboard after the dialog resolves).
 */

import type { TUI } from '@earendil-works/pi-tui'
import {
  ConfirmDialogPanel,
  confirmDialogOutcome,
  initialConfirmDialogState,
  openConfirmDialog,
  updateConfirmDialog,
  type ConfirmDialogSpec,
  type ConfirmDialogState,
} from './confirm-dialog.ts'
import { t } from './i18n/index.ts'
import type { TuiTheme } from './theme/index.ts'

/** The two choices in display order; index 0 is preselected. */
export const FORK_AT_TURN_OPTION_IDS: ReadonlyArray<'fork' | 'cancel'> = ['fork', 'cancel']

/** Accent-BOLD dialog title (`N` = the selected turn's number). */
export function forkAtTurnTitle(turnLabel: string): string {
  return t('fork.title', { turn: turnLabel })
}

/**
 * The fixed body points, one entry per bullet — wrapped before painting.
 * `detachedLiveId` is set when the browsed session is a cold read so the
 * body states that the live session will be detached.
 */
export function forkAtTurnBody(turnLabel: string, totalTurns: number, detachedLiveId?: string): readonly string[] {
  return [
    t('fork.body.carry', { turn: turnLabel, total: totalTurns }),
    detachedLiveId === undefined
      ? t('fork.body.resume')
      : t('fork.body.detach', { id: detachedLiveId }),
  ]
}

/** The fixed option rows for one target turn. */
export function forkAtTurnOptions(turnLabel: string): ReadonlyArray<{ id: 'fork' | 'cancel'; text: string }> {
  return [
    { id: 'fork', text: t('fork.option.fork', { turn: turnLabel }) },
    { id: 'cancel', text: t('fork.option.cancel') },
  ]
}

/** Footer hint — resolved per call so a live language switch repaints it. */
export function forkAtTurnFooter(): string {
  return t('fork.footer')
}

/** Pure dialog state: which row is highlighted, and the terminal outcome. */
export type ForkAtTurnState = ConfirmDialogState

export const initialForkAtTurnState: () => ForkAtTurnState = initialConfirmDialogState

/** Apply one raw key sequence to the dialog state. */
export function updateForkAtTurn(state: ForkAtTurnState, data: string): ForkAtTurnState {
  return updateConfirmDialog(state, data, FORK_AT_TURN_OPTION_IDS.length)
}

/** Resolved dialog outcome: the chosen action, or undefined on cancel. */
export function forkAtTurnOutcome(state: ForkAtTurnState): 'fork' | 'cancel' | undefined {
  return confirmDialogOutcome(state, FORK_AT_TURN_OPTION_IDS)
}

function forkAtTurnSpec(
  turnLabel: string,
  totalTurns: number,
  detachedLiveId: string | undefined,
): ConfirmDialogSpec<'fork' | 'cancel'> {
  return {
    title: forkAtTurnTitle(turnLabel),
    bodyLines: forkAtTurnBody(turnLabel, totalTurns, detachedLiveId),
    options: forkAtTurnOptions(turnLabel).map(o => ({ id: o.id, label: o.text })),
    footer: forkAtTurnFooter(),
  }
}

/** The framed overlay component backed by {@link ConfirmDialogPanel}. */
export class ForkAtTurnPanel extends ConfirmDialogPanel<'fork' | 'cancel'> {
  constructor(
    theme: TuiTheme,
    turnLabel: string,
    totalTurns: number,
    detachedLiveId: string | undefined,
    onFinish: (outcome: 'fork' | 'cancel' | undefined) => void,
    requestRender: () => void,
  ) {
    super(theme, () => forkAtTurnSpec(turnLabel, totalTurns, detachedLiveId), onFinish, requestRender)
  }
}

/**
 * Open the fork-at-turn confirmation dialog over the OPEN browser.
 * Resolves `'fork'` when explicitly confirmed, `'cancelled'` otherwise.
 */
export async function openForkAtTurnDialog(
  tui: TUI,
  theme: TuiTheme,
  turnLabel: string,
  totalTurns: number,
  detachedLiveId: string | undefined,
  restoreFocus: () => void,
): Promise<'fork' | 'cancelled'> {
  const outcome = await openConfirmDialog({
    tui,
    theme,
    getSpec: () => forkAtTurnSpec(turnLabel, totalTurns, detachedLiveId),
    restoreFocus,
  })
  return outcome === 'fork' ? 'fork' : 'cancelled'
}
