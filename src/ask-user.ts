/**
 * Ask the human a question while the model is mid-turn.
 *
 * Wires the upstream `ctx.userQuestions` capability seam (`dsh-user-questions`)
 * with a terminal-side UI: a DOCKED panel pinned above the chat input (the
 * Todos-panel slot of the widgets dock — not a floating overlay) that pauses
 * the tool call until the human answers, then feeds the canonical
 * `AskUserQuestionAnswer` envelope back to `dsh-tool-ask-user` as a normal
 * tool result.
 *
 * Layout — one bordered dock panel showing EXACTLY ONE question at a time
 * (numbered rows, a divider between the question block and its options, and
 * a scroll window so the cursor row is always visible even when the dock is
 * height-capped). With ≥ 2 questions a tab strip under the title carries one
 * tab per question (`[1] · 2✓ · 3` — brackets mark the focused tab, ✓ an
 * answered one); ←/→ (and Tab/Shift-Tab) switch tabs so a question batch
 * never floods the dock:
 *
 *   ┌────────────────────────────────────┐
 *   │ ● Questions (1/2)                  │
 *   │ [1] · 2                            │   (tab strip, ≥ 2 questions only)
 *   │ SELECTION                          │
 *   │ ─────────────────────────────      │   (table chrome)
 *   │ Fruit  Where should we deploy?     │   (header — not selectable)
 *   │ ─────────────────────────────      │   (divider)
 *   │ ▸ ● 1. staging                     │   (cursor + inline selection mark)
 *   │   ○ 2. production                  │
 *   │      red and round                 │   (option description, own muted line)
 *   │     3. Type something.             │   (sentinel row — inline input)
 *   │                                    │   (blank separator before confirm)
 *   │     ⏎ Confirm answers              │   (when ≥ 2 questions, or any multiSelect)
 *   └────────────────────────────────────┘
 *
 * Ctrl+T folds the whole panel into a 3-line strip (borders + one summary
 * line) so the transcript stays readable while the question pends; the same
 * key unfolds it. While folded only the toggle and the Esc chain do
 * anything — answering keys are inert until the panel is back.
 *
 * While the panel is open it owns the keyboard: it is mounted into the dock
 * slot between the live widgets and the editor, takes focus through
 * `tui.setFocus`, and `setModalActive(true)` routes the app keymap exactly
 * like an open overlay (Esc/Ctrl+C/app keys yield to the panel — Esc never
 * arms the running-task stop from inside a modal). On close the panel
 * unmounts, clears the modal flag, and focus returns to the current editor
 * through `restoreFocus`.
 *
 * The body renders through a scroll window sized from the live terminal
 * height (`askUserMaxVisibleForRows`; the dock budget subtracts the editor,
 * footer and a transcript floor, and falls back to `ASK_USER_MAX_VISIBLE`
 * when the terminal row count is unknown): pi-tui would lay a taller dock
 * out at full height and squeeze the transcript to nothing, so the window
 * caps the body. The window slides with the cursor and the footer gains a
 * `(n/m)` position readout while content overflows.
 *
 * Single-question single-select panel: Enter on an option (or committing a
 * filled sentinel) submits immediately. A multiSelect question — even a lone
 * one — gets a Confirm row instead of auto-submitting, so the user can pick
 * several options first. Multi-question panel: answering a single-select tab
 * auto-advances the focus to the next unanswered tab (or onto the Confirm
 * row once everything is answered). Enter on the Confirm row hops
 * to the review page (all answers listed, each editable in place). Esc
 * double-press within 200 ms declines — but terminal key auto-repeat (holding
 * Esc) is ignored below `ESC_REPEAT_GUARD_MS`, so a long press cannot
 * accidentally fire the decline. The provider returns the "declined" envelope
 * and the model reads it as a normal user reply. An aborted request signal
 * (`request.signal`) settles declined too — we resolve the declined envelope
 * instead of rejecting ASK_ABORTED because the upstream service already
 * screens entry-time aborts and an aborted step discards the result anyway.
 *
 * Pure logic lives in the top of this file (initial state, answer envelope,
 * declined envelope, double-Esc state machine, row-layout math) so it can be
 * unit-tested without a TTY. The component below owns the TUI render +
 * keyboard handling; the install function at the bottom registers the
 * provider under `ctx.userQuestions` (a Cordis effect, single active
 * provider in the tree).
 *
 * Inspired by juicesharp/rpiv-ask-user-question
 * (https://github.com/juicesharp/rpiv-ask-user-question).
 */

import { CURSOR_MARKER, getKeybindings, matchesKey, type Component, type KeyId, type TUI } from '@earendil-works/pi-tui'
import type { AskUserQuestionAnswer, AskUserQuestionAnswerItem, AskUserQuestionItem, AskUserQuestionOption } from '@deepseek-ai/dsh-user-questions'
import type { Context } from '@deepseek-ai/cordis'
import {
  readClipboard,
  writeClipboard,
  type ClipboardImpl,
} from './clipboard.ts'
import {
  borderedRow,
  panelBottomBorder,
  panelBoxWidth,
  panelTopBorder,
} from './activity.ts'
import {
  BOLD,
  RESET,
  ansiFg,
  type TuiTheme,
} from './theme/index.ts'
import {
  MARKER_W,
  panelThemeFns,
  TABLE_SEP,
  columnWidths,
  padCell,
  rowMarker,
  tableHeaderLine,
  tableRuleLine,
  type TableColumn,
} from './panels.ts'
import { clipToWidth, wrapText } from './text.ts'
import { emitNotice } from './notice-bridge.ts'
import { t } from './i18n/index.ts'

// ----------------------------------------------------------------- constants --

/** Maximum time between two Esc presses before the second one re-arms instead of firing. */
export const DOUBLE_ESC_WINDOW_MS = 200

/**
 * Minimum gap between two Esc presses below which the second one is treated as
 * terminal key auto-repeat (the user is HOLDING Esc) rather than a deliberate
 * press: repeats leave the state untouched, so a long press can never fire the
 * decline gesture on its own.
 */
export const ESC_REPEAT_GUARD_MS = 50

/** Sentinel row label appended to every question's option list. */
export const SENTINEL_LABEL = 'Type something.'

/** Bracketed-paste markers. pi-tui's StdinBuffer re-wraps the content into
 *  `\x1b[200~content\x1b[201~` and hands the whole string to the focused
 *  component, so a single chunk lands here. Terminals without ?2004 paste
 *  byte-by-byte; the existing single-character append path eats them fine,
 *  so the absence of support needs no special-casing. */
const PASTE_START = '\x1b[200~'
const PASTE_END = '\x1b[201~'

/** Max characters we let a paste grow the live editor buffer to.
 *
 *  The count is in **Unicode codepoints**, not UTF-16 code units and not
 *  UTF-8 bytes — `sanitizePastedText` truncates with `slice(0, maxLen)`
 *  on a codepoint-iterated string, and the panel render path measures
 *  visible width in the same codepoint units. 16 384 codepoints is well
 *  above any sensible free-text answer (typical "give me a one-liner"
 *  Q&A reply is <200 chars), and it caps the worst-case render cost
 *  the panel asks of the line wrapper — at the default 120-column
 *  panel width that's ~140 wrapped lines per paste, still cheap to
 *  reflow on every keystroke.
 *
 *  Note this is INDEPENDENT of the OSC 52 byte cap in `clipboard.ts`
 *  (64 KiB of UTF-8). The two caps guard different threats: PASTE_MAX_LEN
 *  protects the editor's render cost; OSC52_MAX_BYTES protects the
 *  terminal from a multi-MB escape run. A CJK paste can therefore hit
 *  PASTE_MAX_LEN at ~49 KiB of UTF-8 — well under OSC 52's 64 KiB
 *  ceiling — or exceed OSC 52's cap at ~21 333 CJK codepoints while
 *  still being well under PASTE_MAX_LEN. The two limits compose. */
export const PASTE_MAX_LEN = 16384

/** SGR-mouse right-click press encoding (no modifier). pi-tui's TuiAltScreen
 *  eats every mouse event, so this regex is matched against the raw stdin
 *  chunk BEFORE it reaches the upstream handler (see tui.ts). The release
 *  byte is `m`, motion is +32, wheel is +64, modifiers add 4/8/16. */
