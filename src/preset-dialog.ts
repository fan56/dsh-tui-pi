/**
 * The preset-switch confirmation dialog + the switch orchestration.
 *
 * Whenever a live session exists, switching presets goes through this
 * confirmation gate (fork / fresh / cancel); without a live session the
 * selection applies directly.
 */

import type { TUI } from '@earendil-works/pi-tui'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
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
import type { PresetEntry, PresetState } from './preset.ts'
import type { TuiTheme } from './theme/index.ts'

/** The three choices in display order; index 0 is preselected. */
export const PRESET_CONFIRM_OPTION_IDS: ReadonlyArray<'fork' | 'fresh' | 'cancel'> = ['fork', 'fresh', 'cancel']

/** Dialog wording for switching to a different preset vs restarting the current one. */
export interface PresetConfirmWording {
  title: string
  /** The fork option's row text (carries the conversation). */
  fork: string
  /** The fresh option's row text (empty new session). */
  fresh: string
  /** The first body point (what "applying" means here). */
  firstPoint: string
}

/** The dialog wording for `name`: `restart` marks a re-selection of the current preset. */
export function presetConfirmWording(name: string, restart: boolean): PresetConfirmWording {
  return restart
    ? {
        title: t('presetdlg.title.restart', { name }),
        fork: t('presetdlg.fork.restart', { name }),
        fresh: t('presetdlg.fresh.restart', { name }),
        firstPoint: t('presetdlg.point.restart', { name }),
      }
    : {
        title: t('presetdlg.title.switch', { name }),
        fork: t('presetdlg.fork.switch', { name }),
        fresh: t('presetdlg.fresh.switch', { name }),
        firstPoint: t('presetdlg.point.switch', { name }),
      }
}

/** The fixed option rows for one wording. */
export function presetConfirmOptions(wording: PresetConfirmWording): ReadonlyArray<{ id: 'fork' | 'fresh' | 'cancel'; text: string }> {
  return [
    { id: 'fork', text: wording.fork },
    { id: 'fresh', text: wording.fresh },
    { id: 'cancel', text: t('presetdlg.option.cancel') },
  ]
}

/** Accent-BOLD dialog title. */
export function presetConfirmTitle(wording: PresetConfirmWording): string {
  return wording.title
}

/** The fixed body points, one entry per bullet — wrapped before painting. */
export function presetConfirmBody(wording: PresetConfirmWording): readonly string[] {
  return [
    wording.firstPoint,
    t('presetdlg.carry'),
  ]
}

/** Footer hint — resolved per call so a live language switch repaints it. */
export function presetConfirmFooter(): string {
  return t('presetdlg.footer')
}

/** Pure dialog state: which row is highlighted, and the terminal outcome. */
export type PresetConfirmState = ConfirmDialogState

export const initialPresetConfirmState: () => PresetConfirmState = initialConfirmDialogState

/** Apply one raw key sequence to the dialog state. */
export function updatePresetConfirm(state: PresetConfirmState, data: string): PresetConfirmState {
  return updateConfirmDialog(state, data, PRESET_CONFIRM_OPTION_IDS.length)
}

/** Resolved dialog outcome: the chosen action, or undefined on cancel. */
export function presetConfirmOutcome(state: PresetConfirmState): 'fork' | 'fresh' | 'cancel' | undefined {
  return confirmDialogOutcome(state, PRESET_CONFIRM_OPTION_IDS)
}

function presetConfirmSpec(wording: PresetConfirmWording): ConfirmDialogSpec<'fork' | 'fresh' | 'cancel'> {
  return {
    title: presetConfirmTitle(wording),
    bodyLines: presetConfirmBody(wording),
    options: presetConfirmOptions(wording).map(o => ({ id: o.id, label: o.text })),
    footer: presetConfirmFooter(),
  }
}

/** The framed overlay component backed by {@link ConfirmDialogPanel}. */
export class PresetConfirmPanel extends ConfirmDialogPanel<'fork' | 'fresh' | 'cancel'> {
  constructor(
    theme: TuiTheme,
    wording: PresetConfirmWording,
    onFinish: (outcome: 'fork' | 'fresh' | 'cancel' | undefined) => void,
    requestRender: () => void,
  ) {
    super(theme, () => presetConfirmSpec(wording), onFinish, requestRender)
  }
}

/**
 * Open the preset-switch confirmation dialog for one target preset.
 * Resolves `'fork'` / `'fresh'` or `'cancelled'` on Esc / mount failure.
 */
export async function openPresetConfirmDialog(
  tui: TUI,
  theme: TuiTheme,
  presetName: string,
  restart: boolean,
  restoreFocus: () => void,
): Promise<'fork' | 'fresh' | 'cancelled'> {
  const outcome = await openConfirmDialog({
    tui,
    theme,
    getSpec: () => presetConfirmSpec(presetConfirmWording(presetName, restart)),
    restoreFocus,
  })
  return outcome === 'fork' || outcome === 'fresh' ? outcome : 'cancelled'
}

// ------------------------------------------------------------ the switch flow --

/** What one switch attempt ended as (the command echo rides on `message`). */
export interface PresetSwitchOutcome {
  /** True when the selection was committed and the session restarted. */
  switched: boolean
  /** The user-facing echo line (translated at call time). */
  message: string
}

/** The live seams the switch needs — structural so tests can pass fakes. */
export interface PresetSwitchDeps {
  hasLiveSession(): boolean
  confirmSwitch(presetName: string, restart: boolean): Promise<'fork' | 'fresh' | 'cancel'>
  commit(presetId: string): Promise<void> | void
  forkCommit(presetId: string): Promise<void> | void
}

/**
 * One preset switch, from any entry path (picker Enter, `/preset <name>`,
 * `/preset next`). With a live session the confirmation dialog gates it;
 * without one the selection applies directly.
 */
export async function performPresetSwitch(
  state: PresetState,
  target: PresetEntry,
  deps: PresetSwitchDeps,
): Promise<PresetSwitchOutcome> {
  if (deps.hasLiveSession()) {
    const restart = state.roster[state.index]?.id === target.id
    const action = await deps.confirmSwitch(target.name, restart)
    if (action === 'cancel') {
      return { switched: false, message: t('presetdlg.echo.unchanged') }
    }
    const previousIndex = state.index
    const index = state.roster.findIndex(preset => preset.id === target.id)
    try {
      if (index >= 0) state.index = index
      if (action === 'fork') {
        await deps.forkCommit(target.id)
        return { switched: true, message: t('presetdlg.echo.forked', { name: target.name }) }
      }
      await deps.commit(target.id)
      return { switched: true, message: t('presetdlg.echo.fresh', { name: target.name }) }
    } catch (error) {
      state.index = previousIndex
      throw error
    }
  }
  const index = state.roster.findIndex(preset => preset.id === target.id)
  if (index >= 0) state.index = index
  await deps.commit(target.id)
  return { switched: true, message: t('presetdlg.echo.direct', { name: target.name }) }
}

/**
 * The balanced completed-turn prefix of a session snapshot: every event up
 * to and including the last `turn/end`.
 */
export function completedTurnSeed(events: readonly SessionEvent[]): readonly SessionEvent[] {
  let lastEnd = -1
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i]!.type === 'turn/end') {
      lastEnd = i
      break
    }
  }
  return lastEnd < 0 ? [] : events.slice(0, lastEnd + 1)
}
