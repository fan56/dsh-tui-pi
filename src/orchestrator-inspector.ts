/**
 * `/orchestrator view` (and `Alt+O`) — read-only Orchestrator inspector overlay.
 *
 * Complements the compact transcript cards with full scrollable views across
 * three tabs (`Tab` / `Shift+Tab` / `1-3` / `←→`):
 *   1. Plan & Notes (full plan Markdown, review notes, todo checklist)
 *   2. Phase Replies (every phase card's full Markdown replies & final summary)
 *   3. Activity & Timeline (per-tool counts, session totals, role history)
 *
 * Uses a self-managed scroll viewport over a `Container` (the `history.ts`
 * pattern — pi-tui overlays do not size nested ScrollViews).
 */

import {
  Container,
  getKeybindings,
  Markdown,
  matchesKey,
  Spacer,
  Text,
  type Component,
  type TUI,
} from '@earendil-works/pi-tui'
import { t } from './i18n/index.ts'
import { cardModelLabel, clockOf, formatCardMetricsParts, phaseStatusText } from './orchestrator-cards.ts'
import type { ModelNameGetter } from './model-display.ts'
import {
  selectionModelLabel,
  sortedToolPairs,
  type OrchestratorPhaseCardEntry,
  type OrchestratorState,
  type RoleActivity,
} from './orchestrator-state.ts'
import { PanelHost, panelThemeFns } from './panels.ts'
import { clipToWidth, visibleWidth } from './text.ts'
import { ansiFg, BOLD, RESET, type TuiTheme } from './theme/index.ts'

export type InspectorTabId = 'plan' | 'replies' | 'activity'

const TAB_ORDER: readonly InspectorTabId[] = ['plan', 'replies', 'activity']

function tabLabel(id: InspectorTabId): string {
  switch (id) {
    case 'plan': return t('orc.view.tabPlan')
    case 'replies': return t('orc.view.tabReplies')
    case 'activity': return t('orc.view.tabActivity')
  }
}

function inspectorContentBudget(rows: number | undefined = process.stdout.rows): number {
  return Math.max(8, Math.floor((rows ?? 24) * 0.85) - 4)
}

function addMarkdown(doc: Container, text: string, theme: TuiTheme): void {
  doc.addChild(new Markdown(text, 1, 0, theme.markdown, {
    color: line => ansiFg(theme.palette.fgDefault) + line + RESET,
  }))
}

function addActivityBlock(
  doc: Container,
  title: string,
  activity: RoleActivity,
  steps: number | undefined,
  theme: TuiTheme,
): void {
  const p = theme.palette
  doc.addChild(new Text(BOLD + ansiFg(p.accent) + title + RESET, 1, 0))
  const parts: string[] = [
    t('orc.card.commands', { count: String(activity.toolCalls) }),
    t('orc.card.failures', { count: String(activity.toolFailures) }),
    t('orc.card.thinkBlocks', { count: String(activity.reasoningBlocks) }),
  ]
  if (steps !== undefined) parts.unshift(t('orc.card.steps', { steps: String(steps) }))
  doc.addChild(new Text(ansiFg(p.fgDefault) + parts.join(' · ') + RESET, 1, 0))
  const tools = sortedToolPairs(activity)
  if (tools.length === 0) {
    doc.addChild(new Text(ansiFg(p.fgSubtle) + t('orc.view.noTools') + RESET, 1, 0))
  } else {
    for (const [name, count] of tools) {
      doc.addChild(new Text(ansiFg(p.fgMuted) + `  ${name}: ${count}` + RESET, 1, 0))
    }
  }
  doc.addChild(new Spacer(1))
}

