/**
 * Live widgets — every fixed live surface around the chat window:
 *
 *  - `todosDoc` (the widgets slot ABOVE the chat input) hosts THREE pinned
 *    panels: the bordered Todos table, the ThinkPanel and the ToolPanel
 *    (src/activity.ts). Think/tool activity NEVER creates transcript blocks
 *    — one panel of each kind exists for the whole run, every event
 *    refreshes it in place, and a panel with no content renders zero rows.
 *  - `activityDoc` (the lastRequest container BELOW the editor): the
 *    ` ● <last request>` line (persisting across agent churn) followed by one
 *    compact line PER RUNNING agent — `├─ ⠋ <name> · ↻N≤M · 21k/1m ·
 *    round N/M · 13.6s · <content tail>`. The tail is the child's latest
 *    CONTENT line (assistant text/reasoning, live-refreshed — never a tool
 *    name) and takes whatever the row has left, truncated at the right edge:
 *    one row, no wrap. `round N/M` shows the child's assistant-message count
 *    against the policy cap (M only when `maxRounds > 0`).
 *
 * Event flow: index.ts routes every parent-session event through
 * `applyEvent` (think/tool phase machine) and todo/write snapshots through
 * `renderTodos`; the bridge's onLive fold feeds `renderAgents`. Phase rules
 * for the panels: a reasoning delta shows the think panel; a tool call
 * refreshes the tool panel (pending); a matching result settles it (status
 * icon, frozen time, result tail); a text delta / assembled message / user
 * message / turn end hides the finished phases. `clear()` (/new, resume)
 * hides both panels.
 *
 * Live refresh: `tickLive` (the AGENT_TICK_MS timer in index.ts) advances
 * the spinner and repaints while any agent runs OR either panel is visible
 * (the elapsed columns re-read the clock each frame); no-op otherwise.
 * `setTheme` recolors in place on a theme hot-switch (the panels re-render
 * each frame through their theme getters — no replay buffer, they are live
 * state, not transcript history).
 */

import { Container, Text, type Component } from '@earendil-works/pi-tui'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import {
  DEFAULT_PANEL_HEIGHT,
  ThinkPanel,
  ToolPanel,
  borderedRow,
  clipPanelLine,
  panelBottomBorder,
  panelBoxWidth,
  panelTopBorder,
} from './activity.ts'
import type { PanelHeight } from './activity.ts'
import type { AgentView } from './dsh-events.ts'
import { columnWidths, padCell, TABLE_SEP, type TableColumn } from './panels.ts'
import { SPAWN_TOOLS } from './subagent-policy.ts'
import { ansiFg, RESET, type TuiTheme } from './theme/index.ts'
import { clipToWidth, visibleWidth } from './text.ts'
import { t } from './i18n/index.ts'

/** Refresh interval of the live surfaces (spinner + elapsed columns). */
export const AGENT_TICK_MS = 100
/** Braille spinner cycle; the frame index advances once per tick. */
export const AGENT_SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const

/**
 * Compact human-readable size: 1_500_000 -> `1.5m`, 20_965 -> `20k`, 999 -> `999`.
 * Millions keep one decimal (a trailing `.0` dropped), thousands floor to `k`.
 */
export function fmtCompact(n: number): string {
  if (n >= 1_000_000) {
    const m = n / 1_000_000
    return `${Number.isInteger(m) ? String(m) : m.toFixed(1).replace(/\.0$/, '')}m`
  }
  if (n >= 1_000) return `${Math.floor(n / 1_000)}k`
  return String(n)
}

/** The todos table columns: right-aligned row number, status icon, flex content. */
const TODO_COLUMNS = (): readonly TableColumn[] => [
  { key: 'idx', title: '#', width: 3, align: 'right' },
  { key: 'status', title: '✓', width: 2 },
  { key: 'content', title: t('misc.todos.task'), flex: true },
]

/** Status icon of one todo: pending / in-progress / completed. */
function todoIcon(status: string): string {
  if (status === 'completed') return '☑'
  if (status === 'in_progress') return '◐'
  return '☐'
}

/** Max todo rows the panel shows; longer lists window onto the active items. */
export const TODO_MAX_ROWS = 5

/** Window priority: running items first, then the queue, completed last. */
function statusRank(status: string): number {
  if (status === 'in_progress') return 0
  if (status === 'completed') return 2
  return 1
}

/** `[1,2,3,7,9]` -> `1-3,7,9` - the `showing` hint's range compression. */
function compactRanges(numbers: readonly number[]): string {
  if (numbers.length === 0) return ''
  const runs: string[] = []
  let start = numbers[0]
  let prev = start
  for (const n of numbers.slice(1)) {
    if (n === prev + 1) { prev = n; continue }
    runs.push(start === prev ? `${start}` : `${start}-${prev}`)
    start = prev = n
  }
  runs.push(start === prev ? `${start}` : `${start}-${prev}`)
  return runs.join(',')
}

