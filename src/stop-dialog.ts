/**
 * The stop-everything confirmation dialog — the gate behind the double-Esc
 * stop gesture.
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

/** The two choices in display order; index 0 (STOP) is preselected. */
export const STOP_CONFIRM_OPTION_IDS: ReadonlyArray<'stop' | 'cancel'> = ['stop', 'cancel']

/** What the dialog says: the title plus the "what is running" body points. */
export interface StopConfirmWording {
  title: string
  body: readonly string[]
}

/** Build the stop-everything wording describing what will be cancelled. */
export function stopConfirmWording(mainRunning: boolean, runningChildren: number): StopConfirmWording {
  const running: string[] = []
  if (mainRunning) running.push(t('stop.confirm.mainRunning'))
  if (runningChildren > 0) {
    running.push(runningChildren === 1
      ? t('stop.confirm.childrenOne', { count: runningChildren })
      : t('stop.confirm.childrenMany', { count: runningChildren }))
  }
  const situation = running.length > 0
    ? t('stop.confirm.situation', { parts: running.join(t('stop.confirm.joiner')) })
    : t('stop.confirm.idle')
  return {
    title: t('stop.confirm.title'),
    body: [
      situation,
      t('stop.confirm.reassure'),
    ],
  }
}

/** The fixed option rows for one wording. */
export function stopConfirmOptions(): ReadonlyArray<{ id: 'stop' | 'cancel'; text: string }> {
  return [
    { id: 'stop', text: t('stop.option.stop') },
    { id: 'cancel', text: t('stop.option.cancel') },
  ]
}

/** Accent-BOLD dialog title. */
export function stopConfirmTitle(wording: StopConfirmWording): string {
  return wording.title
}

/** Footer hint — resolved per call so a live language switch repaints it. */
export function stopConfirmFooter(): string {
  return t('stop.footer')
}

/** Pure dialog state: which row is highlighted, and the terminal outcome. */
export type StopConfirmState = ConfirmDialogState

export const initialStopConfirmState: () => StopConfirmState = initialConfirmDialogState

/** Apply one raw key sequence to the dialog state. */
export function updateStopConfirm(state: StopConfirmState, data: string): StopConfirmState {
  return updateConfirmDialog(state, data, STOP_CONFIRM_OPTION_IDS.length)
}

/** Resolved dialog outcome: `'stop'`, or undefined on cancel. */
export function stopConfirmOutcome(state: StopConfirmState): 'stop' | undefined {
  return confirmDialogOutcome(state, STOP_CONFIRM_OPTION_IDS) === 'stop' ? 'stop' : undefined
}

function stopConfirmSpec(wording: StopConfirmWording): ConfirmDialogSpec<'stop' | 'cancel'> {
  return {
    title: stopConfirmTitle(wording),
    bodyLines: wording.body,
    options: stopConfirmOptions().map(o => ({ id: o.id, label: o.text })),
    footer: stopConfirmFooter(),
  }
}

/** The framed overlay component backed by {@link ConfirmDialogPanel}. */
export class StopConfirmPanel extends ConfirmDialogPanel<'stop' | 'cancel'> {
  constructor(
    theme: TuiTheme,
    wording: StopConfirmWording,
    onFinish: (outcome: 'stop' | undefined) => void,
    requestRender: () => void,
  ) {
    super(
      theme,
      () => stopConfirmSpec(wording),
      outcome => onFinish(outcome === 'stop' ? 'stop' : undefined),
      requestRender,
    )
  }
}

/**
 * Open the stop-everything confirmation dialog.
 * Resolves `'stop'` when confirmed, `'cancelled'` otherwise.
 */
export async function openStopConfirmDialog(
  tui: TUI,
  theme: TuiTheme,
  mainRunning: boolean,
  runningChildren: number,
  restoreFocus: () => void,
): Promise<'stop' | 'cancelled'> {
  const outcome = await openConfirmDialog({
    tui,
    theme,
    getSpec: () => stopConfirmSpec(stopConfirmWording(mainRunning, runningChildren)),
    restoreFocus,
  })
  return outcome === 'stop' ? 'stop' : 'cancelled'
}
