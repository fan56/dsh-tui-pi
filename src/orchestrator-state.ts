/**
 * Pure incremental fold for `@aiwayds/dsh-orchestrator` session records and
 * phase cards. Zero runtime imports from `@aiwayds/dsh-orchestrator` or
 * `pi-tui` so the state machine stays decoupled and unit-testable without a
 * terminal (test/orchestrator-state.test.mjs).
 *
 * Design rule (AGENTS.md iron rule 1): O(event) incremental fold — render paths
 * read the folded snapshot in O(1) and never scan the session log.
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session'

/** Plugin record emitted on every orchestrator role transition / completion. */
export const ORCHESTRATOR_ROLE_RECORD = 'plugin:dsh-orchestrator/role'
/** Plugin record sealing an open direct-answer phase card at turn stop. */
export const ORCHESTRATOR_PHASE_RECORD = 'plugin:dsh-orchestrator/phase'
/** Virtual provider id registered by `@aiwayds/dsh-orchestrator`. */
export const ORCHESTRATOR_PROVIDER = 'dsh-orchestrator'
/** Orchestrator-specific tools whose developer add/remove chatter can be muted. */
export const ORCHESTRATOR_TOOL_NAMES: ReadonlySet<string> = new Set([
  'orchestrator_handoff',
  'git_inspect',
])

const TOOL_CONTENT_MAX_CHARS = 240
const REPLY_MAX_CHARS = 4000
export const PHASE_REPLIES_CAP = 12
const HISTORY_CAP = 20

export type OrchestratorRole = 'planner' | 'executor'

export type OrchestratorReason =
  | 'activate'
  | 'off'
  | 'handoff'
  | 'review'
  | 'progress'
  | 'tool-failures'
  | 'user'
  | 'model-changed'
  | 'done'

const ROLE_REASONS: ReadonlySet<string> = new Set<OrchestratorReason>([
  'activate',
  'off',
  'handoff',
  'review',
  'progress',
  'tool-failures',
  'user',
  'model-changed',
  'done',
])

export interface RoleSelection {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
}

export interface PhaseToolCall {
  readonly callId: string
  readonly name: string
  readonly content: string
  readonly status: 'running' | 'done' | 'error'
}

export interface PhaseAskItem {
  readonly id: string
  readonly question: string
  readonly answer: string | null
  readonly status: 'pending' | 'answered' | 'cancelled' | 'error'
}

export interface PhaseAskBatch {
  readonly callId: string
  readonly items: readonly PhaseAskItem[]
}

export interface PhaseTodoItem {
  readonly no: number
  readonly text: string
  readonly status: 'pending' | 'in_progress' | 'completed'
}

export interface PhaseReply {
  readonly seq: number
  readonly text: string
}

export type TimelineTaskStatus = 'pending' | 'active' | 'paused' | 'blocked' | 'done' | 'retired'
export type TimelinePriority = 'P0' | 'P1' | 'P2' | 'P3'

export interface PhaseTimelineTask {
  readonly id: string
  readonly title: string
  readonly status: TimelineTaskStatus
  readonly progress: number
  readonly depth: number
  readonly isGroup: boolean
  readonly note?: string
  readonly priority?: TimelinePriority
}

export interface PhaseTimelineSnapshot {
  readonly treeId: string
  readonly title: string
  readonly progress: number
  readonly done: number
  readonly total: number
  readonly active: number
  readonly paused: number
  readonly blocked: number
  readonly tasks: readonly PhaseTimelineTask[]
}

interface TimelineTreeTaskSummary {
  readonly id: string
  readonly parent: string | null
  readonly title: string
  readonly status: TimelineTaskStatus
  readonly done: readonly [number, number]
  readonly timeShare: number
  readonly priority: TimelinePriority | null
  readonly note: string
}

interface TimelineTreeSummary {
  readonly id: string
  readonly title: string
  readonly tasks: readonly TimelineTreeTaskSummary[]
}

const TIMELINE_STATUSES: ReadonlySet<string> = new Set<TimelineTaskStatus>([
  'pending', 'active', 'paused', 'blocked', 'done', 'retired',
])
const TIMELINE_PRIORITIES: ReadonlySet<string> = new Set<TimelinePriority>(['P0', 'P1', 'P2', 'P3'])

export interface PhaseCardSnapshot {
  readonly openSeq: number
  readonly role: OrchestratorRole
  readonly startedAt: number
  readonly latestTool: PhaseToolCall | null
  readonly asks: readonly PhaseAskBatch[]
  readonly todos: readonly PhaseTodoItem[]
  readonly timeline?: PhaseTimelineSnapshot | null
  readonly replies: readonly PhaseReply[]
}

export interface RoleActivity {
  readonly toolCalls: number
  readonly toolFailures: number
  readonly reasoningBlocks: number
  readonly byTool: Readonly<Record<string, number>>
}

export interface RoleTransition {
  readonly role: OrchestratorRole | null
  readonly reason: OrchestratorReason
  readonly at: number
}

export interface RoleRecordPayload {
  readonly role: OrchestratorRole | null
  readonly reason: OrchestratorReason
  readonly plan: string | null
  readonly planTruncated?: boolean
  readonly notes: string | null
  readonly reviewRound: number
  readonly prev: OrchestratorRole | null
  readonly selection: RoleSelection | null
  readonly phase?: RoleActivity
  readonly phaseSteps?: number
  readonly summary?: string
  readonly closedCard?: PhaseCardSnapshot
}

export interface PhaseSealPayload {
  readonly openSeq: number
  readonly card: PhaseCardSnapshot
}

export interface OrchestratorPhaseCardEntry {
  readonly kind: 'phase'
  readonly key: string
  readonly seq: number
  readonly time: number
  closeTime: number | null
  readonly role: OrchestratorRole
  readonly prev: OrchestratorRole | 'off'
  readonly reason: OrchestratorReason
  readonly reviewRound: number
  readonly plan: string
  /** Frozen formatted `id · effort` label (backward-compatible display fallback). */
  readonly model: string
  /** Frozen raw route, kept so render can resolve the catalog display name. */
  readonly provider?: string
  readonly modelId?: string
  /** Frozen reasoning effort, kept so the display label can include it. */
  readonly effort?: string
  closed: boolean
  closedReason: string
  card: PhaseCardSnapshot
  phase: RoleActivity | null
  phaseSteps: number | null
  streamPreview?: string
  handoffPlan?: string
  handoffNotes?: string
}

export interface OrchestratorFinalCardEntry {
  readonly kind: 'final'
  readonly key: string
  readonly seq: number
  readonly time: number
  readonly reason: 'done'
  readonly reviewRound: number
  /** Frozen formatted `id · effort` label (backward-compatible display fallback). */
  readonly model: string
  readonly provider?: string
  readonly modelId?: string
  readonly effort?: string
  readonly summary: string
  readonly phase: RoleActivity | null
  readonly phaseSteps: number | null
}

export type OrchestratorCardEntry = OrchestratorPhaseCardEntry | OrchestratorFinalCardEntry

export interface OrchestratorState {
  readonly seen: boolean
  readonly role: OrchestratorRole | null
  readonly reason: OrchestratorReason
  readonly plan: string | null
  readonly planTruncated: boolean
  readonly notes: string | null
  readonly reviewRound: number
  readonly prev: OrchestratorRole | null
  readonly selection: RoleSelection | null
  readonly running: boolean
  readonly switches: number
  readonly executorSteps: number
  readonly turnSteps: number
  readonly sessionSteps: number
  readonly consecutiveFailures: number
  readonly activity: RoleActivity
  readonly phase: RoleActivity
  readonly sessionActivity: RoleActivity
  readonly sessionTodos: readonly PhaseTodoItem[]
  readonly timelinePlanTreeId: string | null
  readonly timelineActiveTreeId: string | null
  readonly timeline: PhaseTimelineSnapshot | null
  readonly activeCard: PhaseCardSnapshot | null
  readonly history: readonly RoleTransition[]
  readonly cards: readonly OrchestratorCardEntry[]
}