/** Build the scrollable Container for one inspector tab (pure over snapshot). */
export function buildInspectorTabContainer(
  tab: InspectorTabId,
  state: OrchestratorState,
  theme: TuiTheme,
  getModelName: ModelNameGetter = () => '',
): Container {
  const doc = new Container()
  const p = theme.palette

  if (tab === 'plan') {
    const roleLabel = state.role === 'executor'
      ? t('orc.dock.roleExecutor')
      : state.role === 'planner'
        ? t('orc.dock.rolePlan')
        : t('orc.view.inactive')
    const selectionName = state.selection !== null
      ? getModelName(state.selection.provider, state.selection.model)
      : ''
    const model = selectionModelLabel(state.selection, selectionName) || t('orc.cfg.notConfigured')
    doc.addChild(new Text(
      `${BOLD}${ansiFg(p.accent)}${roleLabel}${RESET}  ${ansiFg(p.fgMuted)}${model}${RESET}  ${ansiFg(p.fgSubtle)}${t('orc.card.reviewRound', { round: String(state.reviewRound) })}${RESET}`,
      1, 0,
    ))
    doc.addChild(new Spacer(1))

    doc.addChild(new Text(BOLD + ansiFg(p.fgDefault) + t('orc.view.planHeading') + RESET, 1, 0))
    if (state.plan !== null && state.plan.trim() !== '') {
      addMarkdown(doc, state.plan, theme)
      if (state.planTruncated) {
        doc.addChild(new Text(ansiFg(p.attention) + t('orc.view.planTruncated') + RESET, 1, 0))
      }
    } else {
      doc.addChild(new Text(ansiFg(p.fgSubtle) + t('orc.view.emptyPlan') + RESET, 1, 0))
    }
    doc.addChild(new Spacer(1))

    if (state.notes !== null && state.notes.trim() !== '') {
      doc.addChild(new Text(BOLD + ansiFg(p.fgDefault) + t('orc.view.notesHeading') + RESET, 1, 0))
      addMarkdown(doc, state.notes, theme)
      doc.addChild(new Spacer(1))
    }

    if (state.timeline !== null && state.timeline.tasks.length > 0) {
      const tl = state.timeline
      const pct = Math.round(tl.progress * 100)
      const extras: string[] = []
      if (tl.paused > 0) extras.push(`⏸${tl.paused}`)
      if (tl.blocked > 0) extras.push(`⊘${tl.blocked}`)
      const extraSuffix = extras.length > 0 ? ` · ${extras.join(' · ')}` : ''
      doc.addChild(new Text(
        BOLD + ansiFg(p.accent)
        + `🌳 ${t('orc.card.timelineTitle', { title: tl.title })} · ${pct}% (${tl.done}/${tl.total})${extraSuffix}`
        + RESET,
        1, 0,
      ))
      const openDepths: boolean[] = []
      for (let i = 0; i < tl.tasks.length; i++) {
        const task = tl.tasks[i]!
        const d = task.depth
        let hasNext = false
        for (let j = i + 1; j < tl.tasks.length; j++) {
          const next = tl.tasks[j]!
          if (next.depth < d) break
          if (next.depth === d) {
            hasNext = true
            break
          }
        }
        let ancestor = ''
        for (let level = 0; level < d; level++) {
          ancestor += openDepths[level] ? '│  ' : '   '
        }
        const branch = `${ancestor}${hasNext ? '├─ ' : '└─ '}`
        const notePad = `${ancestor}${hasNext ? '│  ' : '   '}   `
        openDepths[d] = hasNext
        openDepths.length = d + 1
        const glyph = task.status === 'done'
          ? '✓'
          : task.status === 'active'
            ? '●'
            : task.status === 'paused'
              ? '⏸'
              : task.status === 'blocked'
                ? '⊘'
                : '○'
        const color = task.status === 'done'
          ? p.success
          : task.status === 'active'
            ? p.accent
            : (task.status === 'paused' || task.status === 'blocked')
              ? p.attention
              : p.fgMuted
        const idTag = task.isGroup ? '' : `[${task.id}] `
        const prioTag = task.priority !== undefined ? ` [${task.priority}]` : ''
        doc.addChild(new Text(
          `${ansiFg(p.fgSubtle)}${branch}${RESET}${ansiFg(color)}${glyph}${RESET} ${ansiFg(p.fgSubtle)}${idTag}${RESET}${ansiFg(color)}${task.title}${prioTag} (${Math.round(task.progress * 100)}%)${RESET}`,
          1, 0,
        ))
        if (
          !task.isGroup
          && (task.status === 'active' || task.status === 'paused' || task.status === 'blocked')
          && task.note !== undefined
        ) {
          doc.addChild(new Text(`${ansiFg(p.fgSubtle)}${notePad}└ ${task.note}${RESET}`, 1, 0))
        }
      }
    } else if (state.sessionTodos.length > 0) {
      const done = state.sessionTodos.filter(it => it.status === 'completed').length
      doc.addChild(new Text(
        BOLD + ansiFg(p.fgDefault) + `${t('orc.card.todoTitle')} (${done}/${state.sessionTodos.length})` + RESET,
        1, 0,
      ))
      for (const item of state.sessionTodos) {
        const mark = item.status === 'completed' ? '✓' : item.status === 'in_progress' ? '◐' : '○'
        const color = item.status === 'completed'
          ? p.success
          : item.status === 'in_progress'
            ? p.attention
            : p.fgMuted
        doc.addChild(new Text(`${ansiFg(color)}${mark} ${item.no}. ${item.text}${RESET}`, 1, 0))
      }
    }
    return doc
  }

  if (tab === 'replies') {
    let count = 0
    for (const card of state.cards) {
      if (card.kind === 'phase') {
        const phaseEntry = card as OrchestratorPhaseCardEntry
        const replies = phaseEntry.card.replies
        if (replies.length === 0 && phaseEntry.card.asks.length === 0) continue
        count += 1
        const badge = phaseEntry.role === 'executor' ? t('orc.card.badgeExecutor') : t('orc.card.badgePlanner')
        const clock = clockOf(phaseEntry.closeTime ?? phaseEntry.time)
        const meta = [cardModelLabel(phaseEntry, getModelName), phaseStatusText(phaseEntry), clock].filter(Boolean).join(' · ')
        doc.addChild(new Text(
          `${BOLD}${ansiFg(phaseEntry.role === 'executor' ? p.success : p.accent)}${badge}${RESET} ${ansiFg(p.fgSubtle)}${meta}${RESET}`,
          1, 0,
        ))
        for (const batch of phaseEntry.card.asks) {
          for (const item of batch.items) {
            const ans = item.answer ?? (item.status === 'pending' ? t('orc.card.askAnswerPending') : t('orc.card.askAnswerSkipped'))
            doc.addChild(new Text(ansiFg(p.fgMuted) + `  ? ${item.question} → ${ans}` + RESET, 1, 0))
          }
        }
        for (const reply of replies) {
          addMarkdown(doc, reply.text, theme)
          doc.addChild(new Spacer(1))
        }
        const metrics = formatCardMetricsParts(phaseEntry.phase, phaseEntry.phaseSteps, phaseEntry.role === 'executor')
        if (metrics.length > 0) {
          doc.addChild(new Text(ansiFg(p.fgSubtle) + metrics.map(m => m.text).join(' · ') + RESET, 1, 0))
          doc.addChild(new Spacer(1))
        }
      } else {
        count += 1
        const clock = clockOf(card.time)
        const meta = [cardModelLabel(card, getModelName), clock].filter(Boolean).join(' · ')
        doc.addChild(new Text(
          `${BOLD}${ansiFg(p.success)}✓ ${t('orc.card.badgeFinal')}${RESET} ${ansiFg(p.fgSubtle)}${meta}${RESET}`,
          1, 0,
        ))
        addMarkdown(doc, card.summary || t('orc.card.doneFallback'), theme)
        doc.addChild(new Spacer(1))
      }
    }
    if (count === 0) {
      doc.addChild(new Text(ansiFg(p.fgSubtle) + t('orc.view.emptyReplies') + RESET, 1, 0))
    }
    return doc
  }

  // Tab 3: Activity & Timeline
  addActivityBlock(doc, t('orc.view.turnActivity'), state.activity, state.turnSteps, theme)
  addActivityBlock(doc, t('orc.view.sessionActivity'), state.sessionActivity, state.sessionSteps, theme)

  doc.addChild(new Text(
    BOLD + ansiFg(p.accent) + `${t('orc.view.timelineHeading')} (${t('orc.view.switches', { count: String(state.switches) })})` + RESET,
    1, 0,
  ))
  if (state.history.length === 0) {
    doc.addChild(new Text(ansiFg(p.fgSubtle) + t('orc.view.emptyTimeline') + RESET, 1, 0))
  } else {
    for (const item of state.history) {
      const clock = clockOf(item.at)
      const role = item.role === 'executor'
        ? t('orc.card.badgeExecutor')
        : item.role === 'planner'
          ? t('orc.card.badgePlanner')
          : t('orc.view.inactive')
      doc.addChild(new Text(
        `${ansiFg(p.fgSubtle)}${clock}${RESET}  ${ansiFg(p.fgDefault)}${role}${RESET}  ${ansiFg(p.fgMuted)}${item.reason}${RESET}`,
        1, 0,
      ))
    }
  }
  return doc
}