const RIGHT_CLICK_PRESS_RE = /^\x1b\[<2;\d+;\d+M$/

/** Active panels (single instance, but we still keep a Set to make the
 *  right-click → paste hook a pure function over the live state, and to
 *  keep the door open for stacked panels in the future). */
interface LiveAskUserPanel {
  state: AskUserState
  tui: TUI
}
const livePanels = new Set<LiveAskUserPanel>()

/**
 * Key that folds the whole panel into a 3-line strip (and unfolds it again).
 * A control key on purpose: it must never read as free-text input while the
 * sentinel editor is engaged (folding commits the buffer, exactly like the
 * ↑↓ arrow-exit path does).
 */
export const ASK_COLLAPSE_KEY: KeyId = 'ctrl+t'

/** Decline message embedded into the answer envelope when the user bails. */
export const DECLINE_MESSAGE = 'User declined to answer questions.'

/** Transient hint when Enter lands on an incomplete confirm/submit row. */
export const INCOMPLETE_HINT = 'Answer every question first'

// ------------------------------------------------------------- timeouts --

/** Default no-input window per focused question, in minutes: after this long
 *  without a single keypress the question is auto-answered (recommended
 *  option, plan-safe) and the panel moves on. */
export const ASK_USER_IDLE_MINUTES_DEFAULT = 5

/** Default hard cap per focused question, in minutes: after this long the
 *  question is auto-answered EVEN IF the user keeps interacting — the panel
 *  must never hold a run hostage indefinitely (dual rule with the idle
 *  window; either firing resolves the question). */
export const ASK_USER_ABSOLUTE_MINUTES_DEFAULT = 10

/** Env override for the no-input window (minutes; <= 0 disables the rule). */
export const ASK_USER_IDLE_ENV = 'DSH_TUI_ASK_USER_IDLE_MINUTES'

/** Env override for the hard cap (minutes; <= 0 disables the rule). */
export const ASK_USER_ABSOLUTE_ENV = 'DSH_TUI_ASK_USER_ABSOLUTE_MINUTES'

const MINUTE_MS = 60_000

/** Note folded into the answer envelope's `custom` field when a question was
 *  auto-answered with the recommended option — the model reads the answer as
 *  a tool result, so an automatic pick is declared in-band (same spirit as
 *  DECLINE_MESSAGE), never silently passed off as a human choice. */
export const TIMEOUT_RECOMMENDED_NOTE = 'Auto-answered after the no-input timeout: the recommended option was picked.'

/** Note for a plan-review question auto-answered by timeout: plans are NEVER
 *  auto-approved — the first non-approve option is picked instead. */
export const TIMEOUT_PLAN_DECLINED_NOTE = 'Auto-answered after the no-input timeout: no user input, so the plan was NOT approved.'

/** Note for a question with no options at all — there is no recommended value
 *  to fall back to, so the answer carries the explanation only. */
export const TIMEOUT_NO_DEFAULT_NOTE = 'Auto-answered after the no-input timeout: the question offers no default option to pick.'

/** Note appended when the timeout commits a half-typed sentinel buffer: the
 *  text is the user's own, but it never went through Enter, so the envelope
 *  says so. */
export const TIMEOUT_CUSTOM_NOTE = 'Auto-committed after the no-input timeout: the text typed so far.'

/** Mark left of a question a custom input wrote text into. */
const CUSTOM_MARK = '✎ '

/**
 * Fallback visible body-line cap for the questions/review panes, used only
 * when the terminal row count is unknown (fake TUIs in tests, exotic
 * terminals). Matches the 24-row dock budget: 24 − 8 reserved (editor 3 +
 * footer 1 + status 1 + transcript floor 3) − 10 panel chrome lines = 6.
 * The live path derives the window from the real terminal height via
 * `askUserMaxVisibleForRows`.
 */
export const ASK_USER_MAX_VISIBLE = 6

/**
 * Panel-line overhead inside the dock box: 2 box borders + title(1) + table
 * chrome rules/header(3) + bottom rule(1) + blank(1) + footer(1) = 9 fixed
 * lines, plus 1 line of headroom for a transient hint.
 */
const ASK_USER_VIEW_OVERHEAD = 10

/**
 * Dock rows the ask panel never claims: the editor (3 — border + input +
 * border), the footer (1), the status slot (1) and a transcript floor (3) so
 * the conversation never collapses to nothing while the modal is up.
 */
const ASK_DOCK_RESERVED_ROWS = 8

/**
 * Derive the scroll-window size from the terminal height: the dock stacks
 * (it does not float over the transcript like the old overlay did), so the
 * panel budget is the terminal height minus the reserved dock rows, minus
 * the panel's own chrome. At the 24-row e2e floor this yields exactly
 * ASK_USER_MAX_VISIBLE (6); larger terminals scale up. Without a usable row
 * count it degrades to ASK_USER_MAX_VISIBLE. `extraChromeLines` covers
 * optional interior lines the default budget does not count (the tab strip
 * of a multi-question panel).
 */
export function askUserMaxVisibleForRows(termRows: number | undefined, extraChromeLines = 0): number {
  if (termRows === undefined || !Number.isFinite(termRows) || termRows <= 0) return ASK_USER_MAX_VISIBLE
  return Math.max(1, Math.floor(termRows) - ASK_DOCK_RESERVED_ROWS - ASK_USER_VIEW_OVERHEAD - Math.max(0, extraChromeLines))
}

// ------------------------------------------------------- pure types --

/** A row in the multi-question view. */
export interface FlatRow {
  kind: 'question-header' | 'option' | 'sentinel' | 'confirm'
  questionIndex: number
  /** optionIndex for `option` rows, undefined for everything else. */
  optionIndex?: number
  label: string
  description?: string
  /** Upstream `detail` (supporting text rendered under the header, never in labels). */
  detail?: string
  selectable: boolean
}

/** Pending answer for a single question. */
export interface PendingAnswer {
  /** Selected option labels in display order. Empty when the sentinel/custom path owns this question. */
  selected: readonly string[]
  /** Free-text answer from the sentinel path. Optional — set only when the user typed. */
  custom?: string
}

/**
 * Whole-state of one AskUser overlay. All setters are pure reducers — with
 * ONE deliberate exception: the render pass writes the clamped scroll offset
 * back into `questionsScroll`/`reviewScroll` (see `clampScrollWindow`). The
 * clamp depends on the rendered body height, which only exists at render
 * time; persisting it here makes navigation slide smoothly instead of
 * snapping, and direct render calls simply start from offset 0.
 */
export interface AskUserState {
  questions: readonly AskUserQuestionItem[]
  /** Per-question pending answer. */
  perQuestion: PendingAnswer[]
  /** Cursor position in the focused question's row list (see `buildRowList`). */
  cursorIndex: number
  /**
   * Which question tab the questions pane shows. The pane renders exactly
   * one question at a time; ←/→ (and Tab/Shift-Tab) move this index.
   */
  focusQuestion: number
  /** Panel folded to the 3-line strip (Ctrl+T). While folded only the toggle key and the Esc chain act. */
  collapsed: boolean
  /** Live inline-edit text per question; non-null when the sentinel is engaged for that question. */
  customInputs: (string | null)[]
  /** Live inline edit owner (question index); null when not editing. */
  customEditingFor: number | null
  /** Phase: multi-question uses a review step before submission. */
  phase: 'questions' | 'review'
  /** Cursor over the review rows. Q rows + 1 submit row. */
  reviewIndex: number
  /** Last Esc timestamp for the double-Esc guard. */
  lastEscAt: number | null
  /** The status hint shown above the footer after one Esc press. */
  cancelHint: boolean
  /** Transient "you can't do that yet" hint (e.g. Enter on an incomplete confirm row). Cleared by any navigation. */
  attentionHint: string | null
  /** Questions-pane scroll offset in rendered body lines (clamped by the render pass, see `clampScrollWindow`). */
  questionsScroll: number
  /** Review-pane scroll offset in rendered rows (same mechanism). */
  reviewScroll: number
}

// ---------------------------------------- pure functions (testable) --

/** Initial state for a `questions` payload — defaults: cursor on Q0/option-0, no edit, no Esc history. */
export function initialState(questions: readonly AskUserQuestionItem[]): AskUserState {
  // Snap the starting cursor onto the first SELECTABLE row: index 0 is the
  // question header (unselectable), and a cursor parked there would render
  // no ▸ marker at all and ignore Enter/digits.
  const perQuestion = questions.map(() => ({ selected: [] }))
  const rows = buildRowList(questions, perQuestion, 0)
  return {
    questions,
    perQuestion,
    cursorIndex: nextSelectableIndex(rows, 0, 1),
    focusQuestion: 0,
    collapsed: false,
    customInputs: questions.map(() => null),
    customEditingFor: null,
    phase: 'questions',
    reviewIndex: 0,
    lastEscAt: null,
    cancelHint: false,
    attentionHint: null,
    questionsScroll: 0,
    reviewScroll: 0,
  }
}

/** Toggle/add an option. Single-select replaces; multi-select toggles membership. */
export function toggleOption(state: AskUserState, questionIndex: number, optionLabel: string): AskUserState {
  const question = state.questions[questionIndex]
  if (question === undefined) return state
  const answer = state.perQuestion[questionIndex]
  if (answer === undefined) return state
  const current = answer.selected
  const isMulti = question.multiSelect === true
  const next = isMulti
    ? current.includes(optionLabel) ? current.filter(l => l !== optionLabel) : [...current, optionLabel]
    : current.includes(optionLabel) ? [] : [optionLabel]
  const perQuestion = state.perQuestion.slice()
  perQuestion[questionIndex] = {
    selected: next,
    ...(answer.custom !== undefined ? { custom: answer.custom } : {}),
  }
  return { ...state, perQuestion }
}

/** Set the custom answer for a question (clears selected options). */
export function setCustomAnswer(state: AskUserState, questionIndex: number, text: string): AskUserState {
  const answer = state.perQuestion[questionIndex]
  if (answer === undefined) return state
  const perQuestion = state.perQuestion.slice()
  perQuestion[questionIndex] = { selected: [], custom: text }
  const customInputs = state.customInputs.slice()
  customInputs[questionIndex] = text
  return { ...state, perQuestion, customInputs }
}

/** Mutate the live custom input buffer for a question. */
export function patchCustomInput(state: AskUserState, questionIndex: number, mutator: (current: string) => string): AskUserState {
  const customInputs = state.customInputs.slice()
  customInputs[questionIndex] = mutator(customInputs[questionIndex] ?? '')
  return { ...state, customInputs }
}

/** Enter inline-edit mode for a question (sentinel row got pressed). */
export function enterCustomEdit(state: AskUserState, questionIndex: number): AskUserState {
  const customInputs = state.customInputs.slice()
  if (customInputs[questionIndex] === null) customInputs[questionIndex] = ''
  return { ...state, customEditingFor: questionIndex, customInputs, cancelHint: false }
}

/**
 * Leave inline-edit mode; commit when `commit === true` and the buffer is
 * non-empty. Intentionally NEVER triggers auto-submit on its own: submission
 * decisions live exclusively with the callers (`commitCustomAnswer` after an
 * Enter commit, plain navigation after the ↑↓ arrow-exit path), so exiting
 * the editor — especially via arrow keys mid-multi-question flow — can never
 * settle the overlay as a side effect.
 */
export function exitCustomEdit(state: AskUserState, commit: boolean): AskUserState {
  if (state.customEditingFor === null) return state
  const qi = state.customEditingFor
  const next = commit && (state.customInputs[qi] ?? '').trim() !== ''
    ? setCustomAnswer({ ...state, customEditingFor: null }, qi, (state.customInputs[qi] ?? '').trim())
    : { ...state, customEditingFor: null }
  return { ...next, cancelHint: false }
}

/**
 * Double-Esc state machine: 1st press arms; 2nd within the window fires
 * (caller reads `lastEscAt===null + cancelHint===false`). Presses closer than
 * `repeatGuardMs` are terminal key auto-repeat (held key) and are ignored
 * entirely — the armed state stays at its original timestamp, so holding Esc
 * neither fires the decline nor refreshes the window.
 */
export function advanceDoubleEsc(
  state: AskUserState,
  now: number,
  windowMs: number = DOUBLE_ESC_WINDOW_MS,
  repeatGuardMs: number = ESC_REPEAT_GUARD_MS,
): AskUserState {
  const last = state.lastEscAt
  if (last !== null && now - last < repeatGuardMs) {
    return state
  }
  if (last === null || now - last > windowMs) {
    return { ...state, lastEscAt: now, cancelHint: true, attentionHint: null }
  }
  return { ...state, lastEscAt: null, cancelHint: false, attentionHint: null }
}

/** Was the most recent double-Esc press a "fired" event (the second within the window)? */
export function didDoubleEscFire(prevState: AskUserState, nextState: AskUserState, now: number, windowMs: number = DOUBLE_ESC_WINDOW_MS): boolean {
  if (prevState.lastEscAt === null) return false
  if (nextState.lastEscAt !== null) return false
  if (now - prevState.lastEscAt > windowMs) return false
  return true
}

/** Canonical envelope for a normal submission. The model reads it as a tool result. */
export function buildAnswerEnvelope(state: AskUserState): AskUserQuestionAnswer {
  const answers: AskUserQuestionAnswerItem[] = []
  for (let qi = 0; qi < state.questions.length; qi++) {
    const question = state.questions[qi]
    const answer = state.perQuestion[qi]
    if (question === undefined || answer === undefined) continue
    const item: AskUserQuestionAnswerItem = { id: question.id, selected: [...answer.selected] }
    if (answer.custom !== undefined && answer.custom !== '') item.custom = answer.custom
    answers.push(item)
  }
  return { answers }
}

/** Canonical envelope for the decline path: empty selected + custom decline message on every question. */
export function buildDeclinedEnvelope(questions: readonly AskUserQuestionItem[], message: string = DECLINE_MESSAGE): AskUserQuestionAnswer {
  return {
    answers: questions.map(question => ({ id: question.id, selected: [], custom: message })),
  }
}

/**
 * Build the ordered row list for the questions pane: the FOCUSED question's
 * block only (header + options + sentinel), followed by the panel-wide
 * Confirm pseudo-row when `needsConfirmRow` says so — the pane shows one
 * question at a time; ←/→ swaps `focusQuestion` and rebuilds this list.
 */
export function buildRowList(
  questions: readonly AskUserQuestionItem[],
  perQuestion: readonly PendingAnswer[],
  focusQuestion = 0,
): FlatRow[] {
  const rows: FlatRow[] = []
  const question = questions[focusQuestion]
  if (question !== undefined) {
    rows.push({
      kind: 'question-header',
      questionIndex: focusQuestion,
      label: question.header ?? t('ask.questionFallback', { n: focusQuestion + 1 }),
      description: question.question,
      ...(question.detail !== undefined ? { detail: question.detail } : {}),
      selectable: false,
    })
    const options = question.options ?? []
    options.forEach((opt, oi) => {
      rows.push({
        kind: 'option',
        questionIndex: focusQuestion,
        optionIndex: oi,
        label: opt.label,
        ...(opt.description !== undefined ? { description: opt.description } : {}),
        selectable: true,
      })
    })
    const customAnswer = perQuestion[focusQuestion]?.custom ?? ''
    rows.push({
      kind: 'sentinel',
      questionIndex: focusQuestion,
      label: customAnswer !== '' ? `${CUSTOM_MARK}${customAnswer.trim()}` : t('ask.sentinel'),
      selectable: true,
    })
  }
  if (needsConfirmRow(questions)) {
    rows.push({ kind: 'confirm', questionIndex: -1, label: t('ask.confirmRow'), selectable: true })
  }
  return rows
}

/** Find the next selectable index from `i` going in `direction`, clamped into range. */
export function nextSelectableIndex(rows: readonly FlatRow[], from: number, direction: 1 | -1): number {
  const n = rows.length
  if (n === 0) return 0
  let i = Math.max(0, Math.min(n - 1, from))
  // Two-pass scan: forward in `direction`, then backward.
  for (let pass = 0; pass < 2; pass++) {
    let j = pass === 0 ? i + direction : (direction === 1 ? 0 : n - 1)
    while (j >= 0 && j < n) {
      if (rows[j]?.selectable === true) return j
      j += direction
    }
  }
  return i
}

/** True when every question has at least one selected option or a non-empty custom answer. */
export function allQuestionsAnswered(state: AskUserState): boolean {
  return state.perQuestion.every(answer =>
    answer.selected.length > 0 || (answer.custom !== undefined && answer.custom.trim() !== ''),
  )
}

/**
 * Fold newlines (and the whitespace around them) into single spaces so a
 * label can never break a table row into two rendered lines. Width clipping
 * still happens later via `clipToWidth`.
 */
export function foldText(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/g, ' ')
}