/**
 * The live Todos panel - a self-drawing table on the panel framework
 * (padCell/columnWidths from panels.ts), rendered at the CURRENT width on
 * every frame. pi-tui's Container calls `render(width)` per frame with no
 * caching, so a terminal resize re-lays the table out (clip + column widths)
 * automatically - no stale baked rows, no word-wrap. Renders zero rows while
 * the list is empty or every todo is completed (clear-when-done).
 *
 * The table windows to TODO_MAX_ROWS rows: the visible slice is chosen by
 * status priority (in_progress → pending → completed, done newest-first)
 * and re-derived from the snapshot on EVERY render, so a fresh `todo/write`
 * slides the window onto the newly active items with no timers or
 * keybindings - the status churn IS the paging. Rows keep their GLOBAL
 * plan numbers and a `· showing 4-8` header hint accounts for hidden rows.
 */
export class TodosPanel implements Component {
  private todos: readonly { content: string; status: string }[] = []
  private suppressed = false
  private readonly getTheme: () => TuiTheme

  constructor(getTheme: () => TuiTheme) {
    this.getTheme = getTheme
  }

  invalidate(): void { /* stateless between renders - the theme comes via getTheme */ }

  /** Replace the todos snapshot (`todo/write` events, replay, /new). */
  setTodos(todos: readonly { content: string; status: string }[]): void {
    this.todos = todos
  }

  /** Suppress rendering while Orchestrator phase cards & dock own the todo view. */
  setSuppressed(suppressed: boolean): void {
    this.suppressed = suppressed
  }

  render(width: number): string[] {
    if (this.suppressed || this.todos.length === 0 || this.todos.every(todo => todo.status === 'completed')) return []
    const theme = this.getTheme()
    const p = theme.palette
    const boxWidth = panelBoxWidth(width)
    const borderFg = ansiFg(p.borderDefault)
    const innerWidth = boxWidth - 4
    const colWidths = columnWidths(innerWidth, TODO_COLUMNS())
    const subtle = (text: string) => ansiFg(p.fgSubtle) + text + RESET

    // The visible window: at most TODO_MAX_ROWS entries, ranked in_progress →
    // pending → completed (stable within the active groups, done NEWEST
    // first) and displayed back in plan order with their GLOBAL numbers. Done
    // rows rank last, so a list longer than the window shows the active front
    // and the pending queue; in the tail (fewer live rows than slots) the
    // freshest ☑ rows fill in beside the frontier, keeping the window a
    // pinned 5-row viewport that slides forward as the run advances.
    const window = this.todos
      .map((todo, index) => ({ todo, index }))
      .sort((a, b) => statusRank(a.todo.status) - statusRank(b.todo.status)
        || (a.todo.status === 'completed' ? b.index - a.index : a.index - b.index))
      .slice(0, TODO_MAX_ROWS)
      .sort((a, b) => a.index - b.index)

    // Header row of the panel: `● Todos (done/total)` in the accent/subtle
    // pair, plus a `· showing 4-8` range hint whenever the window hides rows.
    const done = this.todos.filter(todo => todo.status === 'completed').length
    const showing = window.length < this.todos.length
      ? subtle(t('misc.todos.showing', { ranges: compactRanges(window.map(entry => entry.index + 1)) }))
      : ''
    const headerInner = ansiFg(p.accent) + t('misc.todos.title') + RESET
      + subtle(`(${done}/${this.todos.length})`) + showing
    const out = [panelTopBorder(boxWidth, borderFg), borderedRow(boxWidth, borderFg, headerInner)]

    // Table header: every cell padded to its column so the rows align, each
    // painted in the subtle foreground (secondary info — matches the idx
    // column below).
    out.push(borderedRow(
      boxWidth,
      borderFg,
      TODO_COLUMNS().map((column, i) => subtle(padCell(column.title, colWidths[i], column.align))).join(TABLE_SEP),
    ))

    for (const { todo, index } of window) {
      // Plain (clipped+padded) cells FIRST, ANSI after - the panel-line rule.
      const idxCell = padCell(String(index + 1), colWidths[0], 'right')
      const iconCell = padCell(todoIcon(todo.status), colWidths[1])
      const contentCell = padClip(todo.content, colWidths[2])
      // One color per status across the icon and content cells (the icon has
      // its own column here - no baked-in prefix from theme.chat.todo*).
      const color = todo.status === 'completed'
        ? p.success
        : todo.status === 'in_progress' ? p.attention : p.fgSubtle
      const statusStyle = (text: string) => ansiFg(color) + text + RESET
      out.push(borderedRow(
        boxWidth,
        borderFg,
        subtle(idxCell) + TABLE_SEP + statusStyle(iconCell) + TABLE_SEP + statusStyle(contentCell),
      ))
    }

    out.push(panelBottomBorder(boxWidth, borderFg))
    return out
  }
}

/** Clip one todo's content (a possibly multiline model string) to one row. */
function padClip(content: string, width: number): string {
  const flat = content.replace(/\r/g, '').replace(/\n/g, ' ').trim()
  return padCell(flat, width)
}

