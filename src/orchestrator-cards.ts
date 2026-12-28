/**
 * Transcript cards for `@aiwayds/dsh-orchestrator` — Scheme 4 left-accent cards
 * rendered inline inside `TranscriptRenderer`:
 *
 *   - Planner Phase Card (accent left bar)
 *   - Executor Phase Card (success left bar, with Todo checklist)
 *   - Final Reply Completion Card (success left bar, full Markdown summary)
 *
 * Plain text is clipped via `clipToWidth` BEFORE ANSI SGR styling everywhere
 * (iron rule 3). A SEALED phase card renders its FINAL reply as full Markdown
 * inside the card because terminal transcripts cannot click-to-expand
 * collapsed rows; earlier replies stay one-line previews, and a Planner card
 * closed by `done` keeps only previews (the following Final card carries the
 * closing summary).
 */

import { Markdown, type Component } from '@earendil-works/pi-tui'
import { t } from './i18n/index.ts'
import type { ModelNameGetter } from './model-display.ts'
import {
  PHASE_REPLIES_CAP,
  selectionModelLabel,
  stripMarkdownLine,
  type OrchestratorFinalCardEntry,
  type OrchestratorPhaseCardEntry,
  type PhaseTimelineSnapshot,
  type PhaseTimelineTask,
  type RoleActivity,
  type RoleSelection,
  type TimelineTaskStatus,
} from './orchestrator-state.ts'
import { clipToWidth, visibleWidth } from './text.ts'
import { ansiFg, BOLD, RESET, type TuiTheme } from './theme/index.ts'

const REASON_LOCALE_KEYS: Readonly<Record<string, () => string>> = {
  activate: () => t('orc.reason.activate'),
  off: () => t('orc.reason.off'),
  handoff: () => t('orc.reason.handoff'),
  review: () => t('orc.reason.review'),
  progress: () => t('orc.reason.progress'),
  'tool-failures': () => t('orc.reason.failures'),
  user: () => t('orc.reason.user'),
  'model-changed': () => t('orc.reason.model'),
  done: () => t('orc.reason.done'),
}