class OrchestratorInspectorPanel implements Component {
  private readonly tui: TUI
  private readonly theme: TuiTheme
  private readonly state: OrchestratorState
  private readonly onClose: () => void
  private readonly getModelName: ModelNameGetter

  private activeTab: InspectorTabId = 'plan'
  private scrollTop = 0
  private bodyRows = 1
  private lineCount = 0
  private container: Container
  private readonly widthCache = new Map<number, readonly string[]>()

  constructor(
    tui: TUI,
    theme: TuiTheme,
    state: OrchestratorState,
    onClose: () => void,
    getModelName: ModelNameGetter,
  ) {
    this.tui = tui
    this.theme = theme
    this.state = state
    this.onClose = onClose
    this.getModelName = getModelName
    this.container = buildInspectorTabContainer(this.activeTab, this.state, this.theme, this.getModelName)
  }

  invalidate(): void {
    this.widthCache.clear()
  }

  private switchTab(next: InspectorTabId): void {
    if (next === this.activeTab) return
    this.activeTab = next
    this.scrollTop = 0
    this.widthCache.clear()
    this.container = buildInspectorTabContainer(this.activeTab, this.state, this.theme, this.getModelName)
    this.tui.requestRender()
  }

  private stepTab(delta: number): void {
    const idx = TAB_ORDER.indexOf(this.activeTab)
    const next = TAB_ORDER[(idx + delta + TAB_ORDER.length) % TAB_ORDER.length]!
    this.switchTab(next)
  }