export class LiveWidgets {
  private readonly todosDoc: Container
  private readonly activityDoc: Container
  private theme: TuiTheme
  private readonly requestRender: () => void
  /** The self-drawing Todos table, mounted once in `todosDoc`. */
  private readonly todosPanel: TodosPanel
  /** The fixed think/tool status panels, mounted once in `todosDoc`. */
  private readonly thinkPanel: ThinkPanel
  private readonly toolPanel: ToolPanel
  /** Latest subagent views from the bridge's onLive fold. */
  private liveAgents: readonly AgentView[] = []
  /** The merged running-agent Text in `activityDoc`, replaced on rebuild. */
  private agentsText: Text | undefined
  /** The ` ● <last request>` Text in `activityDoc` (persists across churn). */
  private requestText: Text | undefined
  /** Plain clipped last-request text backing `requestText` (for setTheme). */
  private requestDisplay: string | undefined
  /** Spinner frame counter, advanced by tickLive while any agent runs. */
  private spinnerFrame = 0
  /**
   * Live reader of the round cap (`readSubagentLimits(ctx).maxRounds`) for
   * the compact lines' `round N/M` — read per rebuild so a limits-panel
   * change hot-applies (the getter pattern the panels use for the theme).
   */
  private readonly readMaxRounds: () => number

  /**
   * @param todosDoc The dock slot ABOVE the chat input - the Todos table and
   *   the think/tool status panels live here.
   * @param activityDoc The lastRequest container BELOW the editor - the ` ● `
   *   last-request line plus the compact running-agent lines live here.
   * @param panelHeight Configured think/tool panel height ('1' one row, or a
   *   boxed budget - see activity.ts).
   * @param readMaxRounds Live round cap for the `round N/M` meta segment
   *   (0 = unlimited, the `/M` part is then omitted).
   */
  constructor(
    todosDoc: Container,
    activityDoc: Container,
    theme: TuiTheme,
    requestRender: () => void,
    panelHeight: PanelHeight = DEFAULT_PANEL_HEIGHT,
    readMaxRounds: () => number = () => 0,
  ) {
    this.todosDoc = todosDoc
    this.activityDoc = activityDoc
    this.theme = theme
    this.requestRender = requestRender
    this.readMaxRounds = readMaxRounds
    // Mounted once, in display order: Todos (persistent plan) above the
    // transient think/tool activity. The panels re-render at the live width
    // every frame and read the theme through their getters, so theme swaps
    // and terminal resizes need no rebuild wiring here.
    this.todosPanel = new TodosPanel(() => this.theme)
    this.thinkPanel = new ThinkPanel(() => this.theme)
    this.toolPanel = new ToolPanel(() => this.theme)
    this.thinkPanel.setHeight(panelHeight)
    this.toolPanel.setHeight(panelHeight)
    todosDoc.addChild(this.todosPanel)
    todosDoc.addChild(this.thinkPanel)
    todosDoc.addChild(this.toolPanel)
  }

  /**
   * Render the ` ● <text>` last-request line in `activityDoc`, UNDER which the
   * running-agent lines appear. `undefined` (or blank) removes the line. Same
   * styling as before the merge: `fgMuted` prefix, but the text is clipped to
   * the terminal width (`columns - 5`) so it ALWAYS renders on one row and
   * never wraps; outside a TTY (columns undefined) it falls back to 195.
   */
  setLastRequest(text: string | undefined): void {
    if (text === undefined || text.trim() === '') {
      if (this.requestText !== undefined) {
        this.activityDoc.removeChild(this.requestText)
        this.requestText = undefined
        this.requestDisplay = undefined
        this.requestRender()
      }
      return
    }
    // One-row budget: paddingX=1 on each side (2 cols) + the ` ● ` prefix (3
    // cols) → the plain `display` must fit `columns - 5`. Non-TTY fallback
    // keeps the old 200-col behavior.
    const budget = Math.max(1, (process.stdout.columns ?? 200) - 5)
    // Extract the first line only — the last-request echo never wraps.
    const firstLine = text.split('\n')[0] ?? text
    const display = clipToWidth(firstLine, budget)
    if (this.requestText === undefined) {
      this.requestText = new Text('', 1, 0)
      // Keep the ● line ABOVE the running-agent lines regardless of whether
      // they already render (no insert-at on a plain Container — remove and
      // re-add both in the right order).
      if (this.agentsText !== undefined) this.activityDoc.removeChild(this.agentsText)
      this.activityDoc.addChild(this.requestText)
      if (this.agentsText !== undefined) this.activityDoc.addChild(this.agentsText)
    }
    this.requestDisplay = display
    this.requestText.setText(ansiFg(this.theme.palette.fgMuted) + ` ● ${display}` + RESET)
    this.requestRender()
  }

  /** Replace the todos snapshot (`todo/write` events and replay). */
  renderTodos(todos: readonly { content: string; status: string }[]): void {
    this.todosPanel.setTodos(todos)
    this.requestRender()
  }

