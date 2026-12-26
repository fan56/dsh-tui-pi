/**
 * The submit routing dialog — shown when the user submits a prompt while the
 * main agent is mid-turn (docs/design-steer-followup.md §二.1).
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
import { normalizePreview } from './sessions.ts'
import type { PromptRoute } from './steer-flow.ts'
import type { TuiTheme } from './theme/index.ts'

/** The two routing choices in display order (design §二.1). */
export function routeOptions(): ReadonlyArray<{ id: PromptRoute; title: string; hint: string }> {
  return [
    { id: 'followup', title: t('route.option.followup'), hint: t('route.option.followupHint') },
    { id: 'steer', title: t('route.option.steer'), hint: t('route.option.steerHint') },
  ]
}

/** Pure dialog state: which row is highlighted, and the terminal outcome. */
export type RouteDialogState = ConfirmDialogState

export const initialRouteDialogState: () => RouteDialogState = initialConfirmDialogState

/** Apply one raw key sequence to the dialog state. */
export function updateRouteDialog(state: RouteDialogState, data: string): RouteDialogState {
  return updateConfirmDialog(state, data, routeOptions().length)
}

/** Resolved dialog outcome: the chosen route, or undefined on cancel. */
export function routeDialogOutcome(state: RouteDialogState): PromptRoute | undefined {
  return confirmDialogOutcome(state, routeOptions().map(o => o.id))
}

/** Footer hint — resolved per call so a live language switch repaints it. */
export function routeDialogFooter(): string {
  return t('route.footer')
}

function routeDialogSpec(draft: string): ConfirmDialogSpec<PromptRoute> {
  // Review S1: the preview is display-only — fold multi-line drafts onto one row.
  const preview = normalizePreview(draft, 400)
  return {
    title: t('route.title'),
    bodyLines: [preview === '' ? t('route.preview.empty') : preview],
    options: routeOptions().map(o => ({ id: o.id, label: o.title, hint: o.hint })),
    footer: routeDialogFooter(),
  }
}

/** The framed overlay component backed by {@link ConfirmDialogPanel}. */
export class RouteDialogPanel extends ConfirmDialogPanel<PromptRoute> {
  constructor(
    theme: TuiTheme,
    draft: string,
    onFinish: (route: PromptRoute | undefined) => void,
    requestRender: () => void,
  ) {
    super(theme, () => routeDialogSpec(draft), onFinish, requestRender)
  }
}

/**
 * Open the routing dialog for one submitted draft. Resolves with the chosen
 * route, or `undefined` on cancel / mount failure.
 */
export function openSubmitRouteDialog(
  tui: TUI,
  theme: TuiTheme,
  draft: string,
  restoreFocus: () => void,
): Promise<PromptRoute | undefined> {
  return openConfirmDialog({
    tui,
    theme,
    getSpec: () => routeDialogSpec(draft),
    restoreFocus,
  })
}