/**
 * The scroll offset that keeps `cursor` inside `[offset, offset + visibleRows)`
 * for a body of `length` rendered lines — same contract as skills.ts's
 * `clampScrollOffset`, kept local so ask-user scrolling is self-contained.
 * Pure; an empty body or non-positive window pins to 0.
 */
export function clampScrollWindow(cursor: number, visibleRows: number, length: number, currentOffset: number): number {
  if (length <= 0 || visibleRows <= 0) return 0
  if (cursor < currentOffset) return cursor
  if (cursor >= currentOffset + visibleRows) return cursor - visibleRows + 1
  return currentOffset
}

/**
 * 1-based per-question number of the selectable row at `index`: options count
 * `1..N` inside their question and the sentinel continues after them (`N+1`).
 * Header rows and the confirm pseudo-row are unnumbered (null). Pure so both
 * the renderer and tests share one numbering vocabulary.
 */
export function rowNumber(rows: readonly FlatRow[], index: number): number | null {
  const row = rows[index]
  if (row === undefined || !row.selectable || row.kind === 'confirm') return null
  let n = 0
  for (let i = 0; i <= index; i++) {
    const r = rows[i]
    if (r !== undefined && r.selectable && r.kind !== 'confirm' && r.questionIndex === row.questionIndex) n++
  }
  return n
}

/**
 * Inverse of `rowNumber` for the digit quick-pick: the index of the `n`-th
 * numbered row belonging to question `qi`, or -1 when out of range. Rows are
 * scanned in display order, so options come before the question's sentinel.
 */
export function rowIndexForNumber(rows: readonly FlatRow[], qi: number, n: number): number {
  if (!Number.isInteger(n) || n < 1) return -1
  let seen = 0
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (row === undefined || !row.selectable || row.kind === 'confirm' || row.questionIndex !== qi) continue
    seen++
    if (seen === n) return i
  }
  return -1
}

/**
 * Whether the overlay needs an explicit `⏎ Confirm answers` row: any
 * multi-question layout, plus a lone multiSelect question — multiSelect can
 * never auto-submit (the user may want more toggles), so it needs a path to
 * the review page.
 */
export function needsConfirmRow(questions: readonly AskUserQuestionItem[]): boolean {
  return questions.length >= 2 || questions.some(question => question.multiSelect === true)
}

/**
 * True when a successful action on THIS state can submit immediately without
 * the review step: exactly one question, single-select (a multiSelect
 * question may want further toggles), and every question answered.
 */
export function canAutoSubmit(state: AskUserState): boolean {
  if (state.questions.length !== 1) return false
  if (state.questions[0]?.multiSelect === true) return false
  return allQuestionsAnswered(state)
}

// --------------------------------------- timeout config + auto-answer --

/**
 * Timeout rules for one open ask-user panel — the unit is ms internally,
 * minutes in settings/env (human units, like retention's maxAgeDays).
 * `0` disables that rule; both zero = the legacy wait-forever panel.
 */
export interface AskUserTimeouts {
  /** No-input window per focused question. Any keypress restarts it. */
  idleMs: number
  /** Hard cap per focused question, measured from when focus entered it —
   *  fires even under continuous input. */
  absoluteMs: number
}

/** Both rules off — the panel waits for the human exactly as before. */
export const ASK_USER_TIMEOUTS_DISABLED: AskUserTimeouts = { idleMs: 0, absoluteMs: 0 }

/** Raw user-layer `dsh-tui.askUser` section (handed over by the
 * theme-settings reader): every field is `unknown` because a hand-edited
 * settings.yaml can carry anything. */
export interface AskUserTimeoutSettings {
  idleMinutes?: unknown
  absoluteMinutes?: unknown
}

/** Minutes → ms; negatives clamp to 0 (a non-positive knob is the
 *  documented per-rule off switch, mirroring retention's maxCount). */
function minutesToMs(minutes: number): number {
  return Math.max(0, minutes) * MINUTE_MS
}

/**
 * Narrow one explicit settings field: a finite number, or undefined
 * (absent, or present-but-invalid). An invalid value emits one notice
 * through the shared bridge naming the field and its raw value — same
 * contract as retention's `explicitSetting` — and the caller falls to the
 * next precedence level. Every finite value is accepted here: the <= 0
 * case is the documented disable switch, not garbage.
 */
function explicitMinutes(section: AskUserTimeoutSettings | undefined, key: keyof AskUserTimeoutSettings): number | undefined {
  const raw = section?.[key]
  if (raw === undefined) return undefined
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    emitNotice(t('ask.settings.invalid', { key, value: JSON.stringify(raw) }))
    return undefined
  }
  return raw
}

/** One env slot: a finite number, or undefined when absent/garbage — env
 *  garbage falls to the default silently (retention's finiteEnv contract). */
function finiteEnvMinutes(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined
  const value = Number(raw)
  return Number.isFinite(value) ? value : undefined
}

/**
 * Resolve the ask-user timeout knobs through the repo's standard precedence
 * chain — explicit settings.yaml values (`dsh-tui.askUser.*`) outrank the
 * `DSH_TUI_ASK_USER_*` environment variables, which outrank the defaults
 * (5 min idle / 10 min absolute). Invalid settings values emit one notice
 * each (notice bridge) and fall to the next level; invalid env values fall
 * back silently. Pure; `process.env` and the settings section are passed
 * explicitly so tests can pin them.
 */
export function resolveAskUserTimeouts(
  settings?: AskUserTimeoutSettings,
  env: Record<string, string | undefined> = process.env,
): AskUserTimeouts {
  const idle = explicitMinutes(settings, 'idleMinutes') ?? finiteEnvMinutes(env[ASK_USER_IDLE_ENV]) ?? ASK_USER_IDLE_MINUTES_DEFAULT
  const absolute = explicitMinutes(settings, 'absoluteMinutes') ?? finiteEnvMinutes(env[ASK_USER_ABSOLUTE_ENV]) ?? ASK_USER_ABSOLUTE_MINUTES_DEFAULT
  return {
    idleMs: minutesToMs(idle),
    absoluteMs: minutesToMs(absolute),
  }
}

/**
 * Earliest deadline at which the panel's timeout should fire, or null when
 * no rule is armed. The idle deadline runs from `lastInputAt` (any
 * keypress); the absolute deadline runs from `focusEnteredAt` (focus entry
 * into the current question) and applies in BOTH phases — a review page
 * entered late inherits its question's remaining budget, so the total wait
 * per question stays bounded. Pure; the panel arms a timer on this.
 */
export function nextTimeoutDeadline(
  timeouts: AskUserTimeouts,
  now: number,
  focusEnteredAt: number,
  lastInputAt: number,
): number | null {
  if (timeouts.idleMs <= 0 && timeouts.absoluteMs <= 0) return null
  let deadline = Number.POSITIVE_INFINITY
  if (timeouts.idleMs > 0) deadline = lastInputAt + timeouts.idleMs
  if (timeouts.absoluteMs > 0) deadline = Math.min(deadline, focusEnteredAt + timeouts.absoluteMs)
  return Number.isFinite(deadline) ? deadline : null
}

/** Whether a per-question pending answer counts as answered. */
function isAnswered(answer: PendingAnswer | undefined): boolean {
  return answer !== undefined
    && (answer.selected.length > 0 || (answer.custom !== undefined && answer.custom.trim() !== ''))
}

/**
 * The timeout auto-answer for ONE unanswered question — what the panel
 * writes into `perQuestion` when a timer fires on it. Priority:
 *
 * 1. a non-empty live sentinel buffer is committed as the custom answer
 *    (the panel's own ↑↓ arrow-exit semantics commit non-empty buffers, so
 *    typed-but-uncommitted text is honored, not discarded);
 * 2. a `plan-review` question NEVER auto-approves — the first option that
 *    is not the intent's `approve` label is picked (decline by omission);
 * 3. otherwise the FIRST option — the dsh tool contract declares the
 *    recommended choice by putting it first ("put it first and append
 *    '(Recommended)' to that label").
 *
 * The companion envelope note is returned alongside so the panel can fold
 * it into the answer at settle time; the note never enters panel state
 * (it would leak into the sentinel row / review rendering).
 */