export interface OrchestratorApplyResult {
  readonly openedCard?: OrchestratorPhaseCardEntry
  readonly openedFinalCard?: OrchestratorFinalCardEntry
  readonly updatedCards: readonly OrchestratorCardEntry[]
  readonly changed: boolean
}

export type DockTaskBadge =
  | {
      kind: 'timeline'
      state: 'done' | 'live' | 'plan'
      progress: number
      done: number
      total: number
      paused: number
      blocked: number
    }
  | { kind: 'tasks'; state: 'done' | 'live' | 'plan'; done: number; total: number }
  | { kind: 'plan'; state: 'done' | 'live' | 'plan'; phase: 'done' | 'reviewing' | 'ready' | 'planning' | 'pending' }

const NON_FAILURE_ERRORS: ReadonlySet<string> = new Set([
  'UserQuestionError',
  'ApprovalError',
  'FS_SANDBOX_DENIED',
  'ASK_CANCELLED',
  'ABORTED',
  'ABORTED_BEFORE_DISPATCH',
  'TOOL_OUTCOME_UNKNOWN',
  'TOOL_NOT_STARTED',
  'CANCELLED',
  'AbortError',
])

const EXIT_TEXT = /\[(?:exit code|Command finished with exit code):?\s*(-?\d+)\]/g

export function emptyRoleActivity(): RoleActivity {
  return { toolCalls: 0, toolFailures: 0, reasoningBlocks: 0, byTool: {} }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function capSingleLine(raw: unknown, limit = TOOL_CONTENT_MAX_CHARS): string {
  if (typeof raw !== 'string') return ''
  const oneLine = raw.replace(/\s+/g, ' ').trim()
  if (oneLine.length <= limit) return oneLine
  return `${oneLine.slice(0, limit - 1)}…`
}

function capReplyText(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.length <= REPLY_MAX_CHARS) return trimmed
  return `${trimmed.slice(0, REPLY_MAX_CHARS - 1)}…`
}

function parseJsonObject(raw: unknown): Record<string, unknown> | undefined {
  if (typeof raw !== 'string') return undefined
  try {
    const parsed: unknown = JSON.parse(raw)
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function parseRoleValue(raw: unknown): OrchestratorRole | null | undefined {
  if (raw === null) return null
  if (raw === 'planner' || raw === 'executor') return raw
  return undefined
}

function parseSelection(raw: unknown): RoleSelection | null | undefined {
  if (raw === null) return null
  if (!isRecord(raw)) return undefined
  if (typeof raw.provider !== 'string' || typeof raw.model !== 'string') return undefined
  if (raw.reasoningEffort !== undefined && typeof raw.reasoningEffort !== 'string') return undefined
  return {
    provider: raw.provider,
    model: raw.model,
    ...(typeof raw.reasoningEffort === 'string' && raw.reasoningEffort !== ''
      ? { reasoningEffort: raw.reasoningEffort }
      : {}),
  }
}

function parseActivity(raw: unknown): RoleActivity | undefined {
  if (!isRecord(raw)) return undefined
  const toolCalls = raw.toolCalls
  const toolFailures = raw.toolFailures
  const reasoningBlocks = raw.reasoningBlocks
  if (
    typeof toolCalls !== 'number' || !Number.isInteger(toolCalls) || toolCalls < 0
    || typeof toolFailures !== 'number' || !Number.isInteger(toolFailures) || toolFailures < 0
    || typeof reasoningBlocks !== 'number' || !Number.isInteger(reasoningBlocks) || reasoningBlocks < 0
  ) {
    return undefined
  }
  const byTool: Record<string, number> = {}
  if (isRecord(raw.byTool)) {
    for (const [key, value] of Object.entries(raw.byTool)) {
      if (typeof value === 'number' && Number.isInteger(value) && value >= 0) {
        byTool[key] = value
      }
    }
  }
  return { toolCalls, toolFailures, reasoningBlocks, byTool }
}

export function normalizePhaseCard(raw: unknown): PhaseCardSnapshot | undefined {
  if (!isRecord(raw)) return undefined
  if (raw.role !== 'planner' && raw.role !== 'executor') return undefined
  if (typeof raw.openSeq !== 'number' || !Number.isFinite(raw.openSeq)) return undefined
  const startedAt = typeof raw.startedAt === 'number' && Number.isFinite(raw.startedAt) ? raw.startedAt : 0

  let latestTool: PhaseToolCall | null = null
  if (isRecord(raw.latestTool) && typeof raw.latestTool.name === 'string' && raw.latestTool.name !== '') {
    latestTool = {
      callId: typeof raw.latestTool.callId === 'string' ? raw.latestTool.callId : '',
      name: raw.latestTool.name,
      content: typeof raw.latestTool.content === 'string' ? raw.latestTool.content : '',
      status: raw.latestTool.status === 'done' || raw.latestTool.status === 'error'
        ? raw.latestTool.status
        : 'running',
    }
  }

  const asks: PhaseAskBatch[] = []
  if (Array.isArray(raw.asks)) {
    for (const batch of raw.asks) {
      if (!isRecord(batch) || !Array.isArray(batch.items)) continue
      const items: PhaseAskItem[] = []
      for (const item of batch.items) {
        if (!isRecord(item) || typeof item.question !== 'string') continue
        items.push({
          id: typeof item.id === 'string' ? item.id : item.question,
          question: item.question,
          answer: typeof item.answer === 'string' ? item.answer : null,
          status: item.status === 'answered' || item.status === 'cancelled' || item.status === 'error'
            ? item.status
            : 'pending',
        })
      }
      if (items.length > 0) {
        asks.push({
          callId: typeof batch.callId === 'string' ? batch.callId : '',
          items,
        })
      }
    }
  }

  const todos: PhaseTodoItem[] = []
  if (Array.isArray(raw.todos)) {
    for (const item of raw.todos) {
      if (!isRecord(item) || typeof item.text !== 'string' || item.text === '') continue
      todos.push({
        no: typeof item.no === 'number' && Number.isInteger(item.no) && item.no > 0
          ? item.no
          : todos.length + 1,
        text: item.text,
        status: item.status === 'completed' || item.status === 'in_progress'
          ? item.status
          : 'pending',
      })
    }
  }

  const replies: PhaseReply[] = []
  if (Array.isArray(raw.replies)) {
    for (const reply of raw.replies) {
      if (!isRecord(reply) || typeof reply.text !== 'string' || reply.text === '') continue
      replies.push({
        seq: typeof reply.seq === 'number' && Number.isFinite(reply.seq) ? reply.seq : replies.length,
        text: capReplyText(reply.text),
      })
    }
    // The same bounds the local fold applies. A plugin-supplied `closedCard`
    // replaces the folded card wholesale, so without this the card could carry
    // unbounded reply text / count and the card's Markdown cache (cap
    // PHASE_REPLIES_CAP) would thrash — every frame re-parsing every reply.
    if (replies.length > PHASE_REPLIES_CAP) replies.splice(0, replies.length - PHASE_REPLIES_CAP)
  }

  const timeline = normalizeTimelineSnapshot(raw.timeline)

  return {
    openSeq: raw.openSeq,
    role: raw.role,
    startedAt,
    latestTool,
    asks,
    todos,
    ...(timeline !== undefined ? { timeline } : {}),
    replies,
  }
}

function normalizeTimelineSnapshot(raw: unknown): PhaseTimelineSnapshot | undefined {
  if (!isRecord(raw) || typeof raw.treeId !== 'string' || typeof raw.title !== 'string') return undefined
  if (!Array.isArray(raw.tasks)) return undefined
  const tasks: PhaseTimelineTask[] = []
  for (const item of raw.tasks) {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.title !== 'string') continue
    const status = typeof item.status === 'string' && TIMELINE_STATUSES.has(item.status)
      ? item.status as TimelineTaskStatus
      : 'pending'
    const progress = typeof item.progress === 'number' && Number.isFinite(item.progress)
      ? Math.max(0, Math.min(1, item.progress))
      : 0
    const depth = typeof item.depth === 'number' && Number.isInteger(item.depth) && item.depth >= 0
      ? item.depth
      : 0
    const prio = typeof item.priority === 'string' && TIMELINE_PRIORITIES.has(item.priority)
      ? item.priority as TimelinePriority
      : undefined
    const note = typeof item.note === 'string' && item.note.trim() !== '' ? item.note.trim() : undefined
    tasks.push({
      id: item.id,
      title: item.title,
      status,
      progress,
      depth,
      isGroup: item.isGroup === true,
      ...(note !== undefined ? { note } : {}),
      ...(prio !== undefined ? { priority: prio } : {}),
    })
  }
  const countsObj = isRecord(raw.counts) ? raw.counts : undefined
  const done = typeof raw.done === 'number' && Number.isFinite(raw.done)
    ? raw.done
    : (typeof countsObj?.done === 'number' ? countsObj.done : 0)
  const total = typeof raw.total === 'number' && Number.isFinite(raw.total)
    ? raw.total
    : (typeof countsObj?.total === 'number' ? countsObj.total : 0)
  const active = typeof raw.active === 'number' && Number.isFinite(raw.active)
    ? raw.active
    : (typeof countsObj?.active === 'number' ? countsObj.active : 0)
  const paused = typeof raw.paused === 'number' && Number.isFinite(raw.paused)
    ? raw.paused
    : (typeof countsObj?.paused === 'number' ? countsObj.paused : 0)
  const blocked = typeof raw.blocked === 'number' && Number.isFinite(raw.blocked)
    ? raw.blocked
    : (typeof countsObj?.blocked === 'number' ? countsObj.blocked : 0)
  const progress = typeof raw.progress === 'number' && Number.isFinite(raw.progress)
    ? Math.max(0, Math.min(1, raw.progress))
    : 0
  return {
    treeId: raw.treeId,
    title: raw.title,
    progress,
    done,
    total,
    active,
    paused,
    blocked,
    tasks,
  }
}

function parseTimelineTreeSummary(raw: unknown): TimelineTreeSummary | undefined {
  if (!isRecord(raw) || typeof raw.id !== 'string' || raw.id === '' || typeof raw.title !== 'string') return undefined
  const tasks: TimelineTreeTaskSummary[] = []
  const seen = new Set<string>()
  for (const item of Array.isArray(raw.tasks) ? raw.tasks : []) {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.title !== 'string' || seen.has(item.id)) continue
    seen.add(item.id)
    const status = typeof item.status === 'string' && TIMELINE_STATUSES.has(item.status)
      ? item.status as TimelineTaskStatus
      : 'pending'
    const doneRaw = Array.isArray(item.done) && item.done.length === 2
      ? item.done
      : [status === 'done' ? 1 : 0, 1]
    const total = Math.max(1, Number(doneRaw[1]) || 1)
    const completed = Math.max(0, Math.min(total, Number(doneRaw[0]) || 0))
    const prio = typeof item.priority === 'string' && TIMELINE_PRIORITIES.has(item.priority)
      ? item.priority as TimelinePriority
      : null
    tasks.push({
      id: item.id,
      parent: typeof item.parent === 'string' && item.parent !== '' ? item.parent : null,
      title: item.title,
      status,
      done: [completed, total],
      timeShare: typeof item.timeShare === 'number' && item.timeShare > 0 ? item.timeShare : 1,
      priority: prio,
      note: typeof item.note === 'string' ? item.note : '',
    })
  }
  return { id: raw.id, title: raw.title, tasks }
}