  /** Hide the native TodosPanel while Orchestrator is active so phase cards + dock own task progress. */
  setOrchestratorActive(active: boolean): void {
    this.todosPanel.setSuppressed(active)
    this.requestRender()
  }

  /**
   * One parent-session session event, driving the think/tool phase machine:
   * an assembled assistant message, a tool call, a user message or a turn end
   * drives the phase transitions (see {@link applyStreamDelta} for the
   * streaming deltas). Called for every event AND for replayed history (a
   * resumed session replays its tool calls; its final turn/end leaves the
   * panels hidden).
   */
  applyEvent(event: SessionEvent): void {
    switch (event.type) {
      case 'assistant/message':
        this.thinkPanel.hide()
        break
      case 'tool/call':
        // Delegation spawn tools (`use_agent`, `subagent`, `workflow`, …)
        // surface their children in the running-agent lines BELOW the editor
        // — showing them again as a tool block above it would duplicate the
        // display. They never open the tool panel, and a stale settled tool
        // is cleared when the delegation starts.
        if (SPAWN_TOOLS.includes(event.data.name)) {
          this.toolPanel.hide()
        } else {
          this.toolPanel.begin(event.data.callId, event.data.name, event.data.arguments)
        }
        this.thinkPanel.hide()
        break
      case 'tool/result': {
        // dsh 0.1.7: the result message is role 'tool' — toolCallId/isError
        // live on the MESSAGE (the old tool-result block is gone) and its
        // `content` IS the flat result block list.
        const message = event.data.message
        this.toolPanel.settle(message.toolCallId, {
          error: event.data.error === undefined
            ? undefined
            : { name: event.data.error.name, code: event.data.error.code },
          block: { isError: message.isError, content: message.content },
        })
        break
      }
      case 'user/message':
      case 'turn/end':
        this.thinkPanel.hide()
        this.toolPanel.hide()
        break
      default:
        break
    }
    this.requestRender()
  }

  /**
   * One live streaming delta of the parent session, driven by the bridge's
   * `agent/assistant-stream` chunk frames (dsh 0.1.5-rc.1 moved the deltas
   * off the firehose): a reasoning delta opens/feeds the think panel; a text
   * delta means the answer is streaming into the transcript and the panels
   * are done.
   */
  applyStreamDelta(chunk: { type: string; text?: string }): void {
    if (chunk.type === 'reasoning-delta') {
      if ((chunk.text ?? '') !== '') {
        this.thinkPanel.feed(chunk.text ?? '')
        this.toolPanel.hide()
      }
    } else if (chunk.type === 'text-delta' && (chunk.text ?? '') !== '') {
      this.thinkPanel.hide()
      this.toolPanel.hide()
    }
    this.requestRender()
  }

  /** Replace the subagent views (the bridge's onLive fold). */
  renderAgents(agents: readonly AgentView[]): void {
    this.liveAgents = agents
    this.rebuild()
  }

  /**
   * Live refresh ~10x/sec while any subagent runs or either status panel is
   * visible: advance the spinner and repaint (the elapsed columns re-read
   * Date.now() each frame). No-op otherwise — the activity area then holds
   * its final (empty) state.
   */
  tickLive(): void {
    const agentsLive = this.liveAgents.some(view => view.outcome === undefined)
    const panelsLive = this.thinkPanel.isVisible() || this.toolPanel.isVisible()
    if (!agentsLive && !panelsLive) return
    if (agentsLive) this.spinnerFrame += 1
    this.rebuild()
  }

  /**
   * Switch the configured think/tool panel height (the settings watch sink).
   * The panels re-render at the new budget on the next frame — no rebuild
   * wiring, they are self-drawing.
   */
  setPanelHeight(panelHeight: PanelHeight): void {
    this.thinkPanel.setHeight(panelHeight)
    this.toolPanel.setHeight(panelHeight)
    this.requestRender()
  }

  /** Recolor the widget (Todos panel, think/tool panels, ● line and agent
   * lines) under a theme hot-switch (no-op on the same bundle). The panels
   * read the theme through their getters, so the swap needs only a repaint. */
  setTheme(theme: TuiTheme): void {
    if (theme === this.theme) return
    this.theme = theme
    this.rebuild()
    // The request line is not part of rebuild() (it persists independent of the
    // agent lines); recolor it here from the cached plain text.
    if (this.requestDisplay !== undefined && this.requestText !== undefined) {
      this.requestText.setText(ansiFg(this.theme.palette.fgMuted) + ` ● ${this.requestDisplay}` + RESET)
    }
  }

  /**
   * Drop everything except the last-request echo (`/new`): clears the Todos
   * panel, hides the think/tool panels and drops the running-agent lines,
   * keeps the ` ● ` line. The bridge also fires `renderAgents([])`.
   */
  clear(): void {
    this.liveAgents = []
    this.spinnerFrame = 0
    this.todosPanel.setTodos([])
    this.todosPanel.setSuppressed(false)
    this.thinkPanel.hide()
    this.toolPanel.hide()
    if (this.agentsText !== undefined) {
      this.activityDoc.removeChild(this.agentsText)
      this.agentsText = undefined
    }
    this.requestRender()
  }