export function timeoutAnswerFor(
  question: AskUserQuestionItem,
  liveBuffer: string | null | undefined,
): { answer: PendingAnswer; note?: string } {
  const buffer = (liveBuffer ?? '').trim()
  if (buffer !== '') return { answer: { selected: [], custom: buffer }, note: TIMEOUT_CUSTOM_NOTE }
  const intent = question.intent
  if (intent?.kind === 'plan-review') {
    const declineOption = (question.options ?? []).find(option => option.label !== intent.approve)
    if (declineOption !== undefined) return { answer: { selected: [declineOption.label] }, note: TIMEOUT_PLAN_DECLINED_NOTE }
    return { answer: { selected: [] }, note: TIMEOUT_PLAN_DECLINED_NOTE }
  }
  const first = question.options?.[0]
  if (first !== undefined) return { answer: { selected: [first.label] }, note: TIMEOUT_RECOMMENDED_NOTE }
  return { answer: { selected: [] }, note: TIMEOUT_NO_DEFAULT_NOTE }
}

/**
 * `buildAnswerEnvelope` with the timeout notes folded in: `notes` maps a
 * question index to the note appended to that answer item's `custom` field
 * (created when absent, concatenated when the answer already carries custom
 * text — the buffer-commit case). The model reads the envelope as the tool
 * result, so every automatic pick is declared in-band. Omitting `notes`
 * reproduces `buildAnswerEnvelope` exactly.
 */
export function buildAnswerEnvelopeWithNotes(
  state: AskUserState,
  notes?: ReadonlyMap<number, string>,
): AskUserQuestionAnswer {
  const envelope = buildAnswerEnvelope(state)
  if (notes === undefined || notes.size === 0) return envelope
  envelope.answers.forEach((item, i) => {
    const note = notes.get(i)
    if (note === undefined) return
    item.custom = item.custom !== undefined && item.custom !== '' ? `${item.custom} (${note})` : note
  })
  return envelope
}

/**
 * The idle countdown for the panel footer: `m:ss` until the next deadline,
 * floored at 0:00. Pure so tests pin it without a clock.
 */