export function measureTimelineTree(tree: TimelineTreeSummary): PhaseTimelineSnapshot {
  const activeNodes = tree.tasks.filter(t => t.status !== 'retired')
  const byId = new Map(activeNodes.map(t => [t.id, t]))
  const children = new Map<string | null, TimelineTreeTaskSummary[]>()
  for (const t of activeNodes) {
    const p = t.parent !== null && byId.has(t.parent) ? t.parent : null
    const list = children.get(p)
    if (list === undefined) children.set(p, [t])
    else list.push(t)
  }
  const prioCache = new Map<string, TimelinePriority | null>()
  const prioOf = (t: TimelineTreeTaskSummary, seen = new Set<string>()): TimelinePriority | null => {
    if (prioCache.has(t.id)) return prioCache.get(t.id)!
    if (seen.has(t.id)) return t.priority
    seen.add(t.id)
    const p = t.parent !== null ? byId.get(t.parent) : undefined
    const v = t.priority ?? (p !== undefined ? prioOf(p, seen) : null)
    prioCache.set(t.id, v)
    return v
  }
  const measured = new Map<string | null, { progress: number; status: TimelineTaskStatus }>()
  const counts = { done: 0, active: 0, paused: 0, blocked: 0, total: 0 }
  const visit = (id: string | null): { progress: number; status: TimelineTaskStatus } => {
    const rows = children.get(id)
    if (rows === undefined || rows.length === 0) {
      if (id === null) return { progress: 0, status: 'pending' }
      const leaf = byId.get(id)!
      return { progress: leaf.status === 'done' ? 1 : leaf.done[0] / leaf.done[1], status: leaf.status }
    }
    const vals = rows.map(r => {
      const value = visit(r.id)
      measured.set(r.id, value)
      return { task: r, value }
    })
    const largest = Math.max(...vals.map(v => v.task.timeShare))
    const totalW = vals.reduce((s, v) => s + v.task.timeShare / largest, 0)
    const sts = vals.map(v => v.value.status)
    const status: TimelineTaskStatus = sts.every(s => s === 'done')
      ? 'done'
      : sts.includes('active')
        ? 'active'
        : sts.includes('blocked')
          ? 'blocked'
          : sts.includes('paused')
            ? 'paused'
            : 'pending'
    const weighted = totalW > 0
      ? vals.reduce((s, v) => s + (v.task.timeShare / largest) * v.value.progress, 0) / totalW
      : 0
    const res = { progress: status === 'done' ? 1 : Math.min(0.9999, Math.max(0, weighted)), status }
    measured.set(id, res)
    return res
  }
  const root = visit(null)
  const flattened: PhaseTimelineTask[] = []
  const emit = (parentKey: string | null, depth: number): void => {
    for (const t of children.get(parentKey) ?? []) {
      const kids = children.get(t.id)
      const isGroup = kids !== undefined && kids.length > 0
      const m = measured.get(t.id) ?? {
        progress: t.status === 'done' ? 1 : t.done[0] / t.done[1],
        status: t.status,
      }
      if (!isGroup) {
        counts.total += 1
        if (m.status === 'done') counts.done += 1
        else if (m.status === 'active') counts.active += 1
        else if (m.status === 'paused') counts.paused += 1
        else if (m.status === 'blocked') counts.blocked += 1
      }
      const prio = prioOf(t)
      const note = t.note.trim()
      flattened.push({
        id: t.id,
        title: t.title,
        status: m.status,
        progress: m.progress,
        depth,
        isGroup,
        ...(note !== '' ? { note } : {}),
        ...(prio !== null ? { priority: prio } : {}),
      })
      if (isGroup) emit(t.id, depth + 1)
    }
  }
  emit(null, 0)
  return {
    treeId: tree.id,
    title: tree.title,
    progress: root.progress,
    done: counts.done,
    total: counts.total,
    active: counts.active,
    paused: counts.paused,
    blocked: counts.blocked,
    tasks: flattened,
  }
}

