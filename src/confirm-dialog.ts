/**
 * Shared confirmation dialog reducer, panel component, and overlay launcher.
 *
 * Unifies the pure key->state reducer (`initialConfirmDialogState`,
 * `updateConfirmDialog`, `confirmDialogOutcome`), framed rendering with a
 * cached `readonly string[]` output for pi-tui 1.12's `ChildLines` fast-path,
 * and safe single-settle `PanelHost` mounting across the confirmation dialogs
 * (repair, submit-route, history-fork, stop-all, preset-switch).
 */

import { getKeybindings, type Component, type TUI } from '@earendil-works/pi-tui'
import { PanelHost, panelThemeFns } from './panels.ts'
import { BOLD, RESET, ansiFg, type TuiTheme } from './theme/index.ts'
import { clipToWidth, wrapText } from './text.ts'

/** One selectable option row in a confirmation dialog. */
export interface ConfirmDialogOption<Id extends string = string> {
  id: Id
  /** Primary option label rendered after `<marker> <n>. `. */
  label: string
  /** Optional hint appended after ` — `. */
  hint?: string
}

/** Declarative display content for a single confirmation dialog render. */
export interface ConfirmDialogSpec<Id extends string = string> {
  /** Accent-bold title line (callers supply any leading `● ` glyph). */
  title: string
  /** Wrapped muted body lines rendered below the divider rule. */
  bodyLines: readonly string[]
  /** Selectable options in display order (1-based digit hotkeys match order). */
  options: readonly ConfirmDialogOption<Id>[]
  /** Subtle shortcut legend shown along the bottom. */
  footer: string
}

/** Pure dialog state: highlighted row index and single terminal outcome. */
export interface ConfirmDialogState {
  selected: number
  /** Set once by Enter (`'confirm'`) or Esc (`'cancel'`); further input is ignored. */
  settled?: 'confirm' | 'cancel'
}

/** Initial dialog state with index 0 preselected. */
export function initialConfirmDialogState(): ConfirmDialogState {
  return { selected: 0 }
}

/**
 * Apply one raw key sequence to a confirmation dialog state.
 * Supports cancel (Esc/Ctrl+C), submit (Enter), up/down arrows, and 1-based
 * digit direct-select. Unknown keys are no-ops; settled state is immutable.
 */
export function updateConfirmDialog(
  state: ConfirmDialogState,
  data: string,
  optionCount: number,
): ConfirmDialogState {
  if (state.settled !== undefined) return state
  const kb = getKeybindings()
  if (kb.matches(data, 'tui.select.cancel')) return { ...state, settled: 'cancel' }
  if (kb.matches(data, 'tui.input.submit')) return { ...state, settled: 'confirm' }
  if (kb.matches(data, 'tui.select.up')) {
    return { ...state, selected: Math.max(0, state.selected - 1) }
  }
  if (kb.matches(data, 'tui.select.down')) {
    return { ...state, selected: Math.min(Math.max(0, optionCount - 1), state.selected + 1) }
  }
  const digit = /^([1-9])$/.exec(data)
  if (digit !== null) {
    const index = Number(digit[1]) - 1
    if (index < optionCount) return { ...state, selected: index }
  }
  return state
}

/** Resolve the selected option id on `'confirm'`, or `undefined` otherwise. */
export function confirmDialogOutcome<Id extends string>(
  state: ConfirmDialogState,
  optionIds: readonly Id[],
): Id | undefined {
  if (state.settled !== 'confirm') return undefined
  return optionIds[state.selected]
}

/**
 * Shared framed confirmation overlay component. Caches rendered lines per
 * `(width, selected, title, footer, body, options)` so idle frames reuse the
 * exact array reference under pi-tui 1.12's `ChildLines` optimization.
 */
export class ConfirmDialogPanel<Id extends string> implements Component {
  private readonly theme: TuiTheme
  private readonly getSpec: () => ConfirmDialogSpec<Id>
  private readonly onFinish: (outcome: Id | undefined) => void
  private readonly requestRenderFn: () => void
  private state: ConfirmDialogState = initialConfirmDialogState()
  private cachedWidth = -1
  private cachedSelected = -1
  private cachedKey = ''
  private cachedLines: readonly string[] | undefined

