/**
 * Whole-session single-line status dock rendered directly above the chat input
 * while `@aiwayds/dsh-orchestrator` is active (`role !== null`).
 *
 * Mirrors the Web client's `conversation.input.dock` (`OrchestratorDock`):
 *   ⇄ Orchestrator  Plan  ⠋ Running  ☑ Tasks 7/10  Tools 269  210 steps     glm-5.4 · ⚡ max
 *
 * Renders `[]` (0 rows) while inactive (`role === null`). Plain text is always
 * width-clipped via `clipToWidth` BEFORE any ANSI SGR is applied (iron rule 3).
 */

import type { Component } from '@earendil-works/pi-tui'
import { t } from './i18n/index.ts'
import { AGENT_SPINNER_FRAMES } from './live-widgets.ts'
import {
  dockTaskBadgeOf,
  type OrchestratorState,
} from './orchestrator-state.ts'
import { clipToWidth, visibleWidth } from './text.ts'
import { ansiBg, ansiFg, BOLD, RESET, type TuiTheme } from './theme/index.ts'

export interface DockSegment {
  readonly kind:
    | 'brand'
    | 'role-planner'
    | 'role-executor'
    | 'run-live'
    | 'run-done'
    | 'run-idle'
    | 'task-live'
    | 'task-done'
    | 'task-plan'
    | 'metric'
    | 'metric-warn'
    | 'model'
    | 'think'
    | 'think-high'
  readonly text: string
}

export interface DockLineLayout {
  readonly left: readonly DockSegment[]
  readonly right: readonly DockSegment[]
}

const HIGH_EFFORTS: ReadonlySet<string> = new Set(['high', 'xhigh', 'max'])

function taskBadgeText(state: OrchestratorState, isRunning: boolean): {
  text: string
  segKind: 'task-live' | 'task-done' | 'task-plan'
} {
  const badge = dockTaskBadgeOf(state, isRunning)
  const segKind = badge.state === 'done'
    ? 'task-done'
    : badge.state === 'live'
      ? 'task-live'
      : 'task-plan'
  if (badge.kind === 'timeline') {
    const pct = String(Math.round(badge.progress * 100))
    const extras: string[] = []
    if (badge.paused > 0) extras.push(`⏸${badge.paused}`)
    if (badge.blocked > 0) extras.push(`⊘${badge.blocked}`)
    const base = `🌳 ${t('orc.dock.timeline', { pct, done: String(badge.done), total: String(badge.total) })}`
    return {
      text: extras.length > 0 ? `${base} · ${extras.join(' · ')}` : base,
      segKind,
    }
  }
  if (badge.kind === 'tasks') {
    return {
      text: `☑ ${t('orc.dock.tasks', { done: String(badge.done), total: String(badge.total) })}`,
      segKind,
    }
  }
  switch (badge.phase) {
    case 'reviewing':
      return { text: `↺ ${t('orc.dock.planReviewing')}`, segKind }
    case 'ready':
      return { text: `✓ ${t('orc.dock.planReady')}`, segKind }
    case 'planning':
      return { text: `◷ ${t('orc.dock.planPlanning')}`, segKind }
    case 'done':
      return { text: `✓ ${t('orc.dock.done')}`, segKind }
    default:
      return { text: `○ ${t('orc.dock.planPending')}`, segKind }
  }
}

/**
 * Compute the pure segment layout for the given inner width (terminal columns
 * minus 2 for left/right 1-col padding). Unit-testable without a terminal.
 */