  /**
   * Rebuild the running-agent surface of `activityDoc`: the ` ● ` line
   * (managed separately, persists) followed by ONE Text holding the compact
   * running-agent lines joined by '\n' (or nothing when no agent runs - the
   * slot collapses to the ● line). The pinned panels are NOT rebuilt here -
   * they are self-drawing components that re-render each frame.
   * Clear-when-done: the agent lines hide once no child is running.
   */
  private rebuild(): void {
    const running = this.liveAgents.filter(view => view.outcome === undefined)
    if (running.length > 0) {
      const lines = running.map((view, i) => this.compactAgentLine(view, i === running.length - 1))
      const text = lines.join('\n')
      if (this.agentsText !== undefined) {
        this.agentsText.setText(text)
      } else {
        this.agentsText = new Text(text, 1, 0)
        // Append under the ● line when it is present (plain Container appends).
        this.activityDoc.addChild(this.agentsText)
      }
    } else if (this.agentsText !== undefined) {
      this.activityDoc.removeChild(this.agentsText)
      this.agentsText = undefined
    }
    this.requestRender()
  }

  /**
   * One compact running-agent line for the last-request area, todo-style:
   * `├─ `/`└─ ` connector (same column as the todo rows and the request
   * ` ● `) + spinner + the agent NAME (`view.label`) + the exact meta the
   * boxed board showed (`↻retries≤max`, compact `tokens[/contextWindow]`,
   * `round N/M` — the assistant-message count against the live maxRounds cap,
   * elapsed) + the child's latest CONTENT line — live-refreshed assistant
   * text/reasoning, NEVER a tool name — as the ` · <tail>` suffix. NO box
   * chrome, NO provider. Layout against the terminal width: the name caps at
   * 40% of the space the meta leaves; the tail takes EVERYTHING else and is
   * truncated at the right edge (single row, never wrapped). The assembled
   * plain line is clipped to the terminal width BEFORE any ANSI is applied
   * (clipToWidth counts SGR fragments as visible columns — style last).
   */
  private compactAgentLine(view: AgentView, isLast: boolean): string {
    // Todo-style tree connector: `├─ ` for non-final rows, `└─ ` for the last
    // running agent — aligned with the todo rows and the request ` ● `.
    const PREFIX = isLast ? '└─ ' : '├─ '
    const width = Math.max(1, process.stdout.columns ?? 80)
    const glyph = AGENT_SPINNER_FRAMES[this.spinnerFrame % AGENT_SPINNER_FRAMES.length]
    const metaParts: string[] = []
    // `⏻` — the maxRounds policy HARD-STOPPED this child (grace exhausted,
    // or the spin-detected early stop shown as `⏻!`): policy enforcement,
    // not a failure; visible at a glance next to `⚡`.
    if (view.hardStop !== undefined) metaParts.push(view.hardStop.early === true ? '⏻!' : '⏻')
    // `⚡` — a dsh-tui-pi injection (maxRounds wrap-up, steer) reached this
    // child; surfaced so a silently-ignored wrap-up is visible at a glance.
    if (view.injectedAt !== undefined) metaParts.push('⚡')
    if (view.retries >= 1) {
      metaParts.push(view.maxRetries === undefined ? `↻${view.retries}` : `↻${view.retries}≤${view.maxRetries}`)
    }
    if (view.contextTokens > 0) {
      // Compact context[/contextWindow]: `21k/1m` — no percent, no "token".
      // X is the CURRENT occupancy estimate (latest request billed input +
      // output + pending estimate, see AgentView.contextTokens), NOT the
      // cumulative spend `view.tokens` — that total only grows and stays the
      // viewer's/session panel's display.
      const ctx = typeof view.contextWindow === 'number' && view.contextWindow > 0
        ? `/${fmtCompact(view.contextWindow)}`
        : ''
      metaParts.push(`${fmtCompact(view.contextTokens)}${ctx}`)
    }
    // Assistant-message count against the cap: `round N/M` (the `/M` part is
    // dropped when maxRounds is 0/unlimited). Always shown — a freshly spawned
    // child at `round 0` proves the counter is live, not silently frozen.
    const maxRounds = this.readMaxRounds()
    metaParts.push(t('misc.agent.rounds', { n: view.rounds ?? 0, cap: maxRounds > 0 ? `/${maxRounds}` : '' }))
    const elapsed = (Date.now() - view.startedAt) / 1000
    metaParts.push(`${elapsed.toFixed(1)}s`)
    const metaPlain = ' · ' + metaParts.join(' · ')
    // Defensive: never render an empty name — fall back to `subagent`.
    const rawLabel = clipPanelLine(view.label, 0).replace(/\r/g, '').trim()
    const namePlain = rawLabel === ''
      ? t('misc.agent.fallbackName')
      : rawLabel
    // Fixed chrome: prefix (3) + spinner (1) + following space (1) + a safety
    // column. The name caps at 40% of what the meta leaves; the tail gets the
    // remainder of the width budget.
    const fixed = visibleWidth(PREFIX) + 1 + 1 + 1
    const avail = width - fixed - visibleWidth(metaPlain)
    const nameCap = Math.max(10, Math.floor(avail * 0.4))
    const nameClipped = clipToWidth(namePlain, Math.max(0, nameCap))
    const tailBudget = avail - visibleWidth(nameClipped) - 3
    let tailText = ''
    const folded = view.lastLine === undefined ? '' : view.lastLine.replace(/\s+/g, ' ').trim()
    if (folded !== '' && tailBudget >= 4) {
      tailText = ` · ${clipToWidth(folded, tailBudget - 3)}`
    }
    // The full PLAIN line, clipped to the terminal width BEFORE styling.
    const plain = PREFIX + glyph + ' ' + nameClipped + metaPlain + tailText
    const clipped = clipToWidth(plain, width)
    // Style segments from the (clipped, guaranteed-identical-when-it-fits)
    // plain pieces: connector subtle, spinner muted, NAME default (prominent),
    // meta subtle, content tail muted (the live signal the user watches).
    const connector = ansiFg(this.theme.palette.fgSubtle) + PREFIX + RESET
    const spinner = ansiFg(this.theme.palette.fgMuted) + glyph + RESET
    const metaStyled = ansiFg(this.theme.palette.fgSubtle) + metaPlain + RESET
    const tailStyled = ansiFg(this.theme.palette.fgMuted) + tailText + RESET
    const nameStyled = ansiFg(this.theme.palette.fgDefault) + nameClipped + RESET
    const base = connector + spinner + ' ' + nameStyled + metaStyled + tailStyled
    // If clipping truncated the plain line (pathological meta), re-clip the
    // assembled styled line's visible width too; otherwise base is exact.
    if (visibleWidth(clipped) < visibleWidth(plain)) {
      // Defensive: fall back to a single muted style over the clipped line so
      // no styled segment can push past the terminal width.
      return ansiFg(this.theme.palette.fgMuted) + clipped + RESET
    }
    return base
  }
}