  constructor(
    theme: TuiTheme,
    getSpec: () => ConfirmDialogSpec<Id>,
    onFinish: (outcome: Id | undefined) => void,
    requestRender: () => void,
  ) {
    this.theme = theme
    this.getSpec = getSpec
    this.onFinish = onFinish
    this.requestRenderFn = requestRender
  }

  invalidate(): void {
    this.cachedLines = undefined
  }

  render(width: number): readonly string[] {
    const spec = this.getSpec()
    const key = [
      spec.title,
      spec.footer,
      ...spec.bodyLines,
      ...spec.options.map(o => `${o.id}\0${o.label}\0${o.hint ?? ''}`),
    ].join('\n')
    if (
      this.cachedLines !== undefined &&
      this.cachedWidth === width &&
      this.cachedSelected === this.state.selected &&
      this.cachedKey === key
    ) {
      return this.cachedLines
    }
    const fns = panelThemeFns(this.theme)
    const wrap = Math.max(2, width - 2)
    // Word-wrap plain text BEFORE styling (iron rule 3).
    const lines: string[] = [
      fns.accent(BOLD + clipToWidth(spec.title, wrap) + RESET),
      fns.subtle('─'.repeat(Math.min(wrap, Math.max(12, wrap)))),
      ...spec.bodyLines.flatMap(point =>
        wrapText(point, wrap).map(segment => fns.muted(clipToWidth(segment, wrap)))),
      '',
    ]
    for (let i = 0; i < spec.options.length; i++) {
      const option = spec.options[i]!
      const marker = i === this.state.selected ? '▸' : ' '
      const body = option.hint !== undefined && option.hint !== ''
        ? `${option.label} — ${option.hint}`
        : option.label
      const row = clipToWidth(`${marker} ${i + 1}. ${body}`, wrap)
      lines.push(i === this.state.selected
        ? ansiFg(this.theme.palette.accent) + BOLD + row + RESET
        : fns.muted(row))
    }
    lines.push('')
    lines.push(fns.subtle(clipToWidth(spec.footer, wrap)))
    this.cachedWidth = width
    this.cachedSelected = this.state.selected
    this.cachedKey = key
    this.cachedLines = lines
    return lines
  }

  handleInput(data: string): void {
    const spec = this.getSpec()
    const previous = this.state
    this.state = updateConfirmDialog(this.state, data, spec.options.length)
    if (this.state === previous) return
    if (this.state.settled === undefined) {
      this.cachedLines = undefined
      this.requestRenderFn()
      return
    }
    this.onFinish(confirmDialogOutcome(this.state, spec.options.map(o => o.id)))
  }
}

/**
 * Mount a confirmation dialog via `PanelHost` with guaranteed single-settle
 * and editor focus restoration. Mount failures are treated as cancel so a
 * half-mounted dialog can never imply consent.
 */
export function openConfirmDialog<Id extends string>(options: {
  tui: TUI
  theme: TuiTheme
  getSpec: () => ConfirmDialogSpec<Id>
  restoreFocus: () => void
  width?: `${number}%` | number
  maxHeight?: `${number}%` | number
}): Promise<Id | undefined> {
  return new Promise(resolve => {
    let settled = false
    const settle = (outcome: Id | undefined): void => {
      if (settled) return
      settled = true
      resolve(outcome)
    }
    const host = new PanelHost(options.tui, options.theme, () => {
      options.restoreFocus()
      settle(undefined)
    })
    const finish = (outcome: Id | undefined): void => {
      host.close()
      options.restoreFocus()
      settle(outcome)
    }
    const panel = new ConfirmDialogPanel(
      options.theme,
      options.getSpec,
      outcome => finish(outcome),
      () => options.tui.requestRender(),
    )
    host.open(panel, options.width ?? '70%', options.maxHeight ?? '75%')
  })
}