export function formatCountdown(msRemaining: number): string {
  const totalSeconds = Math.max(0, Math.ceil(msRemaining / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  return `${minutes}:${String(totalSeconds % 60).padStart(2, '0')}`
}

/**
 * Row index to land on after a single-select answer on question `answeredQi`
 * (option toggle or committed custom text): advance the tab focus to the
 * nearest LATER unanswered question (cursor on its answer), or — once every
 * question is answered — park the cursor on the Confirm row of the current
 * tab so submission is one Enter away. Returns the state unchanged when no
 * Confirm row exists (the lone single-select fast path submits instead).
 */
export function advanceAfterAnswer(state: AskUserState, answeredQi: number): AskUserState {
  if (!needsConfirmRow(state.questions)) return state
  const next = nextUnansweredQuestion(state.questions, state.perQuestion, answeredQi)
  if (next >= 0) {
    const rows = buildRowList(state.questions, state.perQuestion, next)
    return {
      ...state,
      focusQuestion: next,
      cursorIndex: focusCursor(rows, state.perQuestion, next),
      // The scroll window is tab-local in effect: a stale offset from the
      // previous tab would scroll the new tab's header out of view. The
      // render clamp re-centers onto the cursor from a clean top.
      questionsScroll: 0,
      cancelHint: false,
      attentionHint: null,
    }
  }
  const rows = buildRowList(state.questions, state.perQuestion, state.focusQuestion)
  const confirmIndex = rows.findIndex(row => row.kind === 'confirm')
  if (confirmIndex < 0) return state
  return { ...state, cursorIndex: confirmIndex, cancelHint: false, attentionHint: null }
}

/** Index of the nearest question AFTER `answeredQi` with no answer yet, or -1. */
export function nextUnansweredQuestion(
  questions: readonly AskUserQuestionItem[],
  perQuestion: readonly PendingAnswer[],
  answeredQi: number,
): number {
  const answered = (qi: number): boolean => {
    const answer = perQuestion[qi]
    return answer !== undefined
      && (answer.selected.length > 0 || (answer.custom !== undefined && answer.custom.trim() !== ''))
  }
  for (let qi = answeredQi + 1; qi < questions.length; qi++) {
    if (!answered(qi)) return qi
  }
  return -1
}

/**
 * Cursor position for a freshly focused question tab: its first selected
 * option when one exists, else the sentinel when a custom answer exists,
 * else the first selectable row — so revisiting an answered tab lands on
 * the answer, not on option 1.
 */
export function focusCursor(
  rows: readonly FlatRow[],
  perQuestion: readonly PendingAnswer[],
  questionIndex: number,
): number {
  const answer = perQuestion[questionIndex]
  const selected = answer?.selected ?? []
  if (selected.length > 0) {
    const bySelection = rows.findIndex(row => row.kind === 'option' && selected.includes(row.label))
    if (bySelection >= 0) return bySelection
  }
  if (answer?.custom !== undefined && answer.custom.trim() !== '') {
    const sentinel = rows.findIndex(row => row.kind === 'sentinel' && row.questionIndex === questionIndex)
    if (sentinel >= 0) return sentinel
  }
  return nextSelectableIndex(rows, 0, 1)
}

/**
 * Move the tab focus by `direction` (clamped at the ends — no wrap-around:
 * predictable ends beat flourish mid-questionnaire) and land the cursor on
 * the tab's answer per `focusCursor`. Clears the transient hints like any
 * navigation. The component must exit an engaged sentinel edit BEFORE
 * switching (committing the buffer), same as the ↑↓ arrow-exit path.
 */
export function switchFocus(state: AskUserState, direction: 1 | -1): AskUserState {
  const next = Math.max(0, Math.min(state.questions.length - 1, state.focusQuestion + direction))
  if (next === state.focusQuestion) {
    return { ...state, cancelHint: false, attentionHint: null }
  }
  const rows = buildRowList(state.questions, state.perQuestion, next)
  return {
    ...state,
    focusQuestion: next,
    cursorIndex: focusCursor(rows, state.perQuestion, next),
    // Fresh window for the fresh tab (a stale offset scrolls the new tab's
    // header out of view); the render clamp re-centers onto the cursor.
    questionsScroll: 0,
    cancelHint: false,
    attentionHint: null,
  }
}

/**
 * Flip the Ctrl+T fold. Folding while a sentinel edit is engaged first
 * commits the buffer (the arrow-exit semantics — the text stays visible on
 * the sentinel's ✎ mark), then collapses; transient hints clear on both
 * directions. The double-Esc clock is deliberately untouched so an armed
 * decline keeps its hint when the panel unfolds.
 */
export function toggleCollapse(state: AskUserState): AskUserState {
  let next = state
  if (!state.collapsed && state.customEditingFor !== null) {
    next = exitCustomEdit(state, true)
  }
  return { ...next, collapsed: !next.collapsed, attentionHint: null }
}

// ------------------------------------------------- render: questions phase --

/** Render width budget for the questions phase (single flex label column). */
const QUESTIONS_COLUMNS = (): readonly TableColumn[] => [
  { key: 'label', title: t('ask.col.selection'), flex: true },
]

/** Inline marker shown before a selected option's number (unselected: `○`). */
const OPTION_SELECTED_MARK = '●'
/** Inline marker shown before an unselected option's number. */
const OPTION_UNSELECTED_MARK = '○'

/**
 * Two-column-wide inline state slot rendered between the cursor marker and
 * the per-question number: options carry their selection mark (`●`/`○`),
 * the confirm pseudo-row carries its readiness mark (`✓` when every question
 * is answered), and sentinel rows keep it blank (their committed custom text
 * already carries the `✎` mark inside the label).
 */
function inlineStateSlot(row: FlatRow, isSelectedOption: boolean, allAnswered: boolean): string {
  if (row.kind === 'option') return `${isSelectedOption ? OPTION_SELECTED_MARK : OPTION_UNSELECTED_MARK} `
  if (row.kind === 'confirm') return allAnswered ? '✓ ' : '  '
  return '  '
}

/**
 * One muted line under the title summarizing every question tab:
 * `[1] · 2✓ · 3` — the focused tab renders bracketed (accent + bold; the
 * brackets distinguish it from the row cursor's ▸ marker), an answered tab
 * carries ✓ (success color), the rest stay plain numbers. Clip-only (no
 * wrap): a too-narrow terminal drops trailing tabs, and the (n/N) in the
 * title keeps the full count readable regardless.
 */
function renderTabStrip(
  fns: ReturnType<typeof panelThemeFns>,
  wrap: number,
  state: AskUserState,
): string {
  const parts: string[] = []
  state.questions.forEach((question, qi) => {
    const answer = state.perQuestion[qi]
    const answered = answer !== undefined
      && (answer.selected.length > 0 || (answer.custom !== undefined && answer.custom.trim() !== ''))
    const label = `${qi + 1}${answered ? '✓' : ''}`
    if (qi === state.focusQuestion) {
      parts.push(fns.accent(BOLD + `[${label}]` + RESET))
    } else if (answered) {
      parts.push(fns.success(label))
    } else {
      parts.push(fns.muted(label))
    }
  })
  return fns.muted(clipToWidth(parts.join(' · '), wrap))
}

/** Render the questions pane (one focused question tab) as a flat table line list behind a scroll window. */
export function renderQuestionsView(
  theme: TuiTheme,
  state: AskUserState,
  width: number,
  maxVisible: number = ASK_USER_MAX_VISIBLE,
  countdown?: string,
): string[] {
  const fns = panelThemeFns(theme)
  const wrap = Math.max(2, width - 2)
  const title = state.questions.length === 1
    ? t('ask.title.single')
    : t('ask.title.multi', { index: state.focusQuestion + 1, total: state.questions.length })
  const lines: string[] = [fns.accent(BOLD + clipToWidth(title, wrap) + RESET)]
  if (state.questions.length >= 2) {
    lines.push(renderTabStrip(fns, wrap, state))
  }
  const rows = buildRowList(state.questions, state.perQuestion, state.focusQuestion)
  if (rows.length === 0) {
    lines.push(fns.muted(clipToWidth(t('ask.empty'), wrap)))
    return finalizeQuestionsView(fns, wrap, lines, state, '', countdown)
  }

  const columns = QUESTIONS_COLUMNS()
  const widths = columnWidths(wrap - MARKER_W, columns)

  // Global position among SELECTABLE rows (headers are never counted), so the
  // questions pane and the review page share one (n/m) vocabulary and neither
  // clashes with the per-question numbering printed on the rows themselves.
  let selectableTotal = 0
  let cursorRank = 0
  rows.forEach((row, i) => {
    if (!row.selectable) return
    selectableTotal += 1
    if (i <= state.cursorIndex) cursorRank = selectableTotal
  })

  lines.push(fns.subtle(clipToWidth(tableRuleLine(widths, '┬'), wrap)))
  lines.push(fns.subtle(clipToWidth(tableHeaderLine(columns, widths), wrap)))
  lines.push(fns.subtle(clipToWidth(tableRuleLine(widths, '┼'), wrap)))

  // Body lines are collected first because the scroll window slices rendered
  // LINES: option descriptions and header details make line count ≠ row count.
  const visible = Math.max(1, maxVisible)
  const body: string[] = []
  let cursorLine = -1
  // Loop-invariant: readiness mark for the confirm row (pure state read).
  const allAnswered = allQuestionsAnswered(state)

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (row === undefined) continue

    if (row.kind === 'question-header') {
      // Header rows: full-width title, skip the table columns. Word-wrapped
      // to the pane width so a long question never overflows the terminal.
      const text = `${foldText(row.label)}  ${foldText(row.description ?? '')}`
      for (const seg of wrapText(text, wrap)) {
        // Wrap plain text FIRST, then apply BOLD — width math on styled
        // strings counts SGR fragments as visible columns.
        body.push(fns.accent(BOLD + clipToWidth(seg, wrap) + RESET))
      }
      // Upstream `detail` is supporting context (mandatory when the question
      // declares an intent) — render it muted below the header, never inside
      // option labels.
      if (row.detail !== undefined && row.detail !== '') {
        for (const seg of wrapText(foldText(row.detail), wrap)) {
          body.push(fns.muted(clipToWidth(seg, wrap)))
        }
      }
      // Visual divider between a question's text and its option list.
      body.push(fns.muted(clipToWidth('─'.repeat(wrap), wrap)))
      continue
    }

    // Blank separator: the confirm pseudo-row is an action zone, not part of
    // any question block — give it its own visual group.
    if (row.kind === 'confirm' && body.length > 0) {
      body.push('')
    }

    const optionLabel = row.kind === 'option'
      ? state.questions[row.questionIndex]?.options?.[row.optionIndex ?? -1]?.label
      : undefined
    const isSelectedOption = optionLabel !== undefined
      && (state.perQuestion[row.questionIndex]?.selected.includes(optionLabel) ?? false)
    const isCustomSentinel = row.kind === 'sentinel'
      && state.perQuestion[row.questionIndex]?.custom !== undefined
      && state.perQuestion[row.questionIndex]?.custom !== ''
    const selected = i === state.cursorIndex && state.customEditingFor === null
    // The actively edited sentinel anchors the scroll window even though the
    // ▸ marker leaves it while editing (selected requires customEditingFor
    // === null). Without this, a digit quick-pick straight onto an
    // out-of-window sentinel opened the editor with cursorLine still -1, the
    // window froze on the previous offset and the edit line was invisible.
    const editingAnchor = !selected && row.kind === 'sentinel'
      && state.customEditingFor === row.questionIndex
    let displayLabel = foldText(row.label)
    const editingSentinel = row.kind === 'sentinel' && state.customEditingFor === row.questionIndex
    if (editingSentinel) displayLabel = foldText(state.customInputs[row.questionIndex] ?? '')
    // Per-question numbering on every numbered row: options 1..N, sentinel N+1;
    // the confirm pseudo-row keeps its fixed ⏎ symbol instead.
    const number = rowNumber(rows, i)
    const numberPrefix = number !== null ? `${number}. ` : ''
    const slot = inlineStateSlot(row, isSelectedOption, allAnswered)
    // Continuation indent aligns wrapped label lines under the first label
    // column (past cursor marker, state slot and number).
    const contentIndent = MARKER_W + slot.length + numberPrefix.length
    const segments = wrapText(displayLabel, Math.max(1, widths[0] - contentIndent + MARKER_W))
    // Append AFTER wrapping: CURSOR_MARKER is a zero-width escape sequence that
    // must not participate in wrap math. pi-tui finds it each frame and parks
    // the hardware cursor there, anchoring the IME candidate window to the edit
    // line instead of wherever the frame's last draw left the cursor. The
    // editing caret sits at the END of the typed text, so the marker rides the
    // LAST wrapped segment, not the first.
    if (editingSentinel) {
      const last = segments.length - 1
      segments[last] = (segments[last] ?? '') + CURSOR_MARKER
    }
    const styleLine = selected || editingAnchor
      ? (line: string): string => fns.accent(BOLD + line + RESET)
      : isSelectedOption || isCustomSentinel ? fns.success : fns.muted
    // First wrapped segment rides in the table row; the rest become indented
    // continuation lines below it.
    const labelCell = padCell(clipToWidth(slot + numberPrefix + (segments[0] ?? ''), widths[0]), widths[0])
    const plain = `${rowMarker(selected)}${labelCell}`
    body.push(styleLine(clipToWidth(plain, wrap)))
    for (const seg of segments.slice(1)) {
      body.push(styleLine(clipToWidth(`${' '.repeat(contentIndent)}${seg}`, wrap)))
    }
    if (selected || editingAnchor) {
      // Anchor the scroll window at the cursor row's LAST rendered line: a
      // wrapped label (or its description lines) renders as several body
      // lines, and anchoring the first one left the continuations below the
      // window when the clamp slid — blind keypresses on invisible rows.
      cursorLine = body.length - 1
    }
    // Option descriptions get their own muted lines under the label
    // (two-line header/detail pattern), word-wrapped like every other text.
    if (row.kind === 'option') {
      const description = state.questions[row.questionIndex]?.options?.[row.optionIndex ?? -1]?.description
      if (description !== undefined && description !== '') {
        for (const seg of wrapText(foldText(description), Math.max(1, wrap - contentIndent))) {
          body.push(fns.muted(clipToWidth(`${' '.repeat(contentIndent)}${seg}`, wrap)))
        }
      }
    }
  }

  // Scroll window (skills-manager scrollToCursor pattern): clamp the persisted
  // offset so the cursor line always sits inside the visible slice. Written
  // back into the panel-owned state so navigation slides smoothly instead of
  // snapping; direct render calls simply start from offset 0.
  const prevOffset = Math.max(0, state.questionsScroll)
  const offset = clampScrollWindow(cursorLine < 0 ? prevOffset : cursorLine, visible, body.length, prevOffset)
  state.questionsScroll = offset
  lines.push(...body.slice(offset, offset + visible))
  const overflow = body.length > visible

  lines.push(fns.subtle(clipToWidth(tableRuleLine(widths, '┴'), wrap)))
  return finalizeQuestionsView(
    fns,
    wrap,
    lines,
    state,
    overflow ? ` (${cursorRank}/${selectableTotal})` : '',
    countdown,
  )
}

function finalizeQuestionsView(
  fns: ReturnType<typeof panelThemeFns>,
  wrap: number,
  lines: string[],
  state: AskUserState,
  scrollInfo = '',
  countdown?: string,
): string[] {
  if (state.attentionHint !== null) {
    lines.push(fns.attention(clipToWidth(state.attentionHint, wrap)))
  }
  if (state.cancelHint) {
    lines.push(fns.attention(clipToWidth(t('ask.escHint'), wrap)))
  }
  lines.push('')
  const multiTab = state.questions.length >= 2
  // Compact on purpose: at the common 80-column terminal the panel's inner
  // wrap is 74 columns, so every hint (fold key included) must fit; the
  // scroll readout rides FIRST so narrow terminals clip the tail hints,
  // never the position.
  const footer = state.customEditingFor !== null
    ? t('ask.footer.editing')
    : `${multiTab ? t('ask.footer.tabs') : ''}${needsConfirmRow(state.questions) ? t('ask.footer.navToggle') : t('ask.footer.navSelect')}`
  // The (n/m) readout goes FIRST so narrow terminals clip the hint, never
  // the scroll info. The auto-answer countdown trails — clipped first on a
  // narrow terminal, and it re-renders every second with the footer clock.
  lines.push(fns.subtle(clipToWidth(scrollInfo + footer + (countdown !== undefined ? ` · ${countdown}` : ''), wrap)))
  return lines
}

// -------------------------------------------------- render: review phase --

/** Render the review page for multi-question overlays (scroll-windowed). */
export function renderReviewView(
  theme: TuiTheme,
  state: AskUserState,
  width: number,
  maxVisible: number = ASK_USER_MAX_VISIBLE,
  countdown?: string,
): string[] {
  const fns = panelThemeFns(theme)
  const wrap = Math.max(2, width - 2)
  const lines: string[] = [fns.accent(BOLD + clipToWidth(t('ask.review.title'), wrap) + RESET)]
  // Question column with a content cap + answer column flexes to the right edge.
  // (columnWidths only assigns the remainder to ONE flex column; two flex
  // columns would both get the whole remainder and clip the second off.)
  const usable = wrap - MARKER_W
  const leftCap = Math.max(20, Math.floor(usable * 0.45))
  const columns: readonly TableColumn[] = [
    { key: 'question', title: t('ask.review.colQuestion'), width: leftCap },
    { key: 'answer', title: t('ask.review.colAnswer'), flex: true },
  ]
  const widths = columnWidths(usable, columns)
  lines.push(fns.subtle(clipToWidth(tableRuleLine(widths, '┬'), wrap)))
  lines.push(fns.subtle(clipToWidth(tableHeaderLine(columns, widths), wrap)))
  lines.push(fns.subtle(clipToWidth(tableRuleLine(widths, '┼'), wrap)))
  // Review rows render one line each, so the window slices rows directly.
  const visible = Math.max(1, maxVisible)
  const body: string[] = []
  state.questions.forEach((question, qi) => {
    const answer = state.perQuestion[qi]
    const left = `${question.header ?? `Q${qi + 1}`}  ${foldText(question.question)}`
    const right = formatAnswerForReview(answer)
    const selected = qi === state.reviewIndex
    const leftCell = padCell(clipToWidth(left, widths[0]), widths[0])
    const rightCell = padCell(clipToWidth(right, widths[1]), widths[1])
    const plain = `${rowMarker(selected)}${leftCell}${TABLE_SEP}${rightCell}`
    const line = clipToWidth(plain, wrap)
    body.push(selected ? fns.accent(BOLD + line + RESET) : fns.muted(line))
  })
  // Submit row (review pane).
  {
    const selected = state.reviewIndex === state.questions.length
    const leftCell = padCell(clipToWidth(t('ask.review.submit'), widths[0]), widths[0])
    const rightCell = padCell(clipToWidth(allQuestionsAnswered(state) ? t('ask.review.ready') : t('ask.review.incomplete'), widths[1]), widths[1])
    const plain = `${rowMarker(selected)}${leftCell}${TABLE_SEP}${rightCell}`
    const line = clipToWidth(plain, wrap)
    body.push(selected ? fns.accent(BOLD + line + RESET) : fns.muted(line))
  }
  const prevOffset = Math.max(0, state.reviewScroll)
  const offset = clampScrollWindow(state.reviewIndex, visible, body.length, prevOffset)
  state.reviewScroll = offset
  lines.push(...body.slice(offset, offset + visible))
  lines.push(fns.subtle(clipToWidth(tableRuleLine(widths, '┴'), wrap)))
  if (state.attentionHint !== null) {
    lines.push(fns.attention(clipToWidth(state.attentionHint, wrap)))
  }
  lines.push('')
  const footer = t('ask.review.footer')
  const scrollInfo = body.length > visible ? ` (${state.reviewIndex + 1}/${body.length})` : ''
  lines.push(fns.subtle(clipToWidth(scrollInfo + footer + (countdown !== undefined ? ` · ${countdown}` : ''), wrap)))
  return lines
}

function formatAnswerForReview(answer: PendingAnswer | undefined): string {
  if (answer === undefined) return ''
  // Fold newlines exactly like the questions pane (foldText): an answer cell
  // renders as ONE table row, and a bare \n inside it would split the row.
  if (answer.custom !== undefined && answer.custom !== '') return foldText(`${CUSTOM_MARK}${answer.custom}`)
  if (answer.selected.length === 0) return t('ask.review.noAnswer')
  return foldText(answer.selected.join(', '))
}

// ------------------------------------------------- render: folded strip --

/**
 * The ONE interior line of the folded (Ctrl+T) panel. The panel is a hard
 * modal that owns the keyboard while it pends, so the strip keeps the
 * state machine discoverable: which phase, how far along, how to unfold —
 * and an armed decline replaces the summary so the 200 ms window is not
 * silently ticking off-screen.
 */
export function renderCollapsedLine(theme: TuiTheme, state: AskUserState, width: number): string {
  const fns = panelThemeFns(theme)
  const wrap = Math.max(2, width - 2)
  if (state.cancelHint) {
    return fns.attention(clipToWidth(t('ask.collapsed.esc'), wrap))
  }
  if (state.phase === 'review') {
    return fns.accent(BOLD + clipToWidth(t('ask.collapsed.review'), wrap) + RESET)
  }
  const answered = state.perQuestion.filter(answer =>
    answer.selected.length > 0 || (answer.custom !== undefined && answer.custom.trim() !== ''),
  ).length
  const label = state.questions.length === 1
    ? t('ask.collapsed.question')
    : t('ask.collapsed.questions', { index: state.focusQuestion + 1, total: state.questions.length, answered })
  return fns.accent(BOLD + clipToWidth(`${label} · ${t('ask.collapsed.expand')}`, wrap) + RESET)
}

// ---------------------------------- paste sanitiser + clipboard helpers --

/**
 * Sanitize a chunk of pasted (or clipboard) text for the sentinel editor.
 *
 * The editor is one line of free text with no line breaks allowed, so a
 * paste from a multi-line source has to be made flat. The rules are
 * deliberately conservative: keep emoji and CJK intact (the loop iterates
 * by codepoint, not UTF-16 code units, so surrogate pairs stay paired),
 * drop C0/C1 control bytes, fold any run of CR/LF/CRLF into a single
 * space, expand tabs to four spaces, and cap the total length.
 *
 * Order matters: filter control bytes first so a CR/LF that survives the
 * newline-folding step can never re-enter the result as a control char,
 * then collapse whitespace runs, then truncate. Trailing truncation is the
 * one place the result is NOT a subsequence of the input; that's the only
 * surprise a caller has to know about.
 */
export function sanitizePastedText(text: string, maxLen: number = PASTE_MAX_LEN): string {
  // Step 1: codepoint-aware filter. `for...of` iterates by Unicode
  // scalar value, so an emoji like "👍" (U+1F44D, surrogate pair in UTF-16)
  // stays a single character. Drop C0 (<0x20) + DEL (0x7F) + C1 (0x80-0x9F)
  // EXCEPT for \t (→ 4 spaces), \r and \n (kept for the newline-fold step
  // below — dropping them in step 1 would erase the signal we use to
  // find run boundaries), and ESC (0x1B) which is dropped (a pasted ANSI
  // SGR run becomes harmless "literal" text: the brackets survive, the
  // color does not).
  let filtered = ''
  for (const ch of text) {
    const cp = ch.codePointAt(0)
    if (cp === undefined) continue
    if (cp < 0x20) {
      if (cp === 0x09) filtered += '    ' // \t
      else if (cp === 0x0a || cp === 0x0d) filtered += ch // \n / \r → fold next
      // other C0: drop
      continue
    }
    if (cp === 0x7f) continue
    if (cp >= 0x80 && cp <= 0x9f) continue
    filtered += ch
  }
  // Step 2: collapse every run of \r\n / \r / \n into a single space. The
  // pre-filter kept CR/LF intact on purpose, so the regex finds the run
  // boundary; without it a pasted document's line breaks would simply
  // vanish and the user would see two adjacent words glued together.
  const collapsed = filtered.replace(/(\r\n|[\r\n])+/g, ' ')
  // Step 3: cap by codepoint count, not UTF-16 length — the buffer is
  // shaped by the panel render which counts visible grapheme clusters, so
  // the truncation point must match that budget.
  if (maxLen <= 0) return ''
  if ([...collapsed].length <= maxLen) return collapsed
  return [...collapsed].slice(0, maxLen).join('')
}

/** Pure test helper: does `data` look like a bare SGR-mouse right-click press? */
export function isRightClickPress(data: string): boolean {
  return RIGHT_CLICK_PRESS_RE.test(data)
}

/**
 * Append already-sanitized text into the sentinel buffer for the question
 * the panel is currently editing. No-op when there is no live edit (a
 * stray right-click outside the editor), and the state mutation goes
 * through `customInputs` (a copy, never in-place) so React-style render
 * equality is preserved.
 */
function appendSanitizedCustomText(s: AskUserState, qi: number, text: string): void {
  if (text === '') return
  const next = s.customInputs.slice()
  next[qi] = (next[qi] ?? '') + text
  s.customInputs = next
}

/** True iff any live panel is in inline-edit mode. */
export function isCustomEditing(): boolean {
  for (const panel of livePanels) {
    if (panel.state.customEditingFor !== null) return true
  }
  return false
}

/**
 * Append `text` to the live sentinel buffer (after sanitizing it through
 * the same rules as a bracketed paste). Returns `false` when no panel is
 * in edit mode, or when the panel that was editing closed between the
 * caller observing `isCustomEditing` and the actual append (the right-
 * click path is async — clipboard read → then append — and a panel can
 * settle in between).
 *
 * `tui` is the TUI whose right-click fired (or, in tests, the TUI the
 * caller is driving). When provided, only panels from THAT tui are
 * targeted — production TUI installs are singletons so the filter is a
 * no-op in normal use, but it isolates the right-click from a stray
 * live panel left in the global registry by a prior test run. Omit the
 * argument only in the legacy "find any editing panel" mode (kept for
 * the unit tests that pre-date the filter).
 */
export function appendCustomText(text: string, tui?: TUI): boolean {
  for (const panel of livePanels) {
    if (panel.state.customEditingFor === null) continue
    if (tui !== undefined && panel.tui !== tui) continue
    appendSanitizedCustomText(panel.state, panel.state.customEditingFor, sanitizePastedText(text))
    panel.tui.requestRender()
    return true
  }
  return false
}

/**
 * Detect-and-fire the right-click → paste hook. Returns `true` when the
 * chunk was a right-click press AND the helper fired (or queued) the
 * clipboard read; the upstream input handler is short-circuited in that
 * case so the same press never reaches pi-tui (which would otherwise eat
 * it as a selection start). Returns `false` for everything else (release
 * / wheel / motion / non-mouse data) so the caller forwards normally.
 *
 * Optional `tui` narrows the paste target to a specific TUI (the
 * right-click originated from this TUI's terminal). Optional
 * `clipboardImpl` overrides the default impl for tests.
 */
export function consumeRightClickPaste(data: string, tui?: TUI, clipboardImpl?: ClipboardImpl): boolean {
  if (!isRightClickPress(data)) return false
  if (!isCustomEditing()) return true // drop the press, but the release
                                      // (next chunk, lowercase `m`) is
                                      // still ours to swallow naturally
  // Fire-and-forget: the right-click must not block the keystroke that
  // arrives next, and a clipboard read failure is a silent no-op (the
  // editor buffer is unchanged, the user is no worse off than before).
  const runner = (impl: ClipboardImpl | undefined) => {
    readClipboard(impl).then(text => {
      if (text === null || text === '') return
      appendCustomText(text, tui)
    }).catch(() => { /* swallowed: clipboard failures never throw */ })
  }
  runner(clipboardImpl)
  return true
}

// ------------------------------------------------------------ panel --

/** Options for assembling the panel + provider function. */
export interface AskUserPanelDeps {
  tui: TUI
  /** Live theme getter — re-read on every render so a mid-panel hot-swap applies (borders included). */
  theme: () => TuiTheme
  /**
   * The session this UI currently drives (ask-surface claim routing); the
   * panel only claims questions asked by its own session. Absent = claim
   * everything (single-UI fallback shape).
   */
  getSessionId?: () => string | undefined
  /** Re-focus the current editor on panel close. */
  restoreFocus: () => void
  /**
   * Mount the panel component into the dock slot above the chat input (the
   * Todos-panel slot); returns the unmount function. The panel is NOT an
   * overlay — it renders pinned above the editor like the live widgets.
   */
  mount: (component: Component) => () => void
  /**
   * Declare the docked modal's keyboard ownership. While active, the app
   * keymap treats the panel exactly like an open overlay (app keys and the
   * Esc/Ctrl+C chains yield to the focused panel) and `refocusEditor` must
   * not steal focus from it.
   */
  setModalActive: (active: boolean) => void
  /** Injectable clock for tests; defaults to Date.now. */
  now?: () => number
  /**
   * Resolve the timeout rules for ONE ask (settings > env > defaults, read
   * fresh per ask so a committed settings change applies to the next
   * question without a reload). Absent = disabled — the panel waits for the
   * human exactly as before (direct callers, tests, embedders).
   */
  resolveTimeouts?: () => Promise<AskUserTimeouts>
  /** Serialize this panel with other capturing dialogs. */
  openPanel?: (questions: AskUserQuestionItem[], signal: AbortSignal | undefined, timeouts: AskUserTimeouts) => Promise<AskUserQuestionAnswer>
}

/** Result promise from `openAskUserPanel`. Declined carries the canonical decline envelope. */
export type AskUserResult = AskUserQuestionAnswer

/**
 * Open the AskUser docked panel for one set of questions.
 *
 * `signal` is the caller's abort signal (the tool execution's). Already-aborted
 * settles declined WITHOUT mounting a panel; a live signal closes the panel
 * and settles declined when it fires. We resolve the declined envelope rather
 * than rejecting with the upstream ASK_ABORTED code on purpose: the upstream
 * service already screens entry-time aborts, and a step aborted after this
 * point discards the tool result anyway — resolving keeps the pending promise
 * from ever hanging either way.
 *
 * `timeouts` arms the auto-answer rules (see {@link AskUserTimeouts}): the
 * FOCUSED question's idle window and hard cap. A firing timer auto-answers
 * the focused question (recommended option, plan-safe —
 * {@link timeoutAnswerFor}), hops to the next unanswered question with fresh
 * budgets, and — once nothing is left unanswered — settles the envelope
 * directly (the review page exists for a human double-check an absent human
 * cannot do). Defaults to disabled: callers opt in through the provider's
 * `resolveTimeouts`.
 */
export function openAskUserPanel(
  deps: AskUserPanelDeps,
  questions: readonly AskUserQuestionItem[],
  signal?: AbortSignal,
  timeouts: AskUserTimeouts = ASK_USER_TIMEOUTS_DISABLED,
): Promise<AskUserResult> {
  if (signal?.aborted) {
    return Promise.resolve(buildDeclinedEnvelope(questions))
  }
  return new Promise<AskUserResult>((resolve) => {
    const clock = deps.now ?? Date.now
    const state: AskUserState = initialState(questions)
    let settled = false

    // ---- timeout bookkeeping (per focused question) ----
    // focusEnteredAt is re-stamped whenever the focused question changes
    // (open, tab switch, auto/manual advance, review jump-back); lastInputAt
    // on every keypress. The two deadlines (idle from lastInputAt, absolute
    // from focusEnteredAt) arm ONE timer for the earlier of the two.
    // The clock is NEVER read while the rules are disabled — tests inject a
    // queue clock whose exact consumption order the double-Esc timings
    // depend on, so every read here is gated behind `timeoutEnabled` and
    // both stamps initialize on the first arm().
    const timeoutEnabled = timeouts.idleMs > 0 || timeouts.absoluteMs > 0
    let focusEnteredAt = 0
    let lastInputAt = 0
    let stampedFocus = -1
    let stampedInput = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const timeoutNotes = new Map<number, string>()

    const disarm = (): void => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
    }

    /** (Re)arm the timeout timer; cheap + idempotent, call after every
     *  keypress and every focus/phase mutation. */
    const arm = (): void => {
      if (!timeoutEnabled || settled) return
      if (state.focusQuestion !== stampedFocus) {
        stampedFocus = state.focusQuestion
        focusEnteredAt = clock()
      }
      if (!stampedInput) {
        stampedInput = true
        lastInputAt = clock()
      }
      disarm()
      const deadline = nextTimeoutDeadline(timeouts, clock(), focusEnteredAt, lastInputAt)
      if (deadline === null) return
      timer = setTimeout(() => {
        timer = null
        onTimeoutFire()
      }, Math.max(0, deadline - clock()))
      timer.unref?.()
    }

    /** A deadline fired on the focused question: auto-answer it if still
     *  unanswered, then settle (everything answered) or hop to the next
     *  unanswered question with fresh budgets. */
    const onTimeoutFire = (): void => {
      if (settled) return
      if (state.phase === 'review') {
        // The review page only opens with every question answered, so this
        // submits the answers already given — nothing is picked for the user.
        settle(buildAnswerEnvelopeWithNotes(state, timeoutNotes))
        emitNotice(t('ask.notice.timeoutReview'))
        close()
        return
      }
      const qi = state.focusQuestion
      const question = state.questions[qi]
      if (question !== undefined && !isAnswered(state.perQuestion[qi])) {
        const { answer, note } = timeoutAnswerFor(question, state.customInputs[qi])
        if (note !== undefined) timeoutNotes.set(qi, note)
        if (answer.custom !== undefined) {
          Object.assign(state, setCustomAnswer(state, qi, answer.custom))
        } else {
          const perQuestion = state.perQuestion.slice()
          perQuestion[qi] = answer
          Object.assign(state, { ...state, perQuestion })
        }
      }
      if (allQuestionsAnswered(state)) {
        settle(buildAnswerEnvelopeWithNotes(state, timeoutNotes))
        emitNotice(t('ask.notice.timeoutAuto'))
        close()
        return
      }
      Object.assign(state, advanceAfterAnswer(state, qi))
      lastInputAt = clock()
      arm()
    }

    /**
     * Terminal close: unmount the dock panel, clear the modal flag (BEFORE
     * restoreFocus so refocusEditor's guard sees the modal gone), and hand
     * the keyboard back. An overlay that was open when the panel mounted was
     * dismissed then (see below), so focus lands on the current editor.
     */
    const close = (): void => {
      disarm()
      livePanels.delete(panelEntry)
      unmount()
      deps.setModalActive(false)
      deps.restoreFocus()
    }
    const settle = (envelope: AskUserQuestionAnswer): void => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', onAbort)
      resolve(envelope)
    }
    const onAbort = (): void => {
      settle(buildDeclinedEnvelope(questions))
      close()
    }

    const panel: Component = {
      invalidate() { /* frames are re-rendered on demand */ },
      render(width: number): string[] {
        const theme = deps.theme()
        // Todos-panel box language: full-width bordered panel pinned above
        // the chat input. The inner views clip to the box's inner budget.
        const boxWidth = panelBoxWidth(width)
        const borderFg = ansiFg(theme.palette.borderDefault)
        const innerWidth = Math.max(2, boxWidth - 4)
        // Folded strip (Ctrl+T): borders + ONE interior line — the transcript
        // below stays readable while the question pends.
        if (state.collapsed) {
          return [
            panelTopBorder(boxWidth, borderFg),
            borderedRow(boxWidth, borderFg, renderCollapsedLine(theme, state, innerWidth)),
            panelBottomBorder(boxWidth, borderFg),
          ]
        }
        // Terminal-height-adaptive scroll window: the dock stacks with the
        // editor/footer/transcript, so the budget subtracts the reserved rows
        // (see askUserMaxVisibleForRows); the tab strip of a multi-question
        // panel claims one extra interior line. Fake TUIs without a
        // `terminal` degrade to ASK_USER_MAX_VISIBLE.
        const maxVisible = askUserMaxVisibleForRows(
          (deps.tui as { terminal?: { rows?: number } }).terminal?.rows,
          state.phase === 'questions' && state.questions.length >= 2 ? 1 : 0,
        )
        // Auto-answer countdown for the focused question's next deadline —
        // recomputed per render; the footer clock's 1s requestRender keeps it
        // fresh without a timer of its own.
        const countdown = timeoutEnabled && !settled
          ? (() => {
              const deadline = nextTimeoutDeadline(timeouts, clock(), focusEnteredAt, lastInputAt)
              return deadline === null ? undefined : t('ask.autoIn', { time: formatCountdown(deadline - clock()) })
            })()
          : undefined
        const inner = state.phase === 'review'
          ? renderReviewView(theme, state, innerWidth, maxVisible, countdown)
          : renderQuestionsView(theme, state, innerWidth, maxVisible, countdown)
        return [
          panelTopBorder(boxWidth, borderFg),
          ...inner.map(line => borderedRow(boxWidth, borderFg, line)),
          panelBottomBorder(boxWidth, borderFg),
        ]
      },
      handleInput(data: string) {
        if (settled) return
        // Every keypress is presence: restart the focused question's idle
        // window, then re-arm below at each focus-changing branch (arm is
        // idempotent and re-stamps focusEnteredAt when the focus moved).
        if (timeoutEnabled) {
          lastInputAt = clock()
          arm()
        }
        const kb = getKeybindings()
        // The fold toggle outranks everything — including the sentinel edit:
        // folding commits the buffer first (the ↑↓ arrow-exit semantics), so
        // a control key never types into the free-text buffer.
        if (matchesKey(data, ASK_COLLAPSE_KEY)) {
          Object.assign(state, toggleCollapse(state))
          return
        }
        // While folded the panel is a passive strip: only the Esc chain stays
        // live, so the user can still decline while reading the transcript.
        if (state.collapsed) {
          if (kb.matches(data, 'tui.select.cancel')) {
            runCancelChain()
          }
          return
        }
        if (state.customEditingFor !== null) {
          handleCustomInput(state, data)
          return
        }
        // Question tabs (questions phase, multi-question only): ←/→ and
        // Tab/Shift-Tab hop between the per-question tabs.
        if (state.phase === 'questions' && state.questions.length >= 2) {
          if (matchesKey(data, 'right') || matchesKey(data, 'tab')) {
            Object.assign(state, switchFocus(state, 1))
            arm()
            return
          }
          if (matchesKey(data, 'left') || matchesKey(data, 'shift+tab')) {
            Object.assign(state, switchFocus(state, -1))
            arm()
            return
          }
        }
        if (kb.matches(data, 'tui.select.up')) { moveCursor(state, -1); return }
        if (kb.matches(data, 'tui.select.down')) { moveCursor(state, 1); return }
        if (kb.matches(data, 'tui.select.confirm')) { handleConfirm(state); return }
        // Digit quick-pick: jump the cursor to the numbered row and activate
        // it (same path as Enter — toggles an option / opens the sentinel
        // edit). Only outside inline editing; digits feed the buffer there.
        if (data.length === 1 && data >= '1' && data <= '9') {
          handleDigitSelect(state, Number(data))
          return
        }
        if (kb.matches(data, 'tui.select.cancel')) {
          runCancelChain()
          return
        }
      },
    }

    // Mount the docked panel and take the keyboard. A capturing overlay that
    // is up when the question arrives (queue panel, route dialog) would keep
    // floating OVER the dock with a dead keyboard — the ask panel is a hard
    // modal that outranks it, so dismiss it first (hideOverlay restores its
    // own focus chain; setFocus below takes over regardless).
    const unmount = deps.mount(panel)
    deps.tui.hideOverlay()
    deps.tui.setFocus(panel)
    deps.setModalActive(true)
    signal?.addEventListener('abort', onAbort, { once: true })
    // Arm the timeout rules (no-op when disabled): the focused question's
    // idle window + hard cap start at mount.
    arm()
    // Register the live panel so the right-click → paste hook (installed
    // at the TUI level in tui.ts) can find an editing panel to feed. The
    // entry is removed in `close()` above.
    const panelEntry: LiveAskUserPanel = { state, tui: deps.tui }
    livePanels.add(panelEntry)

    // Local mutator helpers — these write into the closed-over state via
    // Object.assign so the keyboard handler can use the immutable reducers.
    function runCancelChain(): void {
      const now = clock()
      const prevState: AskUserState = { ...state }
      const after = advanceDoubleEsc(state, now)
      Object.assign(state, after)
      if (didDoubleEscFire(prevState, state, now)) {
        settle(buildDeclinedEnvelope(questions))
        close()
      }
    }

    function moveCursor(s: AskUserState, direction: 1 | -1): void {
      if (s.phase === 'review') {
        const max = s.questions.length // last row is the submit pseudo-row
        s.reviewIndex = Math.max(0, Math.min(max, s.reviewIndex + direction))
        Object.assign(s, { cancelHint: false, attentionHint: null })
        return
      }
      const rows = buildRowList(s.questions, s.perQuestion, s.focusQuestion)
      // nextSelectableIndex scans from `from + direction`, so it must receive
      // the raw cursor — passing cursor+direction double-stepped every press
      // (masked for years by the initial cursor parking on the header row).
      const next = nextSelectableIndex(rows, s.cursorIndex, direction)
      Object.assign(s, { cursorIndex: next, cancelHint: false, attentionHint: null })
    }

    /**
     * Digit quick-pick: move the cursor onto the `digit`-th numbered row of
     * the question the cursor currently sits in, then run the normal confirm
     * path (toggle / open sentinel edit). Out-of-range digits and presses on
     * the confirm row are ignored — there is no question to target.
     */
    function handleDigitSelect(s: AskUserState, digit: number): void {
      // Digits only mean quick-pick while the questions pane is up; in the
      // review phase they must be a no-op instead of relying on incidental
      // cursor invariants.
      if (s.phase !== 'questions') return
      const rows = buildRowList(s.questions, s.perQuestion, s.focusQuestion)
      const anchor = rows[s.cursorIndex]
      if (anchor === undefined || anchor.kind === 'confirm' || anchor.questionIndex < 0) return
      const target = rowIndexForNumber(rows, anchor.questionIndex, digit)
      if (target < 0) return
      s.cursorIndex = target
      handleConfirm(s)
    }

    function handleConfirm(s: AskUserState): void {
      if (s.phase === 'review') {
        if (s.reviewIndex < s.questions.length) {
          // Jump back into the questions pane ON the reviewed question's tab.
          const rows = buildRowList(s.questions, s.perQuestion, s.reviewIndex)
          const first = rows.findIndex(r => r.kind !== 'question-header' && r.questionIndex === s.reviewIndex)
          Object.assign(s, {
            phase: 'questions',
            focusQuestion: s.reviewIndex,
            cursorIndex: first >= 0 ? first : s.cursorIndex,
            questionsScroll: 0,
            cancelHint: false,
            attentionHint: null,
          })
          arm()
          return
        }
        if (!allQuestionsAnswered(s)) {
          Object.assign(s, { cancelHint: false, attentionHint: t('ask.incomplete') })
          return
        }
        settle(buildAnswerEnvelopeWithNotes(s, timeoutNotes))
        close()
        return
      }
      // questions phase
      const rows = buildRowList(s.questions, s.perQuestion, s.focusQuestion)
      const row = rows[s.cursorIndex]
      if (row === undefined) return
      if (row.kind === 'option' && row.optionIndex !== undefined) {
        const option = s.questions[row.questionIndex]?.options?.[row.optionIndex]
        if (option === undefined) return
        const next = toggleOption(s, row.questionIndex, option.label)
        Object.assign(s, next)
        // Single-question single-select fast path: a successful selection
        // submits immediately. multiSelect never auto-submits — the user may
        // want more toggles, so it routes through the Confirm row instead.
        if (canAutoSubmit(next)) {
          settle(buildAnswerEnvelopeWithNotes(s, timeoutNotes))
          close()
        } else {
          // Answering a single-select tab hops the focus to the next
          // unanswered tab (or onto the Confirm row when everything is
          // answered). multiSelect stays put for further toggles, and a
          // deselect (toggle off) leaves the question unanswered, so it
          // stays put too.
          const answer = next.perQuestion[row.questionIndex]
          const answered = answer !== undefined
            && (answer.selected.length > 0 || (answer.custom ?? '').trim() !== '')
          if (answered && s.questions[row.questionIndex]?.multiSelect !== true) {
            Object.assign(s, advanceAfterAnswer(s, row.questionIndex))
            arm()
          }
        }
        return
      }
      if (row.kind === 'sentinel') {
        const seed = s.perQuestion[row.questionIndex]?.custom ?? ''
        const seeded = patchCustomInput(enterCustomEdit(s, row.questionIndex), row.questionIndex, () => seed)
        Object.assign(s, seeded)
        return
      }
      if (row.kind === 'confirm') {
        if (allQuestionsAnswered(s)) {
          Object.assign(s, { phase: 'review', reviewIndex: 0, cancelHint: false, attentionHint: null })
        } else {
          Object.assign(s, { cancelHint: false, attentionHint: t('ask.incomplete') })
        }
      }
    }

    function handleCustomInput(s: AskUserState, data: string): void {
      const qi = s.customEditingFor
      if (qi === null) return
      const kb = getKeybindings()
      // Bracketed paste FIRST: pi-tui hands the whole \x1b[200~…\x1b[201~
      // chunk to us as a single string, and any byte in the middle could
      // spell a key the lower branches match. Pasted content outranks
      // confirm/cancel/etc.
      if (data.startsWith(PASTE_START) && data.endsWith(PASTE_END) && data.length >= PASTE_START.length + PASTE_END.length) {
        appendSanitizedCustomText(s, qi, sanitizePastedText(data.slice(PASTE_START.length, data.length - PASTE_END.length)))
        return
      }
      if (kb.matches(data, 'tui.select.confirm')) {
        Object.assign(s, exitCustomEdit(s, true))
        commitCustomAnswer(s, qi)
        return
      }
      if (kb.matches(data, 'tui.select.cancel')) {
        Object.assign(s, exitCustomEdit(s, false))
        return
      }
      // ↑↓ never get swallowed by the edit: leave the editor first (committing
      // a non-empty buffer — the "Enter keep" semantics), then navigate.
      if (kb.matches(data, 'tui.select.up') || kb.matches(data, 'tui.select.down')) {
        Object.assign(s, exitCustomEdit(s, true))
        moveCursor(s, kb.matches(data, 'tui.select.up') ? -1 : 1)
        return
      }
      // Copy: Ctrl+Shift+C sends the current buffer to the system
      // clipboard. The `matchesKey` matcher only fires on the kitty
      // CSI-u / modifyOtherKeys encoding of the combo — a bare \x03 falls
      // through to the existing Ctrl+C = cancel branch unchanged. Empty
      // buffers are a silent no-op (also skips the "Copied" hint so the
      // footer never lies about a copy that did nothing).
      if (matchesKey(data, 'ctrl+shift+c')) {
        const buffer = s.customInputs[qi] ?? ''
        if (buffer !== '') {
          // Fire-and-forget: the copy must not block the next keystroke,
          // and a clipboard failure is a silent no-op (the buffer is
          // unchanged either way). `attentionHint` reuses the existing
          // hint slot so the "Copied" line rides the same render path
          // every other transient hint already uses.
          writeClipboard(buffer).catch(() => { /* swallowed: copy failures never throw */ })
          s.attentionHint = t('ask.copied')
        }
        return
      }
      if (data === '\x7f' || matchesKey(data, 'backspace')) {
        const next = s.customInputs.slice()
        next[qi] = (next[qi] ?? '').slice(0, -1)
        s.customInputs = next
        return
      }
      if (data.length === 1 && data.charCodeAt(0) >= 0x20 && data.charCodeAt(0) !== 0x7f) {
        const next = s.customInputs.slice()
        next[qi] = (next[qi] ?? '') + data
        s.customInputs = next
      }
    }

    /**
     * After a committed sentinel edit: a lone single-select question whose
     * answer is now complete submits right away (this is the free-text
     * counterpart of the option fast path — without it, typing an answer into
     * a question with no options could never reach `settle`). Otherwise, in a
     * multi-question layout the tab focus hops to the next unanswered
     * question (or onto the Confirm row) to cut confirmation cost.
     */
    function commitCustomAnswer(s: AskUserState, qi: number): void {
      if (s.customEditingFor !== null) return // edit not committed (empty buffer)
      if (s.perQuestion[qi]?.custom === undefined) return
      if (canAutoSubmit(s)) {
        settle(buildAnswerEnvelopeWithNotes(s, timeoutNotes))
        close()
        return
      }
      if (s.questions.length >= 2) {
        Object.assign(s, advanceAfterAnswer(s, qi))
        arm()
      }
    }
  })
}