export function buildOrchestratorDockLayout(
  state: OrchestratorState,
  isRunning: boolean,
  innerWidth: number,
  spinnerFrame = 0,
  modelName?: string,
): DockLineLayout | undefined {
  if (state.role === null) return undefined

  const compact = innerWidth < 106
  const tight = innerWidth < 80

  const roleSeg: DockSegment = state.role === 'executor'
    ? { kind: 'role-executor', text: tight ? t('orc.dock.roleExecShort') : t('orc.dock.roleExecutor') }
    : { kind: 'role-planner', text: t('orc.dock.rolePlan') }

  const isDoneIdle = !isRunning && state.reason === 'done'
  const glyph = AGENT_SPINNER_FRAMES[Math.abs(spinnerFrame) % AGENT_SPINNER_FRAMES.length]!
  const runSeg: DockSegment = isRunning
    ? { kind: 'run-live', text: `${glyph} ${t('orc.dock.running')}` }
    : isDoneIdle
      ? { kind: 'run-done', text: `✓ ${t('orc.dock.done')}` }
      : { kind: 'run-idle', text: `● ${t('orc.dock.idle')}` }

  const task = taskBadgeText(state, isRunning)
  const taskSeg: DockSegment = { kind: task.segKind, text: task.text }

  const toolsSeg: DockSegment = {
    kind: state.sessionActivity.toolFailures > 0 ? 'metric-warn' : 'metric',
    text: t('orc.dock.tools', { count: String(state.sessionActivity.toolCalls) }),
  }
  const totalSteps = state.sessionSteps > 0 ? state.sessionSteps : state.turnSteps
  const stepsSeg: DockSegment = {
    kind: 'metric',
    text: t('orc.dock.steps', { steps: String(totalSteps) }),
  }

  const left: DockSegment[] = []
  if (!compact) {
    left.push({ kind: 'brand', text: `⇄ ${t('orc.dock.title')}` })
  }
  left.push(roleSeg, runSeg, taskSeg)
  if (!tight) {
    left.push(toolsSeg)
    if (!compact) left.push(stepsSeg)
  }

  const model = state.selection?.model ?? ''
  const effort = state.selection?.reasoningEffort ?? ''
  const right: DockSegment[] = []
  if (model !== '') {
    const modelBudget = tight ? 18 : compact ? 24 : 32
    // Catalog display name (name || id) supplied by the live lookup; render
    // paths only read the passed-in value (no await / no service call here).
    const label = modelName !== undefined && modelName !== '' ? modelName : model
    right.push({ kind: 'model', text: clipToWidth(label, modelBudget) })
  } else {
    right.push({ kind: 'model', text: t('orc.dock.notConfigured') })
  }
  const effortLabel = effort !== '' ? effort : t('orc.dock.thinkDefault')
  right.push({
    kind: HIGH_EFFORTS.has(effort) ? 'think-high' : 'think',
    text: `⚡ ${effortLabel}`,
  })

  return { left, right }
}

/** Render the pure plain-text dock line (clipped to `innerWidth`), for tests and sizing. */
export function formatOrchestratorDockPlain(
  state: OrchestratorState,
  isRunning: boolean,
  innerWidth: number,
  spinnerFrame = 0,
  modelName?: string,
): string {
  const layout = buildOrchestratorDockLayout(state, isRunning, innerWidth, spinnerFrame, modelName)
  if (layout === undefined) return ''
  const leftPlain = layout.left.map(s => s.text).join('  ')
  const rightPlain = layout.right.map(s => s.text).join('  ')
  const leftW = visibleWidth(leftPlain)
  const rightW = visibleWidth(rightPlain)
  if (leftW + 2 + rightW <= innerWidth) {
    return `${leftPlain}${' '.repeat(innerWidth - leftW - rightW)}${rightPlain}`
  }
  // Narrow fallback: drop right effort/brand gracefully and clip plain text whole.
  const combined = rightPlain === '' ? leftPlain : `${leftPlain}  ${rightPlain}`
  return clipToWidth(combined, innerWidth)
}

function paintSegment(seg: DockSegment, theme: TuiTheme): string {
  const p = theme.palette
  const bgSubtle = ansiBg(p.canvasSubtle)
  switch (seg.kind) {
    case 'brand':
      return `${bgSubtle}${BOLD}${ansiFg(p.fgDefault)}${seg.text}${RESET}`
    case 'role-planner':
      return `${bgSubtle}${BOLD}${ansiFg(p.accent)}${seg.text}${RESET}`
    case 'role-executor':
      return `${bgSubtle}${BOLD}${ansiFg(p.success)}${seg.text}${RESET}`
    case 'run-live':
      return `${bgSubtle}${BOLD}${ansiFg(p.accent)}${seg.text}${RESET}`
    case 'run-done':
      return `${bgSubtle}${ansiFg(p.success)}${seg.text}${RESET}`
    case 'run-idle':
      return `${bgSubtle}${ansiFg(p.fgSubtle)}${seg.text}${RESET}`
    case 'task-live':
      return `${bgSubtle}${ansiFg(p.attention)}${seg.text}${RESET}`
    case 'task-done':
      return `${bgSubtle}${ansiFg(p.success)}${seg.text}${RESET}`
    case 'task-plan':
      return `${bgSubtle}${ansiFg(p.fgMuted)}${seg.text}${RESET}`
    case 'metric':
      return `${bgSubtle}${ansiFg(p.fgSubtle)}${seg.text}${RESET}`
    case 'metric-warn':
      return `${bgSubtle}${BOLD}${ansiFg(p.danger)}${seg.text}${RESET}`
    case 'model':
      return `${bgSubtle}${ansiFg(p.fgMuted)}${seg.text}${RESET}`
    case 'think-high':
      return `${bgSubtle}${BOLD}${ansiFg(p.accent)}${seg.text}${RESET}`
    case 'think':
      return `${bgSubtle}${ansiFg(p.fgSubtle)}${seg.text}${RESET}`
  }
}