// ---------------------------------------------------------------------------
// External widget files (generic) — how SIBLING plugins (e.g. @aiwayds/
// dsh-workflow) pin a live widget row into the todosDoc dock WITHOUT this
// plugin knowing their domain. The contract is a FILE, not a service: each
// plugin owns `$DSH_HOME/tui-widgets/<pluginId>.<pid>.lines` and writes its
// current frame lines into it whenever its data changes (lines starting
// with `#` are metadata and skipped). Ownership stays with the writer; this
// plugin is a dumb line renderer.
//
// Rendering is IO-FREE (iron rule 1): the dock paints a cached snapshot, and
// a watcher refreshes that snapshot off the render path. `fs.watch` on the
// directory is the primary source. A slow stat-only fallback poll covers what
// a watcher cannot: a directory that did not exist at mount time, a watch the
// platform dropped (inotify limits, or the directory itself removed — Linux
// and macOS deliver one `rename` and then go silent, never an `error`), and a
// delete-and-recreate that never shows an empty directory to the dock.
//
// The poll always stats every own-pid `*.lines` (plus the directory inode).
// It must NOT rely on the directory alone: an in-place content rewrite does
// not move the directory mtime, and the inode is not a liveness signal either
// (Linux releases the watch when the directory is removed, freeing the inode
// for reuse). The watcher is a latency optimisation on top, never the source
// of truth.
// ---------------------------------------------------------------------------

import { readdirSync, readFileSync, rmSync, statSync, watch } from 'node:fs'
import type { FSWatcher } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** The widgets directory: `$DSH_HOME/tui-widgets` (dsh home, like agents/). */
export function tuiWidgetsDir(): string {
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'tui-widgets')
}

/** Coalesce a burst of filesystem events into one refresh (writers rewrite per frame). */
export const WIDGET_WATCH_DEBOUNCE_MS = 50
/**
 * Fallback poll cadence. Every tick fingerprints the files on disk: one
 * `statSync` + `readdirSync` of the directory plus one `statSync` per own-pid
 * `*.lines`. Tiny (a handful of files) and off the render path — this is the
 * dock's source of truth, not a backstop for a watcher we trust.
 */
export const WIDGET_FALLBACK_POLL_MS = 2000

/** One external widget file renderer, mounted once in the dock. */
export class ExternalWidgetFile implements Component {
  /** Cached plain (unstyled) widget rows — the render fast path. */
  private lines: string[] = []
  /** Signature of the last successful read: `<name>@<mtimeMs>@<size>@<ctimeMs>`. */
  private signature = ''
  /** Last poll observation: the directory's inode plus every own-pid file signature. */
  private pollSignature = ''
  /** Whether a widgets directory existed at the last read (drives watch attach). */
  private dirSeen = false
  private watcher: FSWatcher | undefined
  private debounceTimer: NodeJS.Timeout | undefined
  private pollTimer: NodeJS.Timeout | undefined
  private disposed = false
  private requestRender: () => void = () => {}

