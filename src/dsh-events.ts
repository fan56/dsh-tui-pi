/**
 * Local structural types for session events whose declaring packages
 * (`@deepseek-ai/dsh-tool-workflow`, `@deepseek-ai/dsh-subagent`,
 * `@deepseek-ai/dsh-llm-retry`) are not installed in this plugin. The TUI
 * receives these events on the `session/event` firehose regardless (the
 * firehose is not scope-filtered — see dsh-scope's generated subject
 * resolvers), so the bridge folds them through these minimal, dependency-free
 * shapes instead of importing the augmenting packages.
 *
 * `SessionEvent` is a closed discriminated union over the core event map, so
 * `switch (event.type)` falls through these types; the guards narrow them
 * explicitly.
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session'

// The declaring packages normally extend `SessionEventMap` with their event
// types via module augmentation, which is what makes `SessionEvent`'s
// discriminated union include them. Those packages are not installed in this
// plugin's type environment, so merge the four foreign event types into the
// core map ourselves — otherwise the guards below would narrow to `never`
// (the union has no member with these `type` literals) and every call site
// would see a dead branch. Adding members to the union is inert for
// `switch (event.type)` consumers: existing cases stay, unknown types fall to
// `default`.
// Augment the `/types` subpath (where SessionEventMap is declared), NOT the
// package root: both the rc and alpha host lines' own augmenting packages
// (dsh-tool-workflow, dsh-subagent, dsh-llm-retry) target
// '@deepseek-ai/dsh-session/types'. Augmenting the root left the map's own
// module un-extended on alpha, so every guard narrowed to `never`.
declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    'tool-workflow/agent-start': ToolWorkflowAgentStartData
    'tool-workflow/agent-end': ToolWorkflowAgentEndData
    'subagent/descriptor': SubagentDescriptorData
    'llm/retry': LlmRetryData
  }
}

/** `tool-workflow/agent-start`: one workflow member, after its child Session is published. */
export interface ToolWorkflowAgentStartData {
  readonly runId: string
  readonly seq: number
  readonly label: string
  readonly phase?: string
  readonly childId: string
}

/** `tool-workflow/agent-end`: one workflow member settlement. */
export interface ToolWorkflowAgentEndData {
  readonly runId: string
  readonly seq: number
  readonly outcome: 'completed' | 'failed' | 'cancelled'
}

/** `subagent/descriptor`: durable identity of a session-backed subagent child. */
export interface SubagentDescriptorData {
  readonly version: number
  readonly mode: 'one-shot' | 'continuable'
  readonly provider: string
  readonly label?: string
  /** Host descriptor v3 (continuable only): the declared child LLM provider. */
  readonly agentProvider?: string
  /** Host descriptor v3 (continuable only): the declared child model id. */
  readonly agentModel?: string
  /** Host descriptor v3 (continuable only): the declared child reasoning effort. */
  readonly agentReasoningEffort?: string
}

/**
 * The `provider/model` route a descriptor declares, when both halves are
 * present (continuable descriptors v3+; one-shot descriptors carry none —
 * their route comes from the child's `request/header`).
 */
export function descriptorModelRoute(data: SubagentDescriptorData): string | undefined {
  return data.agentProvider !== undefined && data.agentModel !== undefined
    ? `${data.agentProvider}/${data.agentModel}`
    : undefined
}

/** `llm/retry`: one provider-routed retry scheduled after a failed request attempt. */
export interface LlmRetryData {
  readonly retry: number
  /** Absent for the `mode: 'always'` arm of the real event. */
  readonly maxRetries?: number
}

/** Type guard for `tool-workflow/agent-start` events. */
export function isAgentStart(event: SessionEvent): event is SessionEvent & { type: 'tool-workflow/agent-start'; data: ToolWorkflowAgentStartData } {
  return event.type === 'tool-workflow/agent-start'
}

/** Type guard for `tool-workflow/agent-end` events. */
export function isAgentEnd(event: SessionEvent): event is SessionEvent & { type: 'tool-workflow/agent-end'; data: ToolWorkflowAgentEndData } {
  return event.type === 'tool-workflow/agent-end'
}