/**
 * Docked one-line Orchestrator status component mounted directly above the
 * chat editor. Collapses to 0 rows (`[]`) when `state.role === null`.
 */
export class OrchestratorDock implements Component {
  private readonly getTheme: () => TuiTheme
  private readonly getState: () => OrchestratorState
  private readonly isRunningFn: () => boolean
  /** Synchronous catalog-name getter from the cached lookup (never awaits). */
  private readonly getModelName: (provider: string, model: string) => string
  private spinnerFrame = 0
  private cachedWidth = -1
  private cachedTheme: TuiTheme | undefined
  private cachedKey = ''
  private cachedLines: readonly string[] | undefined

  constructor(
    getTheme: () => TuiTheme,
    getState: () => OrchestratorState,
    isRunning: () => boolean,
    getModelName: (provider: string, model: string) => string = () => '',
  ) {
    this.getTheme = getTheme
    this.getState = getState
    this.isRunningFn = isRunning
    this.getModelName = getModelName
  }

  invalidate(): void {
    this.cachedLines = undefined
  }

  /** Advance the spinner frame when active & running; returns true if repainted. */
  tick(): boolean {
    const state = this.getState()
    if (state.role === null) return false
    const running = this.isRunningFn() && state.reason !== 'done'
    if (!running) return false
    this.spinnerFrame = (this.spinnerFrame + 1) % AGENT_SPINNER_FRAMES.length
    this.cachedLines = undefined
    return true
  }

  resetSpinner(): void {
    this.spinnerFrame = 0
    this.cachedLines = undefined
  }

  render(width: number): readonly string[] {
    const state = this.getState()
    if (state.role === null) return []
    const isRunning = (state.running || this.isRunningFn()) && state.reason !== 'done'
    const innerWidth = Math.max(1, width - 2)
    const modelName = state.selection !== null
      ? this.getModelName(state.selection.provider, state.selection.model)
      : ''
    const layout = buildOrchestratorDockLayout(state, isRunning, innerWidth, this.spinnerFrame, modelName)
    const theme = this.getTheme()
    const key = layout === undefined
      ? ''
      : [
          ...layout.left.map(s => `${s.kind}:${s.text}`),
          '|',
          ...layout.right.map(s => `${s.kind}:${s.text}`),
        ].join('\0')
    if (
      this.cachedLines !== undefined &&
      this.cachedWidth === width &&
      this.cachedTheme === theme &&
      this.cachedKey === key
    ) {
      return this.cachedLines
    }
    let lines: readonly string[]
    if (layout === undefined) {
      lines = []
    } else {
      const bg = ansiBg(theme.palette.canvasSubtle)
      const gap = `${bg}  ${RESET}`
      const leftPlain = layout.left.map(s => s.text).join('  ')
      const rightPlain = layout.right.map(s => s.text).join('  ')
      const leftW = visibleWidth(leftPlain)
      const rightW = visibleWidth(rightPlain)

      if (leftW + 2 + rightW <= innerWidth) {
        const leftStyled = layout.left.map(s => paintSegment(s, theme)).join(gap)
        const rightStyled = layout.right.map(s => paintSegment(s, theme)).join(gap)
        const pad = `${bg}${' '.repeat(innerWidth - leftW - rightW)}${RESET}`
        lines = [`${bg} ${RESET}${leftStyled}${pad}${rightStyled}${bg} ${RESET}`]
      } else {
        const clipped = formatOrchestratorDockPlain(state, isRunning, innerWidth, this.spinnerFrame, modelName)
        const pad = ' '.repeat(Math.max(0, innerWidth - visibleWidth(clipped)))
        lines = [`${bg} ${ansiFg(theme.palette.fgMuted)}${clipped}${pad} ${RESET}`]
      }
    }
    this.cachedWidth = width
    this.cachedTheme = theme
    this.cachedKey = key
    this.cachedLines = lines
    return lines
  }
}