/** Validate a `plugin:dsh-orchestrator/role` event payload structurally. */
export function parseRoleRecord(event: SessionEvent): RoleRecordPayload | undefined {
  if ((event.type as string) !== ORCHESTRATOR_ROLE_RECORD) return undefined
  if (event.ignorable !== true) return undefined
  const data: unknown = event.data
  if (!isRecord(data)) return undefined
  const role = parseRoleValue(data.role)
  const prev = parseRoleValue(data.prev)
  const selection = parseSelection(data.selection)
  if (role === undefined || prev === undefined || selection === undefined) return undefined
  if (typeof data.reason !== 'string' || !ROLE_REASONS.has(data.reason)) return undefined
  if (data.plan !== null && typeof data.plan !== 'string') return undefined
  if (data.notes !== null && typeof data.notes !== 'string') return undefined
  if (typeof data.reviewRound !== 'number' || !Number.isInteger(data.reviewRound) || data.reviewRound < 0) {
    return undefined
  }

  const phase = data.phase === undefined ? undefined : parseActivity(data.phase)
  const closedCard = data.closedCard === undefined ? undefined : normalizePhaseCard(data.closedCard)
  const phaseSteps = typeof data.phaseSteps === 'number' && Number.isInteger(data.phaseSteps) && data.phaseSteps >= 0
    ? data.phaseSteps
    : undefined

  return {
    role,
    reason: data.reason as OrchestratorReason,
    plan: data.plan,
    ...(typeof data.planTruncated === 'boolean' ? { planTruncated: data.planTruncated } : {}),
    notes: data.notes,
    reviewRound: data.reviewRound,
    prev,
    selection,
    ...(phase !== undefined ? { phase } : {}),
    ...(phaseSteps !== undefined ? { phaseSteps } : {}),
    ...(typeof data.summary === 'string' ? { summary: data.summary } : {}),
    ...(closedCard !== undefined ? { closedCard } : {}),
  }
}

/** Validate a `plugin:dsh-orchestrator/phase` event payload structurally. */
export function parsePhaseRecord(event: SessionEvent): PhaseSealPayload | undefined {
  if ((event.type as string) !== ORCHESTRATOR_PHASE_RECORD) return undefined
  if (event.ignorable !== true) return undefined
  const data: unknown = event.data
  if (!isRecord(data)) return undefined
  if (typeof data.openSeq !== 'number' || !Number.isFinite(data.openSeq)) return undefined
  const card = normalizePhaseCard(data.card)
  if (card === undefined) return undefined
  return { openSeq: data.openSeq, card }
}

/** Parse numbered `## Steps` items out of a plan markdown document. */
export function planTodosOf(plan: string | null): PhaseTodoItem[] {
  if (typeof plan !== 'string' || plan === '') return []
  const out: PhaseTodoItem[] = []
  let inSteps = false
  let fenced = false
  for (const line of plan.split('\n')) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      fenced = !fenced
      continue
    }
    if (fenced) continue
    if (/^#{2,3}\s+(?:steps\b|.*步骤)/i.test(line)) {
      inSteps = true
      continue
    }
    if (inSteps && /^#{2,3}\s/.test(line)) {
      inSteps = false
      continue
    }
    if (!inSteps) continue
    const match = /^(\d+)[.)]\s+(.+)$/.exec(line)
    if (match) {
      out.push({ no: parseInt(match[1], 10), text: match[2].trim(), status: 'pending' })
    }
  }
  return out
}

/**
 * Format `model · effort` (or `model` / `''`) from a role selection.
 * `displayName` is the catalog display name when known; empty/unknown falls
 * back to the frozen id in `selection.model`. The underlying selection is
 * never rewritten — cards replay the frozen id and re-resolve the name at
 * render time.
 */
export function selectionModelLabel(
  selection: RoleSelection | null | undefined,
  displayName?: string,
): string {
  if (selection === null || selection === undefined) return ''
  if (selection.model === '') return ''
  const model = displayName !== undefined && displayName !== '' ? displayName : selection.model
  return selection.reasoningEffort !== undefined && selection.reasoningEffort !== ''
    ? `${model} · ${selection.reasoningEffort}`
    : model
}

