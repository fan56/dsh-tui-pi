/**
 * The /resume repair confirmation dialog — shown when a picked session's
 * log fails to load with a corrupt-log error (src/log-repair.ts
 * `isCorruptLogError`). Repairing rewrites user data on disk, so it is
 * NEVER done implicitly: this dialog is the explicit confirmation gate.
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
export function repairConfirmOptions(): ReadonlyArray<{ id: 'repair' | 'cancel'; title: string; hint: string }> {
  return [
    { id: 'repair', title: t('repair.option.repair'), hint: t('repair.option.repairHint') },
    { id: 'cancel', title: t('repair.option.cancel'), hint: t('repair.option.cancelHint') },
  ]
}

/** The fixed body copy (spec wording): what happened, what repair does, what is kept. */
export function repairConfirmMessage(): string {
  return t('repair.confirm.body')
}

/** Footer hint — resolved per call so a live language switch repaints it. */
export function repairConfirmFooter(): string {
  return t('repair.footer')
}

/** Pure dialog state: which row is highlighted, and the terminal outcome. */
export type RepairConfirmState = ConfirmDialogState

export const initialRepairConfirmState: () => RepairConfirmState = initialConfirmDialogState

/** Apply one raw key sequence to the dialog state. */
export function updateRepairConfirm(state: RepairConfirmState, data: string): RepairConfirmState {
  return updateConfirmDialog(state, data, repairConfirmOptions().length)
}

/** Resolved dialog outcome: the chosen action, or undefined on cancel. */
export function repairConfirmOutcome(state: RepairConfirmState): 'repair' | 'cancel' | undefined {
  return confirmDialogOutcome(state, repairConfirmOptions().map(o => o.id))
}

function repairConfirmSpec(): ConfirmDialogSpec<'repair' | 'cancel'> {
  return {
    title: t('repair.confirm.title'),
    bodyLines: [repairConfirmMessage()],
    options: repairConfirmOptions().map(o => ({ id: o.id, label: o.title, hint: o.hint })),
    footer: repairConfirmFooter(),
  }
}

/** The framed overlay component backed by {@link ConfirmDialogPanel}. */
export class RepairConfirmPanel extends ConfirmDialogPanel<'repair' | 'cancel'> {
  constructor(
    theme: TuiTheme,
    onFinish: (outcome: 'repair' | 'cancel' | undefined) => void,
    requestRender: () => void,
  ) {
    super(theme, repairConfirmSpec, onFinish, requestRender)
  }
}

/**
 * Open the repair confirmation dialog for one corrupt resume target.
 * Resolves `'repair'` when explicitly confirmed, `'cancelled'` otherwise.
 */
export async function openRepairConfirmDialog(
  tui: TUI,
  theme: TuiTheme,
  restoreFocus: () => void,
): Promise<'repair' | 'cancelled'> {
  const outcome = await openConfirmDialog({ tui, theme, getSpec: repairConfirmSpec, restoreFocus })
  return outcome === 'repair' ? 'repair' : 'cancelled'
}