// ----------------------------------------------------- the provider --

/** The ask request fields the TUI side consumes (agent identifies the asker). */
interface AskRequestShape {
  questions: AskUserQuestionItem[]
  agent?: { session?: { id?: unknown } }
  signal?: AbortSignal
}

/** Minimal structural view of dsh-ask-router's surface registry. */
interface AskSurfacesSeam {
  register(surface: {
    name: string
    claim(request: AskRequestShape): boolean
    ask(request: AskRequestShape): Promise<AskUserQuestionAnswer>
    settled?(request: AskRequestShape, by: string): void
  }): () => void
}

/**
 * Wires the TUI into `ctx.userQuestions`. Call from inside `ctx.effect`.
 * Two registration shapes, chosen by what the host exposes:
 *
 * - dsh-ask-router present → register as ONE surface among several (claim by
 *   session, first answer wins across surfaces), leaving the ask dispatch to
 *   the router entirely;
 * - otherwise → register a claim-scoped 'user-questions/request' cordis
 *   waterfall answerer: answer by returning, delegate via next().
 *
 * Failure semantics are deliberate (review round BM):
 * - no event surface (`ctx.on`) → one notice + no-op disposer. The tool stays
 *   mounted by the bundle patch; without an answerer its calls fail with the
 *   upstream NO_PROVIDER error, which is better than crashing the whole TUI
 *   plugin.
 * - anything else → rethrown so the effect fails loudly instead of leaving a
 *   mounted tool with no UI and no trace.
 */