  constructor() {
    // Session-bound semantics: widget files are the WRITER's live presence
    // in THIS tui process. A previous tui killed mid-run leaves stale lines
    // behind (its cleanup timers died with it) — wipe them at mount so a
    // fresh session starts with a clean dock.
    //
    // Known, pre-existing trade-off: the wipe keys on the pid alone, and
    // `/reload` reloads this plugin without changing the pid, so a sibling
    // plugin's live file in the same process is wiped too. It comes back on
    // the writer's next update (these files are per-frame snapshots, rewritten
    // whenever the writer's data changes), not immediately. Narrowing the
    // wipe to dead pids (a `process.kill(pid, 0)` probe) would close the gap
    // but is a behaviour change outside this fix.
    try {
      const dir = tuiWidgetsDir()
      const mine = new RegExp(`\\.(${process.pid})\\.lines$`)
      for (const name of readdirSync(dir)) {
        if (mine.test(name)) rmSync(join(dir, name), { force: true })
      }
    } catch {
      /* no widgets dir yet — nothing stale to wipe */
    }
  }

  invalidate(): void { /* stateless between renders */ }

  /**
   * Start watching for widget-file changes. Idempotent; `repaint` is called
   * whenever the cached snapshot actually changed (never on a no-op event).
   * Without this the dock stays empty — the class performs no IO during
   * render, so nothing would ever populate the cache.
   */
  start(repaint: () => void): void {
    if (this.disposed) return
    this.requestRender = repaint
    this.refreshNow()
    this.attachWatch()
    // Seed the poll baseline from the state just read, so the FIRST poll tick
    // is a no-op instead of firing a redundant refresh.
    this.pollSignature = this.pollSignatureNow()
    this.pollTimer ??= setInterval(() => {
      if (this.disposed) return
      const current = this.pollSignatureNow()
      if (current === this.pollSignature) {
        // Nothing observed changed. A lost watcher still needs re-attaching:
        // on Linux/macOS a removed directory kills the watch silently.
        if (this.watcher === undefined) this.attachWatch()
        return
      }
      this.pollSignature = current
      this.refreshNow()
      this.attachWatch()
    }, WIDGET_FALLBACK_POLL_MS)
    this.pollTimer.unref?.()
  }