/** Flatten markdown into one plain-text line for compact reply previews. */
export function stripMarkdownLine(text: string): string {
  if (text === '') return ''
  return text
    .replace(/```[^\n]*\n?/g, ' ')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>+\s?|(?:[-*+]|\d+\.)\s+)/gm, '')
    .replace(/^\s*\[[ xX]\]\s+/gm, '')
    .replace(/(\*\*|~~)([\s\S]*?)\1/g, '$2')
    .replace(/(^|\s)__([^_\n]+?)__(?=\s|$|[.,;:!?)])/g, '$1$2')
    .replace(/(^|\s)([*_])([^*\n_]+?)\2(?=\s|$|[.,;:!?)])/g, '$1$3')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Produce a compact single-line summary of one tool call's arguments. */
export function summarizeToolCall(name: string, argsRaw: string): string {
  const obj = parseJsonObject(argsRaw)
  if (obj === undefined) return capSingleLine(argsRaw)
  const str = (key: string): string | undefined => {
    const v = obj[key]
    return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined
  }
  if (name === 'ask_user_question' && Array.isArray(obj.questions)) {
    const first = obj.questions[0] as { question?: unknown } | undefined
    const q = typeof first?.question === 'string' ? first.question : ''
    const noun = obj.questions.length === 1 ? 'question' : 'questions'
    return capSingleLine(`${obj.questions.length} ${noun}${q === '' ? '' : `: ${q}`}`)
  }
  if (name === 'todo_write' && Array.isArray(obj.todos)) {
    const active = obj.todos.find(
      (item): item is { content?: unknown; status?: unknown } =>
        isRecord(item) && item.status === 'in_progress',
    )
    const label = typeof active?.content === 'string' ? active.content : ''
    return capSingleLine(`${obj.todos.length} todos${label === '' ? '' : ` · ${label}`}`)
  }
  if (name === 'timeline_tree') {
    const action = str('action') ?? str('op') ?? 'tree'
    const title = str('title') ?? str('treeId') ?? ''
    return capSingleLine(title === '' ? action : `${action}: ${title}`)
  }
  if (name === 'timeline_tasks') {
    const count = Array.isArray(obj.updates) ? obj.updates.length : Array.isArray(obj.tasks) ? obj.tasks.length : 0
    const status = str('status')
    const id = str('id') ?? str('taskId')
    if (id !== undefined) return capSingleLine(status !== undefined ? `${id} → ${status}` : id)
    return capSingleLine(count > 0 ? `${count} tasks` : 'update tasks')
  }
  if (name === 'timeline_pull' || name === 'timeline_read' || name === 'timeline_reply') {
    const target = str('treeId') ?? str('title') ?? str('summary') ?? str('text')
    return capSingleLine(target ?? name)
  }
  if (name === 'orchestrator_handoff') {
    const plan = str('plan') ?? ''
    const heading = plan.split('\n').find(line => /^#\s+\S/.test(line)) ?? plan
    const notes = str('notes')
    return capSingleLine(notes === undefined ? heading : `${heading} (${notes})`)
  }
  for (const key of ['command', 'CommandLine', 'file_path', 'Path', 'path', 'pattern', 'query', 'url', 'subcommands', 'name']) {
    const value = str(key)
    if (value !== undefined) return capSingleLine(value)
  }
  if (Array.isArray(obj.argv) && obj.argv.every(x => typeof x === 'string')) {
    return capSingleLine(obj.argv.join(' '))
  }
  for (const value of Object.values(obj)) {
    if (typeof value === 'string' && value.trim() !== '') return capSingleLine(value)
  }
  return capSingleLine(argsRaw)
}

/** Derive the dock's task/plan progress badge from folded state. */
export function dockTaskBadgeOf(state: OrchestratorState, isRunning: boolean): DockTaskBadge {
  if (state.timeline !== null && state.timeline.total > 0) {
    const { progress, done, total, paused, blocked } = state.timeline
    return {
      kind: 'timeline',
      state: done === total ? 'done' : isRunning ? 'live' : 'plan',
      progress,
      done,
      total,
      paused,
      blocked,
    }
  }
  if (state.sessionTodos.length > 0) {
    const done = state.sessionTodos.filter(item => item.status === 'completed').length
    const total = state.sessionTodos.length
    return {
      kind: 'tasks',
      state: done === total ? 'done' : isRunning ? 'live' : 'plan',
      done,
      total,
    }
  }
  const hasPlan = state.plan !== null && state.plan !== ''
  if (hasPlan) {
    if (state.reason === 'review' || state.reason === 'progress' || state.reason === 'tool-failures') {
      return { kind: 'plan', state: isRunning ? 'live' : 'plan', phase: 'reviewing' }
    }
    if (state.reason === 'done') return { kind: 'plan', state: 'done', phase: 'done' }
    return { kind: 'plan', state: isRunning ? 'live' : 'plan', phase: 'ready' }
  }
  if (isRunning) return { kind: 'plan', state: 'live', phase: 'planning' }
  if (state.reason === 'done') return { kind: 'plan', state: 'done', phase: 'done' }
  return { kind: 'plan', state: 'plan', phase: 'pending' }
}

/** Sort tool call entries busiest-first, then alphabetically by name. */
export function sortedToolPairs(activity: RoleActivity): Array<[string, number]> {
  return Object.entries(activity.byTool).sort((left, right) => {
    if (right[1] !== left[1]) return right[1] - left[1]
    return left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0
  })
}

function isAppendOp(event: SessionEvent): boolean {
  const op: unknown = event.surfaceOp
  if (op === undefined || op === null) return true
  return op === 'append'
}

function resultText(content: unknown): string {
  if (!Array.isArray(content)) return ''
  let text = ''
  for (const block of content) {
    if (isRecord(block) && block.type === 'text') {
      text += `${typeof block.text === 'string' ? block.text : ''}\n`
    }
  }
  return text
}

function isExecutorFailure(event: SessionEvent & { type: 'tool/result' }, bashCallIds: readonly string[]): boolean {
  if (event.surfaceOp !== 'append') return false
  const { message, error } = event.data
  if (message.isError === true) {
    if (error !== undefined && (NON_FAILURE_ERRORS.has(error.name) || NON_FAILURE_ERRORS.has(error.code))) {
      return false
    }
    return true
  }
  const sourceCallId = (message as { source?: { callId?: unknown }; toolCallId?: unknown }).source?.callId
    ?? (message as { toolCallId?: unknown }).toolCallId
  if (typeof sourceCallId !== 'string' || !bashCallIds.includes(sourceCallId)) return false
  const matches = [...resultText(message.content).matchAll(EXIT_TEXT)]
  const last = matches.at(-1)
  return last !== undefined && Number(last[1]) !== 0
}

function reasoningBlocksOf(event: SessionEvent & { type: 'assistant/message' }): number {
  const content: unknown = (event.data as { message?: { content?: unknown } } | undefined)?.message?.content
  if (!Array.isArray(content)) return 0
  let count = 0
  for (const block of content) {
    if (isRecord(block) && block.type === 'reasoning') count += 1
  }
  return count
}

function assistantTextOf(event: SessionEvent & { type: 'assistant/message' }): string {
  const content: unknown = (event.data as { message?: { content?: unknown } } | undefined)?.message?.content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (isRecord(block) && block.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '') {
      parts.push(block.text.trim())
    }
  }
  return parts.join('\n\n')
}

function parseTodoItems(raw: unknown): PhaseTodoItem[] | null {
  if (!Array.isArray(raw)) return null
  const out: PhaseTodoItem[] = []
  for (const item of raw) {
    if (!isRecord(item)) return null
    const content = item.content
    const status = item.status
    if (typeof content !== 'string') return null
    if (status !== 'pending' && status !== 'in_progress' && status !== 'completed') return null
    out.push({ no: out.length + 1, text: content, status })
  }
  return out
}

function parseAskQuestions(argsRaw: string): PhaseAskItem[] | null {
  const obj = parseJsonObject(argsRaw)
  if (obj === undefined || !Array.isArray(obj.questions) || obj.questions.length === 0) return null
  const items: PhaseAskItem[] = []
  for (const q of obj.questions) {
    if (!isRecord(q)) continue
    if (typeof q.id !== 'string' || typeof q.question !== 'string') continue
    items.push({ id: q.id, question: q.question, answer: null, status: 'pending' })
  }
  return items.length > 0 ? items : null
}

function answerMapOf(raw: unknown): Map<string, string> | null {
  if (!Array.isArray(raw)) return null
  const map = new Map<string, string>()
  for (const entry of raw) {
    if (!isRecord(entry) || typeof entry.id !== 'string') continue
    const customText = typeof entry.custom === 'string' && entry.custom.trim() !== '' ? entry.custom.trim() : ''
    const selectedList = Array.isArray(entry.selected)
      ? entry.selected.filter((s): s is string => typeof s === 'string' && s.trim() !== '')
      : []
    map.set(entry.id, customText !== '' ? customText : selectedList.join(', '))
  }
  return map
}

function applyAnswersToBatch(batch: PhaseAskBatch, answers: Map<string, string>): PhaseAskBatch {
  return {
    ...batch,
    items: batch.items.map(item => {
      const val = answers.get(item.id)
      if (val === undefined) return item
      return {
        ...item,
        answer: val === '' ? null : val,
        status: val === '' ? 'cancelled' : 'answered',
      }
    }),
  }
}

function activateFirstPendingTodo(todos: readonly PhaseTodoItem[]): PhaseTodoItem[] {
  if (todos.length === 0 || !todos.every(t => t.status === 'pending')) return [...todos]
  return todos.map((item, idx) => (idx === 0 ? { ...item, status: 'in_progress' } : item))
}

function addToolCall(activity: RoleActivity, name: string): RoleActivity {
  const key = name === '' ? 'unknown' : name
  return {
    ...activity,
    toolCalls: activity.toolCalls + 1,
    byTool: { ...activity.byTool, [key]: (activity.byTool[key] ?? 0) + 1 },
  }
}

function bumpFailure(activity: RoleActivity): RoleActivity {
  return { ...activity, toolFailures: activity.toolFailures + 1 }
}

function bumpReasoning(activity: RoleActivity, blocks: number): RoleActivity {
  return { ...activity, reasoningBlocks: activity.reasoningBlocks + blocks }
}

function createInitialState(): OrchestratorState {
  return {
    seen: false,
    role: null,
    reason: 'off',
    plan: null,
    planTruncated: false,
    notes: null,
    reviewRound: 0,
    prev: null,
    selection: null,
    running: false,
    switches: 0,
    executorSteps: 0,
    turnSteps: 0,
    sessionSteps: 0,
    consecutiveFailures: 0,
    activity: emptyRoleActivity(),
    phase: emptyRoleActivity(),
    sessionActivity: emptyRoleActivity(),
    sessionTodos: [],
    timelinePlanTreeId: null,
    timelineActiveTreeId: null,
    timeline: null,
    activeCard: null,
    history: [],
    cards: [],
  }
}

/**
 * Stateful O(event) incremental fold matching `@aiwayds/dsh-orchestrator`'s
 * projection and client timeline definitions.
 */
export class OrchestratorStateFold {
  private state: OrchestratorState = createInitialState()
  private bashCallIds: string[] = []
  private cards: OrchestratorCardEntry[] = []
  private openPhase: OrchestratorPhaseCardEntry | undefined
  private timelineTrees: Map<string, TimelineTreeSummary> = new Map()
  private timelinePreparedImport: { callId: string; tree: TimelineTreeSummary } | null = null
  /** Set when an `assistant/message` was absorbed by an active phase card. */
  private mutedLastAssistant = false

  reset(): void {
    this.state = createInitialState()
    this.bashCallIds = []
    this.cards = []
    this.openPhase = undefined
    this.timelineTrees.clear()
    this.timelinePreparedImport = null
    this.mutedLastAssistant = false
  }

  getState(): OrchestratorState {
    return this.state
  }

  isActive(): boolean {
    return this.state.role !== null
  }

  hasInspectorData(): boolean {
    return this.state.role !== null
      || this.cards.length > 0
      || this.state.history.length > 0
      || this.state.plan !== null
  }

  /** Whether the just-applied `assistant/message` belongs to an orchestrator phase. */
  wasLastAssistantMuted(): boolean {
    return this.mutedLastAssistant
  }

  /** Feed a live `text-delta` streaming line preview into the open phase card. */
  applyStreamDelta(chunk: { type: string; text?: string }): OrchestratorPhaseCardEntry | undefined {
    if (this.state.role === null || this.openPhase === undefined) return undefined
    if (chunk.type !== 'text-delta' || (chunk.text ?? '') === '') return undefined
    const nextRaw = `${this.openPhase.streamPreview ?? ''}${chunk.text ?? ''}`
    const lines = nextRaw.split('\n')
    let last = ''
    for (let i = lines.length - 1; i >= 0; i--) {
      const candidate = lines[i].trim()
      if (candidate !== '') {
        last = candidate
        break
      }
    }
    this.openPhase.streamPreview = last.slice(-240)
    return this.openPhase
  }

  apply(event: SessionEvent): OrchestratorApplyResult {
    this.mutedLastAssistant = false
    const updatedCards: OrchestratorCardEntry[] = []

    const roleRecord = parseRoleRecord(event)
    if (roleRecord !== undefined) {
      return this.applyRoleRecord(event, roleRecord, updatedCards)
    }

    const phaseSeal = parsePhaseRecord(event)
    if (phaseSeal !== undefined) {
      return this.applyPhaseSeal(event, phaseSeal, updatedCards)
    }

    if ((event.type as string).startsWith('plugin:timeline/')) {
      return this.applyTimelineRecord(event, updatedCards)
    }

    if ((event.type as string) === 'todo/write') {
      if (this.state.role === null) return { updatedCards, changed: false }
      const nextTodos = parseTodoItems((event.data as { todos?: unknown } | undefined)?.todos)
      if (nextTodos === null) return { updatedCards, changed: false }
      const activeCard = this.state.activeCard !== null
        ? { ...this.state.activeCard, todos: nextTodos }
        : null
      const sessionTodos = this.state.role === 'executor' ? nextTodos : this.state.sessionTodos
      this.state = { ...this.state, sessionTodos, activeCard }
      if (this.openPhase !== undefined && activeCard !== null) {
        this.openPhase.card = activeCard
        updatedCards.push(this.openPhase)
      }
      return { updatedCards, changed: true }
    }

    switch (event.type) {
      case 'turn/start':
        if (this.state.running) return { updatedCards, changed: false }
        this.state = { ...this.state, running: true }
        return { updatedCards, changed: true }

      case 'turn/end':
        if (this.openPhase !== undefined && this.openPhase.streamPreview !== undefined) {
          this.openPhase.streamPreview = undefined
          updatedCards.push(this.openPhase)
        }
        if (!this.state.running) return { updatedCards, changed: updatedCards.length > 0 }
        this.state = { ...this.state, running: false }
        return { updatedCards, changed: true }

      case 'step/start': {
        if (this.state.role === null) return { updatedCards, changed: false }
        const sessionSteps = this.state.sessionSteps + 1
        const skipSyntheticTodo = this.state.timelinePlanTreeId !== null
        if (this.state.role !== 'executor') {
          const activeCard = this.state.activeCard !== null
            ? {
                ...this.state.activeCard,
                todos: skipSyntheticTodo
                  ? [...this.state.activeCard.todos]
                  : activateFirstPendingTodo(this.state.activeCard.todos),
              }
            : null
          this.state = { ...this.state, sessionSteps, activeCard }
          if (this.openPhase !== undefined && activeCard !== null) {
            this.openPhase.card = activeCard
            updatedCards.push(this.openPhase)
          }
          return { updatedCards, changed: true }
        }
        const sessionTodos = skipSyntheticTodo
          ? [...this.state.sessionTodos]
          : activateFirstPendingTodo(this.state.sessionTodos)
        const activeCard = this.state.activeCard !== null
          ? {
              ...this.state.activeCard,
              todos: skipSyntheticTodo
                ? [...this.state.activeCard.todos]
                : activateFirstPendingTodo(this.state.activeCard.todos),
            }
          : null
        this.bashCallIds = []
        this.state = {
          ...this.state,
          executorSteps: this.state.executorSteps + 1,
          turnSteps: this.state.turnSteps + 1,
          sessionSteps,
          sessionTodos,
          activeCard,
        }
        if (this.openPhase !== undefined && activeCard !== null) {
          this.openPhase.card = activeCard
          updatedCards.push(this.openPhase)
        }
        return { updatedCards, changed: true }
      }

      case 'tool/call': {
        if (this.state.role === null && !this.state.seen) {
          return { updatedCards, changed: false }
        }
        const append = isAppendOp(event)
        let activeCard = this.state.activeCard
        let sessionTodos = this.state.sessionTodos
        if (append) {
          const parsedTodoList = event.data.name === 'todo_write'
            ? (() => {
                const parsed = parseJsonObject(event.data.arguments)
                return parsed === undefined ? null : parseTodoItems(parsed.todos)
              })()
            : null
          if (parsedTodoList !== null && this.state.role === 'executor') {
            sessionTodos = parsedTodoList
          }
          if (activeCard !== null) {
            const callId = String(event.data.callId)
            const latestTool: PhaseToolCall = {
              callId,
              name: event.data.name,
              content: summarizeToolCall(event.data.name, event.data.arguments),
              status: 'running',
            }
            let asks = activeCard.asks
            if (event.data.name === 'ask_user_question' && !asks.some(batch => batch.callId === callId)) {
              const items = parseAskQuestions(event.data.arguments)
              if (items !== null) asks = [...asks, { callId, items }]
            }
            const todos = parsedTodoList !== null ? parsedTodoList : activeCard.todos
            activeCard = { ...activeCard, latestTool, asks, todos }
          }
        }
        if (this.state.role === 'executor' && event.data.name === 'bash') {
          this.bashCallIds = [...this.bashCallIds, String(event.data.callId)]
        }
        if (!append) return { updatedCards, changed: false }
        this.state = {
          ...this.state,
          activity: addToolCall(this.state.activity, event.data.name),
          sessionActivity: addToolCall(this.state.sessionActivity, event.data.name),
          phase: addToolCall(this.state.phase, event.data.name),
          sessionTodos,
          activeCard,
        }
        if (this.openPhase !== undefined && activeCard !== null) {
          this.openPhase.card = activeCard
          this.openPhase.streamPreview = undefined
          updatedCards.push(this.openPhase)
        }
        return { updatedCards, changed: true }
      }

      case 'tool/result': {
        if (this.state.role === null && !this.state.seen) {
          return { updatedCards, changed: false }
        }
        const append = isAppendOp(event)
        const failed = isExecutorFailure(event, this.bashCallIds)
        const isErr = failed || event.data.message.isError === true
        let activeCard = this.state.activeCard
        if (append && activeCard !== null) {
          const msg = event.data.message as { source?: { callId?: unknown }; toolCallId?: unknown; isError?: boolean; content?: unknown }
          const callId = String(msg.source?.callId ?? msg.toolCallId ?? '')
          let cardChanged = false
          let latestTool = activeCard.latestTool
          if (latestTool !== null && latestTool.callId === callId) {
            latestTool = { ...latestTool, status: isErr ? 'error' : 'done' }
            cardChanged = true
          }
          let asks = activeCard.asks
          const batchIdx = asks.findIndex(batch => batch.callId === callId)
          if (batchIdx !== -1) {
            const batch = asks[batchIdx]!
            const errCode = event.data.error?.code
            let nextBatch: PhaseAskBatch | undefined
            if (errCode === 'ASK_CANCELLED') {
              nextBatch = { ...batch, items: batch.items.map(it => ({ ...it, status: 'cancelled' })) }
            } else if (event.data.message.isError === true) {
              nextBatch = { ...batch, items: batch.items.map(it => ({ ...it, status: 'error' })) }
            } else {
              const parsed = parseJsonObject(resultText(event.data.message.content))
              if (parsed !== undefined && parsed.pending !== true) {
                const map = answerMapOf(parsed.answers)
                if (map !== null) nextBatch = applyAnswersToBatch(batch, map)
              }
            }
            if (nextBatch !== undefined) {
              asks = asks.map((b, i) => (i === batchIdx ? nextBatch : b))
              cardChanged = true
            }
          }
          if (cardChanged) activeCard = { ...activeCard, latestTool, asks }
        }
        if (event.surfaceOp !== 'append' || this.state.role !== 'executor') {
          if (!append) return { updatedCards, changed: false }
          if (!failed && activeCard === this.state.activeCard) return { updatedCards, changed: false }
          this.state = {
            ...this.state,
            activeCard,
            ...(failed ? {
              activity: bumpFailure(this.state.activity),
              sessionActivity: bumpFailure(this.state.sessionActivity),
              phase: bumpFailure(this.state.phase),
            } : {}),
          }
        } else {
          this.state = {
            ...this.state,
            activeCard,
            consecutiveFailures: failed ? this.state.consecutiveFailures + 1 : 0,
            ...(failed ? {
              activity: bumpFailure(this.state.activity),
              sessionActivity: bumpFailure(this.state.sessionActivity),
              phase: bumpFailure(this.state.phase),
            } : {}),
          }
        }
        if (this.openPhase !== undefined && activeCard !== null && activeCard !== this.openPhase.card) {
          this.openPhase.card = activeCard
          updatedCards.push(this.openPhase)
        }
        return { updatedCards, changed: true }
      }

      case 'user/message': {
        if (!isAppendOp(event) || this.state.activeCard === null || this.state.activeCard.asks.length === 0) {
          return { updatedCards, changed: false }
        }
        const data = event.data as { source?: { kind?: unknown; callId?: unknown }; content?: unknown } | undefined
        if (data?.source?.kind !== 'user-question-reply' || typeof data.source.callId !== 'string') {
          return { updatedCards, changed: false }
        }
        const batchIdx = this.state.activeCard.asks.findIndex(b => b.callId === data.source!.callId)
        if (batchIdx === -1) return { updatedCards, changed: false }
        const parsed = parseJsonObject(resultText(data.content))
        const map = parsed === undefined ? null : answerMapOf(parsed.answers)
        if (map === null) return { updatedCards, changed: false }
        const nextBatch = applyAnswersToBatch(this.state.activeCard.asks[batchIdx]!, map)
        const asks = this.state.activeCard.asks.map((b, i) => (i === batchIdx ? nextBatch : b))
        const activeCard = { ...this.state.activeCard, asks }
        this.state = { ...this.state, activeCard }
        if (this.openPhase !== undefined) {
          this.openPhase.card = activeCard
          updatedCards.push(this.openPhase)
        }
        return { updatedCards, changed: true }
      }

      case 'assistant/message': {
        if (this.state.role === null) return { updatedCards, changed: false }
        if (!isAppendOp(event)) return { updatedCards, changed: false }
        this.mutedLastAssistant = true
        const blocks = reasoningBlocksOf(event)
        const text = assistantTextOf(event)
        let activeCard = this.state.activeCard
        if (text !== '' && activeCard !== null) {
          const seq = Number(event.seq)
          if (!activeCard.replies.some(r => r.seq === seq)) {
            activeCard = {
              ...activeCard,
              replies: [...activeCard.replies, { seq, text: capReplyText(text) }].slice(-PHASE_REPLIES_CAP),
            }
          }
        }
        if (blocks === 0 && activeCard === this.state.activeCard) {
          if (this.openPhase !== undefined && this.openPhase.streamPreview !== undefined) {
            this.openPhase.streamPreview = undefined
            updatedCards.push(this.openPhase)
            return { updatedCards, changed: true }
          }
          return { updatedCards, changed: false }
        }
        this.state = {
          ...this.state,
          activeCard,
          ...(blocks === 0 ? {} : {
            activity: bumpReasoning(this.state.activity, blocks),
            sessionActivity: bumpReasoning(this.state.sessionActivity, blocks),
            phase: bumpReasoning(this.state.phase, blocks),
          }),
        }
        if (this.openPhase !== undefined && activeCard !== null) {
          this.openPhase.card = activeCard
          this.openPhase.streamPreview = undefined
          updatedCards.push(this.openPhase)
        }
        return { updatedCards, changed: true }
      }

      default:
        return { updatedCards, changed: false }
    }
  }

  private applyRoleRecord(
    event: SessionEvent,
    record: RoleRecordPayload,
    updatedCards: OrchestratorCardEntry[],
  ): OrchestratorApplyResult {
    const activating = record.role !== null && (record.reason === 'activate' || record.prev === null)
    const switched = record.prev !== null && record.role !== null && record.prev !== record.role
    const switches = activating ? 0 : this.state.switches + (switched ? 1 : 0)
    const history = [
      ...(activating ? [] : this.state.history),
      { role: record.role, reason: record.reason, at: event.time },
    ].slice(-HISTORY_CAP)
    const resetActivity = record.reason === 'user' || record.reason === 'activate' || record.reason === 'off'
    const sessionTodos = record.plan === null
      ? []
      : (record.role === 'executor' && (this.state.sessionTodos.length === 0 || record.plan !== this.state.plan))
        ? planTodosOf(record.plan)
        : this.state.sessionTodos
    const running = record.reason === 'done' || record.reason === 'off' ? false : this.state.running

    // Seal the previously open phase card in place when transitioning or finishing.
    if (this.openPhase !== undefined) {
      const targetSeq = record.closedCard?.openSeq
      if (targetSeq === undefined || this.openPhase.seq === targetSeq) {
        this.openPhase.closed = true
        this.openPhase.closeTime = event.time
        this.openPhase.closedReason = record.reason
        if (this.openPhase.role === 'planner' && record.reason === 'handoff') {
          this.openPhase.handoffPlan = record.plan ?? ''
          this.openPhase.handoffNotes = record.notes ?? ''
        }
        if (record.closedCard !== undefined) this.openPhase.card = record.closedCard
        if (record.phase !== undefined) this.openPhase.phase = record.phase
        if (record.phaseSteps !== undefined) this.openPhase.phaseSteps = record.phaseSteps
        this.openPhase.streamPreview = undefined
        updatedCards.push(this.openPhase)
        this.openPhase = undefined
      }
    }

    const timelinePlanTreeId = resetActivity ? null : this.state.timelinePlanTreeId
    const boundTree = timelinePlanTreeId !== null ? this.timelineTrees.get(timelinePlanTreeId) : undefined
    const timeline = boundTree !== undefined ? measureTimelineTree(boundTree) : null

    const activeCard: PhaseCardSnapshot | null = record.role === null || record.reason === 'done'
      ? null
      : {
          openSeq: Number(event.seq),
          role: record.role,
          startedAt: event.time,
          latestTool: null,
          asks: [],
          todos: record.role === 'executor' ? planTodosOf(record.plan) : [],
          ...(timeline !== null ? { timeline } : {}),
          replies: [],
        }

    let openedCard: OrchestratorPhaseCardEntry | undefined
    let openedFinalCard: OrchestratorFinalCardEntry | undefined

    if (record.role !== null && record.reason !== 'done' && activeCard !== null) {
      openedCard = {
        kind: 'phase',
        key: `phase:${Number(event.seq)}`,
        seq: Number(event.seq),
        time: event.time,
        closeTime: null,
        role: record.role,
        prev: record.prev ?? 'off',
        reason: record.reason,
        reviewRound: record.reviewRound,
        plan: record.plan ?? '',
        model: selectionModelLabel(record.selection),
        ...(record.selection !== null ? {
          provider: record.selection.provider,
          modelId: record.selection.model,
          ...(record.selection.reasoningEffort !== undefined && record.selection.reasoningEffort !== ''
            ? { effort: record.selection.reasoningEffort }
            : {}),
        } : {}),
        closed: false,
        closedReason: '',
        card: activeCard,
        phase: null,
        phaseSteps: null,
      }
      this.cards = [...this.cards, openedCard]
      this.openPhase = openedCard
    } else if (record.reason === 'done') {
      // The Final card owns the closing summary. A `done` record often carries
      // none (the plugin's summary comes from the last step's text, which a
      // `step/start` clears, and the abort path sends a fixed line), and the
      // phase card above is collapsed to previews — so backfill from the just
      // sealed planner card's final reply. Without this the turn's conclusion
      // would be visible NOWHERE (the transcript suppresses native assistant
      // bubbles while a card covers the run).
      const sealed = updatedCards[updatedCards.length - 1]
      const sealedLast = sealed?.kind === 'phase' ? sealed.card.replies.at(-1)?.text : undefined
      const summary = record.summary ?? ''
      const backfilled = summary.trim() !== '' || sealedLast === undefined
        ? summary
        : capReplyText(sealedLast)
      openedFinalCard = {
        kind: 'final',
        key: `final:${Number(event.seq)}`,
        seq: Number(event.seq),
        time: event.time,
        reason: 'done',
        reviewRound: record.reviewRound,
        model: selectionModelLabel(record.selection),
        ...(record.selection !== null ? {
          provider: record.selection.provider,
          modelId: record.selection.model,
          ...(record.selection.reasoningEffort !== undefined && record.selection.reasoningEffort !== ''
            ? { effort: record.selection.reasoningEffort }
            : {}),
        } : {}),
        summary: backfilled,
        phase: record.phase ?? null,
        phaseSteps: record.phaseSteps ?? null,
      }
      this.cards = [...this.cards, openedFinalCard]
    }

    this.bashCallIds = []
    this.state = {
      seen: true,
      role: record.role,
      reason: record.reason,
      plan: record.plan,
      planTruncated: record.planTruncated === true,
      notes: record.notes,
      reviewRound: record.reviewRound,
      prev: record.prev,
      selection: record.selection,
      running,
      switches,
      executorSteps: 0,
      turnSteps: resetActivity ? 0 : this.state.turnSteps,
      sessionSteps: this.state.sessionSteps,
      consecutiveFailures: 0,
      activity: resetActivity ? emptyRoleActivity() : this.state.activity,
      phase: emptyRoleActivity(),
      sessionActivity: this.state.sessionActivity,
      sessionTodos,
      timelinePlanTreeId,
      timelineActiveTreeId: this.state.timelineActiveTreeId,
      timeline,
      activeCard,
      history,
      cards: this.cards,
    }

    return {
      ...(openedCard !== undefined ? { openedCard } : {}),
      ...(openedFinalCard !== undefined ? { openedFinalCard } : {}),
      updatedCards,
      changed: true,
    }
  }

  private applyPhaseSeal(
    event: SessionEvent,
    seal: PhaseSealPayload,
    updatedCards: OrchestratorCardEntry[],
  ): OrchestratorApplyResult {
    if (this.openPhase !== undefined && this.openPhase.seq === seal.openSeq) {
      this.openPhase.closed = true
      this.openPhase.closeTime = event.time
      this.openPhase.closedReason = 'direct'
      this.openPhase.card = seal.card
      this.openPhase.streamPreview = undefined
      updatedCards.push(this.openPhase)
      this.openPhase = undefined
    } else {
      const existing = this.cards.find(
        (c): c is OrchestratorPhaseCardEntry => c.kind === 'phase' && c.seq === seal.openSeq,
      )
      if (existing !== undefined) {
        existing.closed = true
        existing.closeTime = event.time
        existing.closedReason = 'direct'
        existing.card = seal.card
        existing.streamPreview = undefined
        updatedCards.push(existing)
      }
    }
    if (this.state.activeCard !== null && this.state.activeCard.openSeq === seal.openSeq) {
      this.state = { ...this.state, activeCard: null }
    }
    return { updatedCards, changed: true }
  }

  private applyTimelineRecord(
    event: SessionEvent,
    updatedCards: OrchestratorCardEntry[],
  ): OrchestratorApplyResult {
    const rawData: unknown = event.data
    const data = isRecord(rawData) ? rawData : undefined
    if (data === undefined) return { updatedCards, changed: false }
    const type = event.type as string
    let touchedTreeId: string | null = null
    let timelineActiveTreeId = this.state.timelineActiveTreeId
    let timelinePlanTreeId = this.state.timelinePlanTreeId

    if (type === 'plugin:timeline/tree') {
      const tree = parseTimelineTreeSummary(data.tree)
      if (tree === undefined) return { updatedCards, changed: false }
      this.timelineTrees.set(tree.id, tree)
      timelineActiveTreeId = tree.id
      touchedTreeId = tree.id
    } else if (type === 'plugin:timeline/select') {
      const id = typeof data.treeId === 'string' ? data.treeId.trim() : ''
      if (id === '' || !this.timelineTrees.has(id)) return { updatedCards, changed: false }
      timelineActiveTreeId = id
      touchedTreeId = id
    } else if (type === 'plugin:timeline/import') {
      const tree = parseTimelineTreeSummary(data.tree)
      const callId = typeof data.callId === 'string' ? data.callId : ''
      if (tree === undefined) return { updatedCards, changed: false }
      if (data.prepared === true && callId !== '') {
        this.timelinePreparedImport = { callId, tree }
        return { updatedCards, changed: false }
      }
      if (!this.timelineTrees.has(tree.id)) this.timelineTrees.set(tree.id, tree)
      timelineActiveTreeId = tree.id
      touchedTreeId = tree.id
    } else if (type === 'plugin:timeline/import-ready') {
      const callId = typeof data.callId === 'string' ? data.callId : ''
      if (this.timelinePreparedImport === null || this.timelinePreparedImport.callId !== callId) {
        return { updatedCards, changed: false }
      }
      const tree = this.timelinePreparedImport.tree
      this.timelinePreparedImport = null
      if (!this.timelineTrees.has(tree.id)) this.timelineTrees.set(tree.id, tree)
      timelineActiveTreeId = tree.id
      touchedTreeId = tree.id
    } else if (type === 'plugin:timeline/remove') {
      const id = typeof data.treeId === 'string' ? data.treeId.trim() : ''
      if (!this.timelineTrees.delete(id)) return { updatedCards, changed: false }
      if (timelineActiveTreeId === id) {
        const keys = [...this.timelineTrees.keys()]
        timelineActiveTreeId = keys.at(-1) ?? null
      }
      if (timelinePlanTreeId === id) {
        timelinePlanTreeId = null
      }
    } else if (type === 'plugin:timeline/priority') {
      const treeId = typeof data.treeId === 'string' ? data.treeId.trim() : ''
      const taskId = typeof data.taskId === 'string' ? data.taskId.trim() : ''
      const tree = this.timelineTrees.get(treeId)
      if (tree === undefined || taskId === '') return { updatedCards, changed: false }
      const prio = typeof data.priority === 'string' && TIMELINE_PRIORITIES.has(data.priority)
        ? data.priority as TimelinePriority
        : null
      let found = false
      const tasks = tree.tasks.map(t => {
        if (t.id !== taskId) return t
        found = true
        return { ...t, priority: prio }
      })
      if (!found) return { updatedCards, changed: false }
      this.timelineTrees.set(treeId, { ...tree, tasks })
    } else {
      return { updatedCards, changed: false }
    }

    if (this.state.role !== null && touchedTreeId !== null) {
      timelinePlanTreeId = touchedTreeId
    }
    const boundTree = timelinePlanTreeId !== null ? this.timelineTrees.get(timelinePlanTreeId) : undefined
    const timeline = boundTree !== undefined ? measureTimelineTree(boundTree) : null
    let activeCard = this.state.activeCard
    if (activeCard !== null) {
      activeCard = { ...activeCard, timeline }
    }
    this.state = {
      ...this.state,
      timelinePlanTreeId,
      timelineActiveTreeId,
      timeline,
      activeCard,
    }
    if (this.openPhase !== undefined && activeCard !== null) {
      this.openPhase.card = activeCard
      updatedCards.push(this.openPhase)
    }
    return { updatedCards, changed: true }
  }
}