/** Local HH:MM:SS clock label for a card timestamp. */
export function clockOf(at: number | null | undefined): string {
  if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) return ''
  const d = new Date(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** Localized phase status text matching the Web card header. */
export function phaseStatusText(entry: OrchestratorPhaseCardEntry): string {
  if (!entry.closed) {
    if (entry.role === 'executor') return t('orc.card.statusExecuting')
    if (entry.reason === 'review' || entry.reason === 'progress' || entry.reason === 'tool-failures') {
      return t('orc.card.statusReviewing')
    }
    return t('orc.card.statusPlanning')
  }
  const resolver = REASON_LOCALE_KEYS[entry.closedReason]
  if (resolver !== undefined) return resolver()
  if (entry.closedReason === 'direct') return t('orc.card.doneTitle')
  return t('orc.card.doneTitle')
}

/** Format the closed-phase or final metrics summary parts. */
export function formatCardMetricsParts(
  phase: RoleActivity | null,
  phaseSteps: number | null,
  includeSteps: boolean,
): Array<{ text: string; warn?: boolean }> {
  if (phase === null) return []
  const parts: Array<{ text: string; warn?: boolean }> = []
  if (includeSteps && typeof phaseSteps === 'number' && Number.isInteger(phaseSteps) && phaseSteps >= 0) {
    parts.push({ text: t('orc.card.steps', { steps: String(phaseSteps) }) })
  }
  parts.push({ text: t('orc.card.commands', { count: String(phase.toolCalls) }) })
  parts.push({
    text: t('orc.card.failures', { count: String(phase.toolFailures) }),
    ...(phase.toolFailures > 0 ? { warn: true } : {}),
  })
  parts.push({ text: t('orc.card.thinkBlocks', { count: String(phase.reasoningBlocks) }) })
  return parts
}

function timelineStatusGlyph(status: TimelineTaskStatus): string {
  switch (status) {
    case 'done': return '✓'
    case 'active': return '●'
    case 'paused': return '⏸'
    case 'blocked': return '⊘'
    case 'retired': return '−'
    default: return '○'
  }
}

function timelineStatusTag(status: TimelineTaskStatus): string {
  switch (status) {
    case 'done': return t('orc.card.todoDone')
    case 'active': return t('orc.card.todoLive')
    case 'paused': return t('orc.card.timelinePaused')
    case 'blocked': return t('orc.card.timelineBlocked')
    default: return t('orc.card.todoPending')
  }
}

function timelineStatusColor(status: TimelineTaskStatus, p: TuiTheme['palette'], isExecutor: boolean): string {
  switch (status) {
    case 'done': return p.success
    case 'active': return isExecutor ? p.attention : p.accent
    case 'paused':
    case 'blocked': return p.attention
    default: return p.fgSubtle
  }
}

function computeTimelinePrefixes(tasks: readonly PhaseTimelineTask[]): Array<{ branch: string; notePad: string }> {
  const result: Array<{ branch: string; notePad: string }> = []
  const openDepths: boolean[] = []
  for (let i = 0; i < tasks.length; i++) {
    const task = tasks[i]!
    const d = task.depth
    let hasNext = false
    for (let j = i + 1; j < tasks.length; j++) {
      const next = tasks[j]!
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
    result.push({ branch, notePad })
  }
  return result
}

export function renderTimelineSectionLines(
  tl: PhaseTimelineSnapshot,
  innerWidth: number,
  barColor: string,
  isExecutor: boolean,
  theme: TuiTheme,
): string[] {
  const p = theme.palette
  const out: string[] = []
  const pct = Math.round(tl.progress * 100)
  const extras: string[] = []
  if (tl.paused > 0) extras.push(`⏸${tl.paused}`)
  if (tl.blocked > 0) extras.push(`⊘${tl.blocked}`)
  const statsPlain = `${pct}% (${tl.done}/${tl.total})${extras.length > 0 ? ` · ${extras.join(' · ')}` : ''}`
  const titlePlain = `🌳 ${t('orc.card.timelineTitle', { title: tl.title.replace(/\s+/g, ' ').trim() })}`
  const barWidth = 10
  const leafTotal = Math.max(1, tl.total)
  const segDone = Math.round((tl.done / leafTotal) * barWidth)
  const segActive = tl.active > 0 ? Math.max(1, Math.round((tl.active / leafTotal) * barWidth)) : 0
  const segPaused = (tl.paused + tl.blocked) > 0
    ? Math.max(1, Math.round(((tl.paused + tl.blocked) / leafTotal) * barWidth))
    : 0
  const segPending = Math.max(0, barWidth - segDone - segActive - segPaused)
  const barPlain = `${'█'.repeat(segDone)}${'▓'.repeat(segActive)}${'▒'.repeat(segPaused)}${'░'.repeat(segPending)}`
  const rightPlain = `${barPlain} ${statsPlain}`
  const titleW = visibleWidth(titlePlain)
  const rightW = visibleWidth(rightPlain)
  const headerAccent = isExecutor ? p.success : p.accent

  if (titleW + 2 + rightW <= innerWidth) {
    const pad = ' '.repeat(innerWidth - titleW - rightW)
    const barStyled = `${ansiFg(p.success)}${'█'.repeat(segDone)}${RESET}`
      + `${ansiFg(p.accent)}${'▓'.repeat(segActive)}${RESET}`
      + `${ansiFg(p.attention)}${'▒'.repeat(segPaused)}${RESET}`
      + `${ansiFg(p.fgSubtle)}${'░'.repeat(segPending)}${RESET}`
    out.push(wrapBarLine(
      `${BOLD}${ansiFg(headerAccent)}${titlePlain}${RESET}${pad}${barStyled} ${ansiFg(p.fgSubtle)}${statsPlain}${RESET}`,
      barColor,
    ))
  } else {
    const clipped = clipToWidth(`${titlePlain} · ${statsPlain}`, innerWidth)
    out.push(wrapBarLine(`${BOLD}${ansiFg(headerAccent)}${clipped}${RESET}`, barColor))
  }

  const prefixes = computeTimelinePrefixes(tl.tasks)
  for (let i = 0; i < tl.tasks.length; i++) {
    const task = tl.tasks[i]!
    const { branch, notePad } = prefixes[i]!
    const glyph = timelineStatusGlyph(task.status)
    const glyphColor = timelineStatusColor(task.status, p, isExecutor)
    const idPlain = task.isGroup ? '' : `[${task.id}] `
    const prioPlain = task.priority !== undefined ? ` [${task.priority}]` : ''
    const tagPlain = ` [${timelineStatusTag(task.status)}]`
    const leadPlain = `${branch}${glyph} ${idPlain}`
    const tailPlain = `${prioPlain}${tagPlain}`
    const leadW = visibleWidth(leadPlain)
    const tailW = visibleWidth(tailPlain)
    const cleanTitle = task.title.replace(/\s+/g, ' ').trim()

    if (leadW + tailW + 4 <= innerWidth) {
      const titleBudget = innerWidth - leadW - tailW
      const clippedTitle = clipToWidth(cleanTitle, titleBudget)
      const titleColor = task.status === 'done'
        ? p.fgSubtle
        : task.status === 'active' || task.isGroup
          ? p.fgDefault
          : p.fgMuted
      const titleStyled = task.status === 'active' || task.isGroup
        ? `${BOLD}${ansiFg(titleColor)}${clippedTitle}${RESET}`
        : `${ansiFg(titleColor)}${clippedTitle}${RESET}`
      const prioStyled = task.priority !== undefined
        ? `${ansiFg(task.priority === 'P0' ? p.danger : p.attention)}${prioPlain}${RESET}`
        : ''
      out.push(wrapBarLine(
        `${ansiFg(p.fgSubtle)}${branch}${RESET}`
        + `${ansiFg(glyphColor)}${glyph}${RESET} `
        + (idPlain !== '' ? `${ansiFg(p.fgSubtle)}${idPlain}${RESET}` : '')
        + titleStyled
        + prioStyled
        + `${ansiFg(glyphColor)}${tagPlain}${RESET}`,
        barColor,
      ))
    } else {
      const clippedRow = clipToWidth(`${leadPlain}${cleanTitle}${tailPlain}`, innerWidth)
      out.push(wrapBarLine(`${ansiFg(p.fgDefault)}${clippedRow}${RESET}`, barColor))
    }

    if (
      !task.isGroup
      && (task.status === 'active' || task.status === 'paused' || task.status === 'blocked')
      && task.note !== undefined
      && task.note !== ''
    ) {
      const noteText = clipToWidth(`${notePad}└ ${task.note.replace(/\s+/g, ' ').trim()}`, innerWidth)
      out.push(wrapBarLine(`${ansiFg(p.fgSubtle)}${noteText}${RESET}`, barColor))
    }
  }
  return out
}

function buildHeaderLine(
  leftPlain: string,
  metaParts: readonly string[],
  innerWidth: number,
  barColor: string,
  badgeStyled: string,
  statusStyled: string,
  theme: TuiTheme,
): string {
  const p = theme.palette
  const metaPlain = metaParts.join(' · ')
  const ruleFg = ansiFg(barColor)
  const metaFg = ansiFg(p.fgSubtle)

  // Budget after ` ╭─ ` (4 cols): leftPlain + gap + metaPlain + trailing rule
  const avail = Math.max(8, innerWidth - 2)
  const leftW = visibleWidth(leftPlain)
  const metaW = visibleWidth(metaPlain)

  if (metaPlain !== '' && leftW + 3 + metaW <= avail) {
    const dashCount = Math.max(2, avail - leftW - metaW - 2)
    return ` ${ruleFg}╭─${RESET} ${badgeStyled} ${statusStyled} ${ruleFg}${'─'.repeat(dashCount)}${RESET} ${metaFg}${metaPlain}${RESET}`
  }

  // Narrow fallback: clip combined plain header cleanly before styling.
  const combined = metaPlain === '' ? leftPlain : `${leftPlain} · ${metaPlain}`
  const clipped = clipToWidth(combined, avail)
  return ` ${ruleFg}╭─${RESET} ${ansiFg(p.fgDefault)}${clipped}${RESET}`
}

function buildBottomRule(innerWidth: number, barColor: string): string {
  const dashes = Math.max(4, innerWidth)
  return ` ${ansiFg(barColor)}╰${'─'.repeat(dashes)}${RESET}`
}

function wrapBarLine(styledContent: string, barColor: string): string {
  return ` ${ansiFg(barColor)}┃${RESET} ${styledContent}`
}

/**
 * Resolve the frozen card route to its catalog display name at render time.
 * The entry keeps the frozen id; only the label re-resolves, so replayed cards
 * pick up a name when the catalog finishes loading.
 */
export function cardModelLabel(
  entry: { model: string; provider?: string; modelId?: string; effort?: string },
  getModelName: ModelNameGetter,
): string {
  if (entry.modelId === undefined || entry.modelId === '') return entry.model
  const selection: RoleSelection = {
    provider: entry.provider ?? '',
    model: entry.modelId,
    ...(entry.effort !== undefined && entry.effort !== '' ? { reasoningEffort: entry.effort } : {}),
  }
  const name = getModelName(selection.provider, selection.model)
  return selectionModelLabel(selection, name)
}

/**
 * Render one Planner or Executor phase card inside `TranscriptRenderer`.
 * Updates in place as `tool/call`, `tool/result`, `todo/write`, `ask_user_question`,
 * and `assistant/message` arrive; seals in place when closed.
 */
export class OrchestratorPhaseCardComponent implements Component {
  private entry: OrchestratorPhaseCardEntry
  private readonly getTheme: () => TuiTheme
  private readonly getModelName: ModelNameGetter
  /**
   * Bounded Markdown cache keyed by reply text. A single-entry cache would
   * thrash when a frame needs more than one rendered block (previews plus the
   * expanded last reply). Reply text and count are capped at fold time
   * (REPLY_MAX_CHARS, PHASE_REPLIES_CAP), so the worst case stays bounded.
   */
  private readonly mdCache = new Map<string, Markdown>()
  private mdCacheTheme: TuiTheme | undefined

  constructor(
    entry: OrchestratorPhaseCardEntry,
    getTheme: () => TuiTheme,
    getModelName: ModelNameGetter = () => '',
  ) {
    this.entry = entry
    this.getTheme = getTheme
    this.getModelName = getModelName
  }

  update(entry: OrchestratorPhaseCardEntry): void {
    this.entry = entry
  }

  invalidate(): void {
    for (const md of this.mdCache.values()) md.invalidate()
  }

  private getMarkdown(text: string, theme: TuiTheme): Markdown {
    // Theme swap: a cached Markdown holds the old theme's syntax colors.
    if (this.mdCacheTheme !== theme) {
      this.mdCache.clear()
      this.mdCacheTheme = theme
    }
    const hit = this.mdCache.get(text)
    if (hit !== undefined) return hit
    const md = new Markdown(text, 0, 0, theme.markdown, {
      color: line => ansiFg(theme.palette.fgDefault) + line + RESET,
    })
    this.mdCache.set(text, md)
    // A sealed card expands one reply per frame, so this cap is generous; it
    // exists so a pathological stream cannot grow the cache without bound.
    if (this.mdCache.size > PHASE_REPLIES_CAP) {
      const oldest = this.mdCache.keys().next().value
      if (oldest !== undefined) this.mdCache.delete(oldest)
    }
    return md
  }

  render(width: number): string[] {
    const theme = this.getTheme()
    const p = theme.palette
    const entry = this.entry
    const isExecutor = entry.role === 'executor'
    const barColor = isExecutor ? p.success : p.accent
    const innerWidth = Math.max(12, width - 4)

    const badgePlain = isExecutor
      ? t('orc.card.badgeExecutor')
      : `${entry.closed ? '' : '● '}${t('orc.card.badgePlanner')}`
    const statusPlain = phaseStatusText(entry)
    const badgeStyled = `${BOLD}${ansiFg(barColor)}${badgePlain}${RESET}`
    const statusStyled = `${ansiFg(p.fgMuted)}${statusPlain}${RESET}`

    const metaParts: string[] = []
    const modelLabel = cardModelLabel(entry, this.getModelName)
    if (modelLabel !== '') metaParts.push(modelLabel)
    if (entry.reviewRound > 0 || isExecutor) {
      metaParts.push(t('orc.card.reviewRound', { round: String(entry.reviewRound) }))
    }
    const clock = clockOf(entry.closed && entry.closeTime !== null ? entry.closeTime : entry.time)
    if (clock !== '') metaParts.push(clock)

    const lines: string[] = [
      buildHeaderLine(
        `${badgePlain} ${statusPlain}`,
        metaParts,
        innerWidth,
        barColor,
        badgeStyled,
        statusStyled,
        theme,
      ),
    ]

    const card = entry.card
    const timeline = card.timeline ?? null
    const todos = card.todos
    if (timeline !== null && timeline.tasks.length > 0) {
      lines.push(...renderTimelineSectionLines(timeline, innerWidth, barColor, isExecutor, theme))
    } else if (todos.length > 0) {
      const doneCount = todos.filter(item => item.status === 'completed').length
      const isReviewPhase = !isExecutor && (
        entry.reason === 'review' || entry.reason === 'progress' || entry.reason === 'tool-failures'
      )
      const titlePlain = isExecutor
        ? t('orc.card.todoTitle')
        : isReviewPhase
          ? t('orc.card.reviewTodoTitle')
          : t('orc.card.plannerTodoTitle')
      const progPlain = t('orc.card.todoProgress', { done: String(doneCount), total: String(todos.length) })
      const titleW = visibleWidth(titlePlain)
      const progW = visibleWidth(progPlain)
      if (titleW + 2 + progW <= innerWidth) {
        const pad = ' '.repeat(innerWidth - titleW - progW)
        lines.push(wrapBarLine(
          `${ansiFg(isExecutor ? p.fgMuted : p.accent)}${titlePlain}${RESET}${pad}${ansiFg(p.fgSubtle)}${progPlain}${RESET}`,
          barColor,
        ))
      } else {
        lines.push(wrapBarLine(
          `${ansiFg(isExecutor ? p.fgMuted : p.accent)}${clipToWidth(`${titlePlain} · ${progPlain}`, innerWidth)}${RESET}`,
          barColor,
        ))
      }
      for (const item of todos) {
        const mark = item.status === 'completed' ? '✓' : item.status === 'in_progress' ? '◐' : '○'
        const tag = item.status === 'completed'
          ? t('orc.card.todoDone')
          : item.status === 'in_progress'
            ? t('orc.card.todoLive')
            : t('orc.card.todoPending')
        const prefix = `  ${mark} ${item.no}. `
        const suffix = `  [${tag}]`
        const textBudget = Math.max(4, innerWidth - visibleWidth(prefix) - visibleWidth(suffix))
        const clippedText = clipToWidth(item.text.replace(/\s+/g, ' ').trim(), textBudget)
        const itemColor = item.status === 'completed'
          ? p.fgSubtle
          : item.status === 'in_progress'
            ? p.fgDefault
            : p.fgMuted
        const markColor = item.status === 'completed'
          ? p.success
          : item.status === 'in_progress'
            ? (isExecutor ? p.attention : p.accent)
            : p.fgSubtle
        lines.push(wrapBarLine(
          `  ${ansiFg(markColor)}${mark}${RESET} ${ansiFg(p.fgSubtle)}${item.no}.${RESET} ${ansiFg(itemColor)}${clippedText}${RESET}  ${ansiFg(markColor)}[${tag}]${RESET}`,
          barColor,
        ))
      }
    }

    if (card.latestTool !== null) {
      const stateLabel = card.latestTool.status === 'error'
        ? t('orc.card.toolFailed')
        : card.latestTool.status === 'done'
          ? t('orc.card.toolDone')
          : t('orc.card.toolRunning')
      const stateColor = card.latestTool.status === 'error'
        ? p.danger
        : card.latestTool.status === 'done'
          ? p.success
          : p.accent
      const lead = `› ${card.latestTool.name} `
      const tail = ` [${stateLabel}]`
      const contentBudget = Math.max(0, innerWidth - visibleWidth(lead) - visibleWidth(tail))
      const contentClipped = contentBudget > 0
        ? clipToWidth(card.latestTool.content, contentBudget)
        : ''
      const gap = contentClipped === '' ? '' : ' '
      lines.push(wrapBarLine(
        `${ansiFg(barColor)}›${RESET} ${BOLD}${ansiFg(p.fgDefault)}${clipToWidth(card.latestTool.name, innerWidth - 2)}${RESET}${gap}${ansiFg(p.fgMuted)}${contentClipped}${RESET} ${ansiFg(stateColor)}[${stateLabel}]${RESET}`,
        barColor,
      ))
    }

    for (const batch of card.asks) {
      const answeredCount = batch.items.filter(it => it.status === 'answered').length
      const allResolved = batch.items.every(it => it.status !== 'pending')
      const askTitle = allResolved
        ? t('orc.card.askDone', { count: String(answeredCount) })
        : t('orc.card.askPending')
      lines.push(wrapBarLine(
        `${ansiFg(p.accent)}? ${clipToWidth(askTitle, innerWidth - 2)}${RESET}`,
        barColor,
      ))
      for (const item of batch.items) {
        const answerText = item.answer !== null && item.answer !== ''
          ? item.answer
          : item.status === 'cancelled' || item.status === 'error'
            ? t('orc.card.askAnswerSkipped')
            : t('orc.card.askAnswerPending')
        const rowPlain = clipToWidth(`  ${item.question} → ${answerText}`, innerWidth)
        const arrowIdx = rowPlain.indexOf(' → ')
        if (arrowIdx >= 0) {
          const qPart = rowPlain.slice(0, arrowIdx)
          const aPart = rowPlain.slice(arrowIdx + 3)
          const aColor = item.status === 'pending'
            ? p.attention
            : item.status === 'cancelled' || item.status === 'error'
              ? p.fgSubtle
              : p.fgDefault
          lines.push(wrapBarLine(
            `${ansiFg(p.fgMuted)}${qPart}${RESET} ${ansiFg(p.fgSubtle)}→${RESET} ${ansiFg(aColor)}${aPart}${RESET}`,
            barColor,
          ))
        } else {
          lines.push(wrapBarLine(`${ansiFg(p.fgMuted)}${rowPlain}${RESET}`, barColor))
        }
      }
    }

    // Reply rendering. A SEALED card expands only its LAST reply as full
    // Markdown (headings bold, lists bulleted, tables box-drawn) so the user
    // can read the conclusion without a click-to-expand handler; earlier
    // replies stay as one-line previews — they are usually passing remarks
    // ("Running tests…") and expanding them all would triple the card height
    // and shove the transcript out from under the reader. An OPEN card keeps
    // single-line previews (+ the streaming tail): reflowing Markdown per
    // streamed token would violate the no-reparse-per-delta rule (iron
    // rule 2). A Planner card closed by `done` is handled right below.
    // Reply count and text length are bounded at fold time
    // (PHASE_REPLIES_CAP, REPLY_MAX_CHARS).
    const labelPlain = `▸ ${t('orc.card.replyLabel')}`
    // A Planner card closed by `done` drops its LAST reply only: the Final card
    // that immediately follows renders that same text as its summary, so
    // expanding it twice would duplicate a whole paragraph. Earlier replies
    // still show as previews — dropping all of them lost the conclusion
    // entirely whenever the plugin sent no summary.
    const dropLast = entry.closed && entry.closedReason === 'done' && entry.role === 'planner'
    const replies = dropLast ? card.replies.slice(0, -1) : card.replies
    // Nothing expands on a `done` card: the surviving replies are context
    // previews, and the conclusion lives in the Final card's summary.
    const expandLast = entry.closed && !dropLast && replies.length > 0
    const previewReplies = expandLast ? replies.slice(0, -1) : replies
    for (const reply of previewReplies) {
      const preview = stripMarkdownLine(reply.text) || reply.text.trim()
      const tag = `${labelPlain} `
      const budget = Math.max(4, innerWidth - visibleWidth(tag))
      const clipped = clipToWidth(preview, budget)
      lines.push(wrapBarLine(
        `${ansiFg(p.fgSubtle)}${labelPlain}${RESET} ${ansiFg(p.fgMuted)}${clipped}${RESET}`,
        barColor,
      ))
    }
    if (expandLast) {
      const last = replies[replies.length - 1]!
      lines.push(wrapBarLine(`${ansiFg(p.fgSubtle)}${labelPlain}${RESET}`, barColor))
      for (const mdLine of this.getMarkdown(last.text, theme).render(innerWidth)) {
        lines.push(wrapBarLine(mdLine, barColor))
      }
    } else if (!entry.closed && entry.streamPreview !== undefined && entry.streamPreview !== '') {
      const tag = `${labelPlain} `
      const budget = Math.max(4, innerWidth - visibleWidth(tag))
      const clipped = clipToWidth(stripMarkdownLine(entry.streamPreview) || entry.streamPreview, budget)
      lines.push(wrapBarLine(
        `${ansiFg(p.accent)}${labelPlain}${RESET} ${ansiFg(p.fgDefault)}${clipped}${RESET}`,
        barColor,
      ))
    }

    if (!isExecutor && entry.closed && entry.closedReason === 'handoff') {
      const handoffNotes = (entry.handoffNotes ?? '').trim()
      const handoffPlan = (entry.handoffPlan ?? '').trim()
      if (handoffNotes !== '') {
        lines.push(wrapBarLine(
          `${ansiFg(p.attention)}▸ ${clipToWidth(t('orc.card.handoffNotesLabel'), Math.max(4, innerWidth - 2))}${RESET}`,
          barColor,
        ))
        for (const mdLine of this.getMarkdown(handoffNotes, theme).render(innerWidth)) {
          lines.push(wrapBarLine(mdLine, barColor))
        }
        if (handoffPlan !== '') {
          const heading = (handoffPlan.split('\n').find(line => /^#\s+\S/.test(line)) ?? handoffPlan.split('\n')[0] ?? '').trim()
          const linePlain = clipToWidth(`▸ ${t('orc.card.handoffFullPlanLabel')}: ${heading}`, innerWidth)
          lines.push(wrapBarLine(`${ansiFg(p.fgSubtle)}${linePlain}${RESET}`, barColor))
        }
      } else if (handoffPlan !== '') {
        lines.push(wrapBarLine(
          `${ansiFg(p.accent)}▸ ${clipToWidth(t('orc.card.handoffPlanLabel'), Math.max(4, innerWidth - 2))}${RESET}`,
          barColor,
        ))
        for (const mdLine of this.getMarkdown(handoffPlan, theme).render(innerWidth)) {
          lines.push(wrapBarLine(mdLine, barColor))
        }
      }
    }

    if (entry.closed) {
      const metricParts = formatCardMetricsParts(entry.phase, entry.phaseSteps, isExecutor)
      if (metricParts.length > 0) {
        const plainMetrics = metricParts.map(m => m.text).join(' · ')
        if (visibleWidth(plainMetrics) <= innerWidth) {
          const styledMetrics = metricParts.map(m => (
            m.warn === true
              ? `${ansiFg(p.danger)}${m.text}${RESET}`
              : `${ansiFg(p.fgSubtle)}${m.text}${RESET}`
          )).join(`${ansiFg(p.fgSubtle)} · ${RESET}`)
          lines.push(wrapBarLine(styledMetrics, barColor))
        } else {
          lines.push(wrapBarLine(
            `${ansiFg(p.fgSubtle)}${clipToWidth(plainMetrics, innerWidth)}${RESET}`,
            barColor,
          ))
        }
      }
    }

    lines.push(buildBottomRule(innerWidth, barColor))
    return lines
  }
}

/**
 * Transcript card for the final completion summary (`reason: 'done'`),
 * rendering the Planner's summary in full Markdown plus turn-wide metrics.
 */
export class OrchestratorFinalCardComponent implements Component {
  private readonly entry: OrchestratorFinalCardEntry
  private readonly getTheme: () => TuiTheme
  private readonly getModelName: ModelNameGetter
  private cachedMdTheme: TuiTheme | undefined
  private cachedMd: Markdown | undefined

  constructor(
    entry: OrchestratorFinalCardEntry,
    getTheme: () => TuiTheme,
    getModelName: ModelNameGetter = () => '',
  ) {
    this.entry = entry
    this.getTheme = getTheme
    this.getModelName = getModelName
  }

  invalidate(): void {
    this.cachedMd?.invalidate()
  }

  private getMarkdown(text: string, theme: TuiTheme): Markdown {
    if (this.cachedMd !== undefined && this.cachedMdTheme === theme) {
      return this.cachedMd
    }
    this.cachedMdTheme = theme
    this.cachedMd = new Markdown(text, 0, 0, theme.markdown, {
      color: line => ansiFg(theme.palette.fgDefault) + line + RESET,
    })
    return this.cachedMd
  }

  render(width: number): string[] {
    const theme = this.getTheme()
    const p = theme.palette
    const entry = this.entry
    const barColor = p.success
    const innerWidth = Math.max(12, width - 4)

    const badgePlain = `✓ ${t('orc.card.badgeFinal')}`
    const statusPlain = t('orc.card.finalStatus')
    const badgeStyled = `${BOLD}${ansiFg(barColor)}${badgePlain}${RESET}`
    const statusStyled = `${ansiFg(p.fgMuted)}${statusPlain}${RESET}`

    const metaParts: string[] = []
    const modelLabel = cardModelLabel(entry, this.getModelName)
    if (modelLabel !== '') metaParts.push(modelLabel)
    metaParts.push(t('orc.card.reviewRound', { round: String(entry.reviewRound) }))
    const clock = clockOf(entry.time)
    if (clock !== '') metaParts.push(clock)

    const lines: string[] = [
      buildHeaderLine(
        `${badgePlain} ${statusPlain}`,
        metaParts,
        innerWidth,
        barColor,
        badgeStyled,
        statusStyled,
        theme,
      ),
    ]

    const summaryText = entry.summary.trim() !== '' ? entry.summary.trim() : t('orc.card.doneFallback')
    const mdLines = this.getMarkdown(summaryText, theme).render(innerWidth)
    for (const mdLine of mdLines) {
      lines.push(wrapBarLine(mdLine, barColor))
    }

    const metricParts = formatCardMetricsParts(entry.phase, entry.phaseSteps, true)
    if (metricParts.length > 0) {
      const plainMetrics = metricParts.map(m => m.text).join(' · ')
      if (visibleWidth(plainMetrics) <= innerWidth) {
        const styledMetrics = metricParts.map(m => (
          m.warn === true
            ? `${ansiFg(p.danger)}${m.text}${RESET}`
            : `${ansiFg(p.fgSubtle)}${m.text}${RESET}`
        )).join(`${ansiFg(p.fgSubtle)} · ${RESET}`)
        lines.push(wrapBarLine(styledMetrics, barColor))
      } else {
        lines.push(wrapBarLine(
          `${ansiFg(p.fgSubtle)}${clipToWidth(plainMetrics, innerWidth)}${RESET}`,
          barColor,
        ))
      }
    }

    lines.push(buildBottomRule(innerWidth, barColor))
    return lines
  }
}
