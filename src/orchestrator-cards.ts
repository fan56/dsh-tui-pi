/**
 * Transcript cards for `@aiwayds/dsh-orchestrator` — Scheme 4 left-accent cards
 * rendered inline inside `TranscriptRenderer`:
 *
 *   - Planner Phase Card (accent left bar)
 *   - Executor Phase Card (success left bar, with Todo checklist)
 *   - Final Reply Completion Card (success left bar, full Markdown summary)
 *
 * Plain text is clipped via `clipToWidth` BEFORE ANSI SGR styling everywhere
 * (iron rule 3). When a Planner phase closes as a direct answer (`direct`, no
 * handoff / no `done` card), its final reply renders as full Markdown inside
 * the card because terminal transcripts cannot click-to-expand collapsed rows.
 */

import { Markdown, type Component } from '@earendil-works/pi-tui'
import { t } from './i18n/index.ts'
import {
  stripMarkdownLine,
  type OrchestratorFinalCardEntry,
  type OrchestratorPhaseCardEntry,
  type RoleActivity,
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
 * Render one Planner or Executor phase card inside `TranscriptRenderer`.
 * Updates in place as `tool/call`, `tool/result`, `todo/write`, `ask_user_question`,
 * and `assistant/message` arrive; seals in place when closed.
 */
export class OrchestratorPhaseCardComponent implements Component {
  private entry: OrchestratorPhaseCardEntry
  private readonly getTheme: () => TuiTheme
  private cachedMdText: string | undefined
  private cachedMdTheme: TuiTheme | undefined
  private cachedMd: Markdown | undefined

  constructor(entry: OrchestratorPhaseCardEntry, getTheme: () => TuiTheme) {
    this.entry = entry
    this.getTheme = getTheme
  }

  update(entry: OrchestratorPhaseCardEntry): void {
    this.entry = entry
  }

  invalidate(): void {
    this.cachedMd?.invalidate()
  }

  private getMarkdown(text: string, theme: TuiTheme): Markdown {
    if (this.cachedMd !== undefined && this.cachedMdText === text && this.cachedMdTheme === theme) {
      return this.cachedMd
    }
    this.cachedMdText = text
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
    if (entry.model !== '') metaParts.push(entry.model)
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
    const todos = isExecutor ? card.todos : []
    if (todos.length > 0) {
      const doneCount = todos.filter(item => item.status === 'completed').length
      const titlePlain = t('orc.card.todoTitle')
      const progPlain = t('orc.card.todoProgress', { done: String(doneCount), total: String(todos.length) })
      const titleW = visibleWidth(titlePlain)
      const progW = visibleWidth(progPlain)
      if (titleW + 2 + progW <= innerWidth) {
        const pad = ' '.repeat(innerWidth - titleW - progW)
        lines.push(wrapBarLine(
          `${ansiFg(p.fgMuted)}${titlePlain}${RESET}${pad}${ansiFg(p.fgSubtle)}${progPlain}${RESET}`,
          barColor,
        ))
      } else {
        lines.push(wrapBarLine(
          `${ansiFg(p.fgMuted)}${clipToWidth(`${titlePlain} · ${progPlain}`, innerWidth)}${RESET}`,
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
            ? p.attention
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

    // Direct-answer Planner card: expand the final reply in full Markdown so
    // terminal users can read the complete response without a click handler.
    const directAnswerExpand = entry.closed
      && entry.closedReason === 'direct'
      && entry.role === 'planner'
      && card.replies.length > 0
    const collapsedReplies = directAnswerExpand ? card.replies.slice(0, -1) : card.replies
    for (const reply of collapsedReplies) {
      const preview = stripMarkdownLine(reply.text) || reply.text.trim()
      const tag = `▸ ${t('orc.card.replyLabel')} `
      const budget = Math.max(4, innerWidth - visibleWidth(tag))
      const clipped = clipToWidth(preview, budget)
      lines.push(wrapBarLine(
        `${ansiFg(p.fgSubtle)}▸ ${t('orc.card.replyLabel')}${RESET} ${ansiFg(p.fgMuted)}${clipped}${RESET}`,
        barColor,
      ))
    }

    if (!entry.closed && entry.streamPreview !== undefined && entry.streamPreview !== '') {
      const tag = `▸ ${t('orc.card.replyLabel')} `
      const budget = Math.max(4, innerWidth - visibleWidth(tag))
      const clipped = clipToWidth(stripMarkdownLine(entry.streamPreview) || entry.streamPreview, budget)
      lines.push(wrapBarLine(
        `${ansiFg(p.accent)}▸ ${t('orc.card.replyLabel')}${RESET} ${ansiFg(p.fgDefault)}${clipped}${RESET}`,
        barColor,
      ))
    }

    if (directAnswerExpand) {
      const finalReply = card.replies[card.replies.length - 1]!
      const mdLines = this.getMarkdown(finalReply.text, theme).render(innerWidth)
      for (const mdLine of mdLines) {
        lines.push(wrapBarLine(mdLine, barColor))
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
  private cachedMdTheme: TuiTheme | undefined
  private cachedMd: Markdown | undefined

  constructor(entry: OrchestratorFinalCardEntry, getTheme: () => TuiTheme) {
    this.entry = entry
    this.getTheme = getTheme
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
    if (entry.model !== '') metaParts.push(entry.model)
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