/** Type guard for `subagent/descriptor` events (written to the CHILD session's log). */
export function isSubagentDescriptor(event: SessionEvent): event is SessionEvent & { type: 'subagent/descriptor'; data: SubagentDescriptorData } {
  return event.type === 'subagent/descriptor'
}

/** Type guard for `llm/retry` events. */
export function isLlmRetry(event: SessionEvent): event is SessionEvent & { type: 'llm/retry'; data: LlmRetryData } {
  return event.type === 'llm/retry'
}

/**
 * Type guard for a dsh-dcp compaction notice. DCP appends ONE `user/message`
 * row per committed compaction carrying its producer identity on the message
 * source — pre-0.1.7 logs spell it
 * `source: { kind: 'plugin', plugin: 'dsh-dcp', form: 'notice', summary }`
 * (the summary reads like `dcp: compacted N history items (~X tokens, …)`).
 * The legacy structural match below stays tolerant: dsh 0.1.7 producers
 * declare their own merge-extensible MessageSource kinds, so a dsh-dcp
 * release for 0.1.7 may surface under a `dsh-dcp` kind — matched here by
 * name on either axis, with the `form: 'notice'` + `summary` shape still
 * required on the legacy axis. Recognized on the child's own log so the
 * viewer can render a compaction-specific marker row and the bridge can
 * tally a per-child count.
 */
export function isDcpCompactionNotice(event: SessionEvent): boolean {
  if (event.type !== 'user/message') return false
  const source = (event.data as { source?: { kind?: string; plugin?: string; form?: string; summary?: string } }).source
  if (source?.kind === 'dsh-dcp' && source?.form === 'notice' && typeof source.summary === 'string') return true
  return source?.kind === 'plugin' && source?.plugin === 'dsh-dcp' && source?.form === 'notice'
}

/**
 * Type guard for an injection from THIS plugin — the maxRounds wrap-up or a
 * Ctrl+G steer. The compact line and the viewer mark these with `⚡` so the
 * user can SEE that the policy fired (and judge whether the child LLM
 * obeyed it) instead of the injection landing invisibly. Matches BOTH
 * producer spellings: dsh 0.1.7's own `kind: 'dsh-tui-pi'` (source-kind.ts)
 * and the pre-0.1.7 `{ kind: 'plugin', plugin: 'dsh-tui-pi' }` still present
 * in persisted V3-era session logs replayed on resume.
 */
export function isTuiPluginInjection(event: SessionEvent): boolean {
  if (event.type !== 'user/message') return false
  const source = (event.data as { source?: { kind?: string; plugin?: string } }).source
  return source?.kind === 'dsh-tui-pi'
    || (source?.kind === 'plugin' && source?.plugin === 'dsh-tui-pi')
}

/**
 * One live subagent row the TUI renders: the bridge's per-child fold of
 * workflow events (parent log) and the child's own session events. Children
 * are keyed by their session id — discovered either from
 * `tool-workflow/agent-start` or, when the deployment never emits workflow
 * events, from the child session's header (`parentSession` pointing at a
 * tracked session + the delegation markers `origin: 'subagent'` or
 * `delegationDepth > 0`; dsh's childSessionMeta writes both for spawn and
 * in-process fork children alike). All fields are O(1)-maintained — never a
 * session-log scan on the render path.
 */