export function registerAskUserProvider(
  ctx: Context,
  deps: AskUserPanelDeps,
): () => void {
  const openPanel = deps.openPanel ?? ((questions, signal, timeouts) => openAskUserPanel(deps, questions, signal, timeouts))
  // dsh-ask-router present: register as ONE surface among several (claim by
  // session, first answer wins across surfaces) instead of taking an ask
  // slot. Absent router keeps the standalone waterfall path below.
  const router = (typeof ctx.get === 'function'
    ? ctx.get('askSurfaces') as AskSurfacesSeam | undefined
    : undefined)
  if (router !== undefined && typeof router.register === 'function') {
    const controllers = new WeakMap<object, AbortController>()
    return router.register({
      name: 'dsh-tui',
      claim: request => {
        const mine = deps.getSessionId?.()
        if (mine === undefined) return true
        const asking = request.agent?.session?.id
        return asking === undefined ? true : String(asking) === mine
      },
      ask: request => {
        const controller = new AbortController()
        controllers.set(request, controller)
        request.signal?.addEventListener('abort', () => controller.abort(), { once: true })
        const open = (timeouts: AskUserTimeouts): Promise<AskUserQuestionAnswer> =>
          openPanel(request.questions, controller.signal, timeouts)
        if (deps.resolveTimeouts === undefined) return open(ASK_USER_TIMEOUTS_DISABLED)
        // Resolved fresh per ask so a committed settings change applies to
        // the NEXT question without a reload; a resolution failure degrades
        // to the disabled panel rather than failing the ask.
        return deps.resolveTimeouts().then(open, () => open(ASK_USER_TIMEOUTS_DISABLED))
      },
      settled: request => {
        // Another surface answered first — close the panel through the
        // existing abort path (identical to the owning turn aborting).
        controllers.get(request)?.abort()
      },
    })
  }
  // Standalone path: answerers compose on the Agent-scoped
  // 'user-questions/request' cordis waterfall (answer by returning, delegate
  // with next()) — the host's single dispatch since the provider slot was
  // removed. Claims mirror the surface path above, so a co-present native
  // answerer still serves asks for other sessions. The event is part of the
  // host's declared cordis Events (dsh-user-questions types), but this plugin
  // treats dsh-user-questions as an optional peer, so the ctx.on call keeps a
  // structural cast over the event name.
  if (typeof ctx.on !== 'function') {
    // Through the shared notice bridge (src/notice-bridge.ts), never raw
    // stderr: the TUI owns the terminal, and this registers during
    // startup — possibly before the first frame.
    emitNotice('ctx.on is unavailable — the ask_user_question answerer could not register; its calls will fail with NO_PROVIDER')
    return () => { /* no-op */ }
  }
  const registerWaterfall = (ctx as {
    on(
      event: 'user-questions/request',
      listener: (
        request: AskRequestShape,
        next: () => Promise<AskUserQuestionAnswer>,
      ) => Promise<AskUserQuestionAnswer>,
    ): () => boolean
  }).on
  return registerWaterfall('user-questions/request', (request, next) => {
    const mine = deps.getSessionId?.()
    if (mine !== undefined) {
      const asking = request.agent?.session?.id
      if (asking !== undefined && String(asking) !== mine) return next()
    }
    const open = (timeouts: AskUserTimeouts): Promise<AskUserQuestionAnswer> =>
      openPanel(request.questions, request.signal, timeouts)
    if (deps.resolveTimeouts === undefined) return open(ASK_USER_TIMEOUTS_DISABLED)
    return deps.resolveTimeouts().then(open, () => open(ASK_USER_TIMEOUTS_DISABLED))
  })
}

// `AskUserQuestionOption` is imported for type completeness (re-exported for tests).
export type { AskUserQuestionOption }