  /** Stop watching and release every handle (`/reload`, TUI teardown). */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.debounceTimer !== undefined) clearTimeout(this.debounceTimer)
    this.debounceTimer = undefined
    if (this.pollTimer !== undefined) clearInterval(this.pollTimer)
    this.pollTimer = undefined
    this.watcher?.close()
    this.watcher = undefined
  }

  /**
   * Inode of the directory the current watcher is attached to. Used ONLY to
   * decide when to re-attach for latency — see `dropStaleWatch()`.
   */
  private watchedIno: number | undefined

  /**
   * Attach `fs.watch` to the widgets directory. A missing directory throws
   * ENOENT — the fallback poll retries once it appears.
   */
  private attachWatch(): void {
    if (this.disposed || this.watcher !== undefined) return
    let w: FSWatcher
    let ino: number | undefined
    try {
      ino = statSync(tuiWidgetsDir()).ino
      w = watch(tuiWidgetsDir(), { persistent: false }, () => {
        if (this.disposed) return
        if (this.debounceTimer !== undefined) clearTimeout(this.debounceTimer)
        this.debounceTimer = setTimeout(() => {
          this.debounceTimer = undefined
          if (!this.disposed) this.refreshNow()
        }, WIDGET_WATCH_DEBOUNCE_MS)
        this.debounceTimer.unref?.()
      })
    } catch {
      // A missing directory throws ENOENT — the fallback poll retries.
      return
    }
    w.on('error', () => {
      // Close the instance that errored, not whatever `this.watcher` holds by
      // then (it may already be a replacement).
      w.close()
      if (this.watcher === w) {
        this.watcher = undefined
        this.watchedIno = undefined
      }
    })
    w.unref?.()
    this.watcher = w
    this.watchedIno = ino
  }

  /**
   * Drop the watcher if the directory it was attached to is no longer the
   * directory on disk. LATENCY OPTIMISATION ONLY — never a correctness
   * mechanism.
   *
   * Why it is not correctness: on Linux inotify watches the inode, and when a
   * directory is removed its inode is released for reuse immediately. A
   * delete-and-recreate can therefore land on the SAME number (observed in CI:
   * 8785924 -> 8785924), so "the inode still matches" does not mean the watch
   * is alive. The only thing that can prove the dock's content is fresh is
   * `pollSignatureNow()`, which fingerprints the files themselves every tick.
   *
   * What this buys: when the inode DOES change (the common case), the dead
   * handle is closed and a live one attached on this same refresh, so widget
   * updates go back to 50ms instead of waiting out the 2s poll — and the stale
   * handle is released instead of lingering for the process lifetime.
   */
  private dropStaleWatch(): void {
    if (this.watcher === undefined) return
    let currentIno: number | undefined
    try {
      currentIno = statSync(tuiWidgetsDir()).ino
    } catch {
      currentIno = undefined
    }
    if (currentIno !== this.watchedIno) {
      this.watcher.close()
      this.watcher = undefined
      this.watchedIno = undefined
    }
  }

  /**
   * What the fallback poll compares between ticks: every own-pid `*.lines`
   * file's `<mtimeMs,size,ctimeMs>`, plus the directory's inode.
   *
   * Deliberately NOT "just the directory while a watcher is attached". An
   * in-place content rewrite does not move the directory's mtime, and the
   * directory's inode is NOT a reliable liveness signal either: on Linux
   * inotify releases the watch when the directory is removed, the inode is
   * then free for reuse, and a delete-and-recreate can land on the same
   * number — so an inode comparison would see "unchanged" while the watcher is
   * dead. Checking the files themselves is what makes the poll a real
   * fallback: it is correct whether the watcher is alive, dead, or was never
   * attached.
   *
   * Cost: one readdir plus a stat per own-pid file, once every few seconds.
   * The file count is tiny (one per sibling plugin) and this is off the render
   * path, so it is nothing against the per-frame scan this fix removes. The
   * watcher's job is latency (50ms vs 2s), not correctness.
   */
  private pollSignatureNow(): string {
    const dir = tuiWidgetsDir()
    try {
      const st = statSync(dir)
      const names = readdirSync(dir).filter((name) => name.endsWith(`.${process.pid}.lines`)).sort()
      let out = `${dir}@${st.ino}`
      for (const name of names) {
        try {
          const fst = statSync(join(dir, name))
          out += `|${name}@${fst.mtimeMs}@${fst.size}@${fst.ctimeMs}`
        } catch {
          /* a vanished file between readdir and stat */
        }
      }
      return out
    } catch {
      return `${dir}@-`
    }
  }

  /** One readdir + stat + read pass, off the render path. */
  private refreshNow(): void {
    const dir = tuiWidgetsDir()
    let names: string[]
    try {
      // Per-session contract: writers suffix their pid (<plugin>.<pid>.lines);
      // this dock renders only the files of its own process.
      names = readdirSync(dir).filter((name) => name.endsWith(`.${process.pid}.lines`)).sort()
      this.dirSeen = true
      // Opportunistic latency fix, NOT a liveness check: if the directory on
      // disk is a different inode than the one the watch belongs to, swap the
      // handle now so updates return to 50ms and the dead handle is released.
      // Correctness never depends on this — `pollSignatureNow()` fingerprints
      // the files every tick either way.
      this.dropStaleWatch()
    } catch {
      this.dirSeen = false
      this.pollSignature = `${dir}@-`
      // The directory is gone. On Linux/macOS a watch on a removed directory
      // dies silently (one `rename`, no `error`), so drop it here: otherwise
      // `attachWatch()` would keep early-returning on a zombie handle and a
      // re-created directory would never be watched again.
      this.watcher?.close()
      this.watcher = undefined
      this.watchedIno = undefined
      if (this.lines.length > 0) {
        this.lines = []
        this.signature = ''
        this.requestRender()
      }
      return
    }
    // Signature first: when nothing moved, skip every read (the old code
    // re-read empty directories on every frame). `size` + `ctimeMs` ride along
    // with `mtimeMs`, so a rewrite is seen even inside one mtime tick on a
    // coarse-granularity filesystem (HFS+ / ext3 = 1s, FAT = 2s) — as long as
    // the size changed or ctime crossed a tick. A same-size, same-tick
    // in-place rewrite is below the resolution of every stat field (known
    // limitation, see the widget-file contract comment).
    let next = ''
    for (const name of names) {
      try {
        const st = statSync(join(dir, name))
        next += `${name}@${st.mtimeMs}@${st.size}@${st.ctimeMs}|`
      } catch {
        /* a vanished file between readdir and stat renders as nothing */
      }
    }
    if (next === this.signature) return
    const lines: string[] = []
    for (const name of names) {
      try {
        for (const raw of readFileSync(join(dir, name), 'utf8').split('\n')) {
          const line = raw.replaceAll('\r', '')
          if (line !== '' && !line.startsWith('#')) lines.push(line)
        }
      } catch { /* a vanished file renders as nothing */ }
    }
    this.signature = next
    const changed = lines.length !== this.lines.length || lines.some((line, i) => line !== this.lines[i])
    this.lines = lines
    if (changed) this.requestRender()
  }

  /**
   * Paint the cached rows. NO filesystem access here (iron rule 1) — the
   * snapshot is refreshed by the watcher/poll instead.
   *
   * Writer contract: PLAIN TEXT. Styled rows are not supported — `clipToWidth`
   * counts SGR fragments as visible columns (iron rule 3: clip plain text
   * BEFORE applying ANSI), so a row carrying its own escapes would be
   * truncated early and could leave a dangling sequence. Styling is the dock's
   * business, not the writer's.
   */
  render(width: number): string[] {
    if (this.lines.length === 0) return []
    return this.lines.map((line) => clipToWidth(line, width))
  }
}