  private scrollBy(delta: number): void {
    const maxScroll = Math.max(0, this.lineCount - this.bodyRows)
    this.scrollTop = Math.max(0, Math.min(this.scrollTop + delta, maxScroll))
    this.tui.requestRender()
  }

  render(width: number): string[] {
    const fns = panelThemeFns(this.theme)
    const p = this.theme.palette
    const wrap = Math.max(12, width - 2)
    const budget = inspectorContentBudget()
    // Header + tab bar + rule + body + blank + footer = bodyRows + 5
    this.bodyRows = Math.max(2, budget - 5)

    const titleLine = fns.accent(BOLD + clipToWidth(`● ${t('orc.view.title')}`, wrap) + RESET)
    const tabsPlain = TAB_ORDER.map((id, i) => {
      const label = `${i + 1}:${tabLabel(id)}`
      return id === this.activeTab ? `[${label}]` : ` ${label} `
    }).join('  ')
    const tabsStyled = TAB_ORDER.map((id, i) => {
      const label = `${i + 1}:${tabLabel(id)}`
      return id === this.activeTab
        ? `${BOLD}${ansiFg(p.accent)}[${label}]${RESET}`
        : `${ansiFg(p.fgSubtle)} ${label} ${RESET}`
    }).join('  ')
    const tabsLine = visibleWidth(tabsPlain) <= wrap
      ? tabsStyled
      : fns.muted(clipToWidth(tabsPlain, wrap))
    const ruleLine = fns.subtle('─'.repeat(wrap))

    let lines = this.widthCache.get(wrap)
    if (lines === undefined) {
      lines = this.container.render(wrap)
      if (this.widthCache.size >= 4) this.widthCache.clear()
      this.widthCache.set(wrap, lines)
    }
    this.lineCount = lines.length
    const maxScroll = Math.max(0, lines.length - this.bodyRows)
    this.scrollTop = Math.max(0, Math.min(this.scrollTop, maxScroll))

    const body = lines.slice(this.scrollTop, this.scrollTop + this.bodyRows)
    while (body.length < this.bodyRows) body.push('')

    const range = this.lineCount > this.bodyRows
      ? ` · ${this.scrollTop + 1}-${Math.min(this.lineCount, this.scrollTop + this.bodyRows)}/${this.lineCount}`
      : ''
    const footer = fns.subtle(clipToWidth(`${t('orc.view.footer')}${range}`, wrap))

    return [titleLine, tabsLine, ruleLine, ...body, '', footer]
  }

  handleInput(data: string): void {
    const kb = getKeybindings()
    if (kb.matches(data, 'tui.select.cancel') || data.toLowerCase() === 'q') {
      this.onClose()
      return
    }
    if (data === '\t' || matchesKey(data, 'right')) {
      this.stepTab(1)
      return
    }
    if (data === '\x1b[Z' || matchesKey(data, 'shift+tab') || matchesKey(data, 'left')) {
      this.stepTab(-1)
      return
    }
    if (data === '1') { this.switchTab('plan'); return }
    if (data === '2') { this.switchTab('replies'); return }
    if (data === '3') { this.switchTab('activity'); return }
    if (kb.matches(data, 'tui.select.up') || data === 'k') { this.scrollBy(-1); return }
    if (kb.matches(data, 'tui.select.down') || data === 'j') { this.scrollBy(1); return }
    if (kb.matches(data, 'tui.select.pageUp') || data === '[') { this.scrollBy(-this.bodyRows); return }
    if (kb.matches(data, 'tui.select.pageDown') || data === ']') { this.scrollBy(this.bodyRows); return }
    if (data === 'g') { this.scrollBy(-this.lineCount); return }
    if (data === 'G') { this.scrollBy(this.lineCount); return }
  }
}

/**
 * Open the Orchestrator Inspector overlay (`/orchestrator view` or `Alt+O`).
 */
export function openOrchestratorInspector(
  tui: TUI,
  theme: TuiTheme,
  state: OrchestratorState,
  restoreFocus: () => void,
  getModelName?: ModelNameGetter,
  onError?: (message: string) => void,
): Promise<void> {
  return new Promise(resolve => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      host.close()
      restoreFocus()
      resolve()
    }
    const host = new PanelHost(tui, theme, message => {
      onError?.(message)
      if (!settled) {
        settled = true
        restoreFocus()
        resolve()
      }
    })
    const panel = new OrchestratorInspectorPanel(tui, theme, state, finish, getModelName ?? (() => ''))
    host.open(panel, '90%', '85%')
  })
}