export interface AgentView {
  /** The child session id (raw string) — the stable identity key. */
  readonly childId: string
  /** The delegating parent session id, when known (header discovery). */
  readonly parentSession?: string
  /**
   * Delegation mode from the child's `subagent/descriptor`, when known.
   * `'unknown'` is the official SubagentCatalogEvent v1 / catalog-projection
   * arm (v0 emitted known modes only): a child folded from catalog evidence
   * rather than a descriptor renders tolerantly instead of dropping the tag.
   */
  readonly mode?: 'one-shot' | 'continuable' | 'unknown' | 'external'
  /**
   * Set for a directory-discovered EXTERNAL member (the host has no local
   * Session for it): no transcript, no token/round/context stats and no
   * steer input. The viewer marks such rows and renders an explanatory empty
   * state instead of the misleading `no events` line.
   */
  readonly noTranscript?: true
  /** Subagent type name from the child's `subagent/descriptor.provider`, when known. */
  readonly provider?: string
  /** Delegation label from `tool-workflow/agent-start` or the child's descriptor. */
  readonly label: string
  /**
   * The child's effective LLM route (`provider/model`) from its session
   * log's `request/header` config (all children write one at their first
   * request) or the continuable descriptor's `agentProvider`/`agentModel` —
   * NOT the `provider` field above, which is the subagent transport (the
   * `spawn` provider name). Absent until the first header/descriptor fold.
   */
  readonly modelRoute?: string
  /**
   * The child's reasoning-effort id, same sources as `modelRoute`
   * (`request/header` config or the continuable descriptor).
   */
  readonly thinking?: string
  /** Unix epoch ms when the child was first observed — the elapsed baseline. */
  readonly startedAt: number
  /**
   * Settled marker: set by `tool-workflow/agent-end` (real outcome) or,
   * for header-discovered children, best-effort on the child's `turn/end`.
   * A settled child drops off the live board (clear-when-done).
   */
  readonly outcome?: 'completed' | 'failed' | 'cancelled'
  /** Unix epoch ms of the settle event, when settled. */
  readonly endedAt?: number
  /** Cumulative tokens: input + output + cacheRead + cacheWrite. */
  readonly tokens: number
  /**
   * Current context occupancy estimate — the `X` in the compact line's
   * `X/Y`: the child's latest assistant/message billed input + output plus a
   * CJK estimate of messages appended after it. NOT the cumulative `tokens`
   * (that total only grows and stays the viewer/session-panel spend): this
   * tracks the child's current context so the display follows the latest
   * request and drops after a compaction. Before the first assistant/message
   * it is the pending estimate alone.
   */
  readonly contextTokens: number
  /**
   * Assistant-message count — one per LLM round-trip, i.e. the child's
   * "rounds" the compact line shows against the policy cap. Maintained O(1)
   * on the child's own `assistant/message` events (NOT `turn/end`): a
   * one-shot child spends its whole life in a single turn, so turns never
   * progress while the child works — messages do.
   */
  readonly rounds: number
  /**
   * Retry attempt number from the latest `llm/retry` of the current turn.
   * 0 = no active/pending retry — cleared when an assistant/message lands
   * (the retried request succeeded) or a new turn starts; a nonzero value
   * means the child is (re)working through a retry right now.
   */
  readonly retries: number
  /** Latest `llm/retry` maxRetries, when the policy reported one; cleared together with `retries`. */
  readonly maxRetries?: number
  /** Last tool name the child invoked (the activity line), when any. */
  readonly lastTool?: string
  /** Context window from the child's `request/context`, for the % column. */
  readonly contextWindow?: number
  /**
   * Unix epoch ms of the first plugin injection this plugin delivered into
   * the child (maxRounds wrap-up or Ctrl+G steer), when any. Set by the
   * bridge's fold when the child's log shows a `dsh-tui-pi`-sourced
   * user/message; surfaced as the `⚡` marker on the compact line, the picker
   * row and the viewer header so a silently-ignored injection is visible.
   */
  readonly injectedAt?: number
  /**
   * Set when the maxRounds policy HARD-STOPPED this child (the wrap-up's
   * grace window exhausted, or the spin-detected early stop): the round
   * count at the stop and the cap it exceeded. `early` marks a stop fired
   * BEFORE the grace window — the attention ranking judged the child
   * circling twice. Surfaced as the `⏻` marker on the compact line, the
   * picker row and the viewer transcript (a marker row) — a force-stop is
   * policy, not a failure, and must be visible as such.
   */
  readonly hardStop?: { readonly round: number; readonly cap: number; readonly early?: true }
  /**
   * Latest visible last line of the child's own CONTENT output (the tail the
   * compact activity row shows so the user knows it is alive). Maintained
   * O(1) as child events arrive: streaming chunks (text AND reasoning
   * deltas, through a bounded per-child buffer) → their last non-blank line,
   * `assistant/message` → the authoritative last text line, `llm/retry` →
   * `↻ retry`. Tool invocations never overwrite it — the row shows the
   * child's output, not tool names. ANSI-stripped and whitespace-folded;
   * absent when the child has produced no such output yet.
   */
  readonly lastLine?: string
}
