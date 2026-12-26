/**
 * Native TUI configuration page for `@aiwayds/dsh-orchestrator` — the terminal
 * counterpart of the Web/Desktop Plugins & Sidebar Orchestrator page.
 *
 * Shared by two entry points:
 *   1. `/orchestrator config` (opens a standalone PanelHost overlay)
 *   2. `/settings` → Plugins → `dsh-orchestrator` (renders inline as the row submenu)
 *
 * Pure state/validation/diff logic lives at the top (unit-tested in
 * test/orchestrator-config.test.mjs without a terminal). Writes go through a
 * single revision-fenced `ctx.settings.mutate('dsh-orchestrator', ops, revision)`
 * call; every config key is `.volatile()`, so saved changes apply immediately.
 */

import type { Context } from '@deepseek-ai/cordis'
import { SettingsConflictError, type SettingsDescriptor, type SettingsPathOp } from '@deepseek-ai/dsh-settings'
import { getKeybindings, type Component, type TUI } from '@earendil-works/pi-tui'
import { t } from './i18n/index.ts'
import { overlayContentBudget } from './history.ts'
import {
  applyDecisionBackend,
  DECISION_LIMITS,
  DECISION_MODELS_BY_BACKEND,
  DECISION_THRESHOLD,
  diffDecisionOps,
  formatDecisionSummary,
  normalizeDecisionConfig,
  probeDecisionKey,
  validateDecisionConfig,
  type DecisionBackendName,
  type DecisionCallSiteKey,
  type DecisionConfigDraft,
  type DecisionFieldKey,
  type DecisionKeySource,
  type DecisionLimitKey,
  type DecisionReviewMode,
} from './orchestrator-decision.ts'
import { ORCHESTRATOR_PROVIDER } from './orchestrator-state.ts'
import { autoColumns, FieldPanel, PanelHost, panelThemeFns, TablePanel, type FieldRow, type TableColumn } from './panels.ts'
import { pickModel } from './selectors.ts'
import { EditField, type ParseOutcome } from './settings.ts'
import { clipToWidth } from './text.ts'
import { ansiFg, BOLD, RESET, type TuiTheme } from './theme/index.ts'

export const ORCHESTRATOR_CONFIG_NS = 'dsh-orchestrator'
export const GLOBAL_SCOPE = '__global__'

export const ORCHESTRATOR_LIMITS = {
  executorStepCap: { min: 5, max: 500, fallback: 30 },
  toolFailThreshold: { min: 1, max: 20, fallback: 2 },
  maxReviewRounds: { min: 1, max: 20, fallback: 10 },
} as const

export type LimitKey = keyof typeof ORCHESTRATOR_LIMITS
export type RoleKey = 'planner' | 'executor'

export interface RouteConfigDraft {
  readonly provider: string
  readonly model: string
  readonly effort: string
}

export interface OrchestratorConfigDraft {
  readonly enabled: boolean
  readonly workspaceScoped: boolean
  readonly planner: RouteConfigDraft
  readonly executor: RouteConfigDraft
  readonly executorStepCap: number
  readonly toolFailThreshold: number
  readonly maxReviewRounds: number
}

export type WorkspaceOverridesMap = Readonly<Record<string, Record<string, unknown>>>

const ROLES: readonly RoleKey[] = ['planner', 'executor']
const ROUTE_FIELDS: readonly (keyof RouteConfigDraft)[] = ['provider', 'model', 'effort']

const LEAF_PATHS: readonly (readonly string[])[] = [
  ['enabled'],
  ['planner', 'provider'],
  ['planner', 'model'],
  ['planner', 'effort'],
  ['executor', 'provider'],
  ['executor', 'model'],
  ['executor', 'effort'],
  ['executorStepCap'],
  ['toolFailThreshold'],
  ['maxReviewRounds'],
]

function isObj(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function routeOf(values: unknown, role: RoleKey): RouteConfigDraft {
  const raw = isObj(values) && isObj(values[role]) ? values[role] : {}
  const str = (key: string) => (typeof raw[key] === 'string' ? raw[key] : '')
  return { provider: str('provider'), model: str('model'), effort: str('effort') }
}

function countOf(values: unknown, key: LimitKey): number {
  const raw = isObj(values) ? values[key] : undefined
  if (typeof raw === 'number' && Number.isInteger(raw)) return raw
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw)
  return ORCHESTRATOR_LIMITS[key].fallback
}

export function workspaceScopedOf(values: unknown): boolean {
  return !(isObj(values) && values.workspaceScoped === false)
}

export function workspaceOverridesOf(values: unknown): WorkspaceOverridesMap {
  if (!isObj(values) || !isObj(values.workspaces)) return {}
  const out: Record<string, Record<string, unknown>> = {}
  for (const [key, entry] of Object.entries(values.workspaces)) {
    if (isObj(entry)) out[key] = entry
  }
  return out
}

/** Normalize raw `dsh-orchestrator` settings into a complete global draft. */
export function normalizeOrchestratorConfig(values: unknown): OrchestratorConfigDraft {
  return {
    enabled: isObj(values) && values.enabled === true,
    workspaceScoped: workspaceScopedOf(values),
    planner: routeOf(values, 'planner'),
    executor: routeOf(values, 'executor'),
    executorStepCap: countOf(values, 'executorStepCap'),
    toolFailThreshold: countOf(values, 'toolFailThreshold'),
    maxReviewRounds: countOf(values, 'maxReviewRounds'),
  }
}

/** Fold a per-workspace override layer onto the global draft. */
export function appliedWorkspaceConfig(
  base: OrchestratorConfigDraft,
  override: unknown,
): OrchestratorConfigDraft {
  const source = isObj(override) ? override : {}
  const mergeRoute = (role: RoleKey): RouteConfigDraft => {
    const raw = isObj(source[role]) ? source[role] : {}
    return {
      provider: typeof raw.provider === 'string' ? raw.provider : base[role].provider,
      model: typeof raw.model === 'string' ? raw.model : base[role].model,
      effort: typeof raw.effort === 'string' ? raw.effort : base[role].effort,
    }
  }
  const mergeCount = (key: LimitKey): number => {
    const raw = source[key]
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : base[key]
  }
  return {
    enabled: typeof source.enabled === 'boolean' ? source.enabled : base.enabled,
    workspaceScoped: base.workspaceScoped,
    planner: mergeRoute('planner'),
    executor: mergeRoute('executor'),
    executorStepCap: mergeCount('executorStepCap'),
    toolFailThreshold: mergeCount('toolFailThreshold'),
    maxReviewRounds: mergeCount('maxReviewRounds'),
  }
}

/** Trim trailing path separators to match `dsh-orchestrator`'s workspace matching. */
export function normalizeWorkspacePath(cwd: string): string {
  const trimmed = cwd.replace(/[\\/]+$/, '')
  return trimmed === '' ? cwd.slice(0, 1) : trimmed
}

/** Look up an existing workspace key, tolerating a trailing slash difference. */
export function matchWorkspaceKey(workspaces: WorkspaceOverridesMap, cwd: string): string | undefined {
  if (workspaces[cwd] !== undefined) return cwd
  const norm = normalizeWorkspacePath(cwd)
  return Object.keys(workspaces).find(candidate => normalizeWorkspacePath(candidate) === norm)
}

export function sameRouteConfig(a: RouteConfigDraft, b: RouteConfigDraft): boolean {
  return a.provider === b.provider && a.model === b.model && a.effort === b.effort
}

export function isRouteReady(route: RouteConfigDraft): boolean {
  return route.provider !== '' && route.model !== '' && route.provider !== ORCHESTRATOR_PROVIDER
}

/**
 * Pure decision: should a NEW session in `cwd` auto-enter Orchestrator?
 * True only when per-workspace scope is on, THIS cwd has an `enabled: true`
 * override, the config is globally enabled (or the override enables it), and
 * both role routes are configured and distinct — the same gate the plugin's
 * `activate()` applies. Reads raw `dsh-orchestrator` settings values so the
 * caller needs no runtime import of the orchestrator package.
 */
export function shouldAutoActivate(values: unknown, cwd: string): boolean {
  if (cwd === '' || !workspaceScopedOf(values)) return false
  const overrides = workspaceOverridesOf(values)
  const key = matchWorkspaceKey(overrides, cwd)
  if (key === undefined) return false
  const override = overrides[key]
  if (override === undefined || override.enabled !== true) return false
  const base = normalizeOrchestratorConfig(values)
  const effective = appliedWorkspaceConfig(base, override)
  if (!effective.enabled) return false
  return isRouteReady(effective.planner)
    && isRouteReady(effective.executor)
    && !sameRouteConfig(effective.planner, effective.executor)
}

/**
 * Pure write decision: the `settings.mutate` ops that remember an activation
 * for `cwd`, or `[]` when nothing is needed (already enabled, unscoped, or no
 * cwd). The caller supplies the revision; the descriptor proves the schema.
 */
export function workspaceEnableOps(values: unknown, cwd: string): SettingsPathOp[] {
  if (cwd === '' || !workspaceScopedOf(values)) return []
  const overrides = workspaceOverridesOf(values)
  const key = matchWorkspaceKey(overrides, cwd)
  if (key !== undefined) {
    const override = overrides[key]
    if (override !== undefined && override.enabled === true) return []
  }
  // Write to the EXISTING key when one matched (it may carry a trailing
  // separator): writing `cwd` verbatim would leave the old entry behind as a
  // dead shadow key the plugin would then match first.
  return [{ op: 'set', path: ['workspaces', key ?? cwd, 'enabled'], value: true }]
}

export function formatOrchestratorRoute(route: RouteConfigDraft): string {
  if (route.provider === '' || route.model === '') return t('orc.cfg.notConfigured')
  return `${route.provider}/${route.model}${route.effort === '' ? '' : ` (${route.effort})`}`
}

/** Validate a draft before writing; returns `[]` when valid. */
export function validateOrchestratorConfig(values: OrchestratorConfigDraft): string[] {
  const errors: string[] = []
  const needsRoutes = values.enabled || ROLES.some(role => {
    const r = values[role]
    return r.provider !== '' || r.model !== '' || r.effort !== ''
  })
  if (needsRoutes) {
    for (const role of ROLES) {
      const route = values[role]
      if (!isRouteReady(route)) {
        errors.push(route.provider === ORCHESTRATOR_PROVIDER
          ? `${role}: ${t('orc.cfg.errSelf')}`
          : `${role}: ${t('orc.cfg.errRoutes')}`)
      }
    }
    if (errors.length === 0 && sameRouteConfig(values.planner, values.executor)) {
      errors.push(t('orc.cfg.errSame'))
    }
  }
  const limitLabels: Record<LimitKey, string> = {
    executorStepCap: t('orc.cfg.stepCapShort'),
    toolFailThreshold: t('orc.cfg.failShort'),
    maxReviewRounds: t('orc.cfg.roundsShort'),
  }
  for (const [key, bounds] of Object.entries(ORCHESTRATOR_LIMITS) as Array<[LimitKey, { min: number; max: number }]>) {
    const val = values[key]
    if (!Number.isInteger(val) || val < bounds.min || val > bounds.max) {
      errors.push(`${limitLabels[key]}: ${t('orc.cfg.errRange', { min: String(bounds.min), max: String(bounds.max) })}`)
    }
  }
  return errors
}

function leafAt(values: unknown, path: readonly string[]): unknown {
  let node: unknown = values
  for (const key of path) {
    if (!isObj(node)) return undefined
    node = node[key]
  }
  return node
}

/** Minimal `set` ops for global-layer edits. */
export function diffOrchestratorOps(
  accepted: OrchestratorConfigDraft,
  next: OrchestratorConfigDraft,
): SettingsPathOp[] {
  const ops: SettingsPathOp[] = []
  const put = (path: string[], value: unknown, previous: unknown) => {
    if (JSON.stringify(value) !== JSON.stringify(previous)) {
      ops.push({ op: 'set', path, value })
    }
  }
  put(['enabled'], next.enabled, accepted.enabled)
  put(['workspaceScoped'], next.workspaceScoped, accepted.workspaceScoped)
  for (const role of ROLES) {
    for (const field of ROUTE_FIELDS) {
      put([role, field], next[role][field], accepted[role][field])
    }
  }
  for (const key of Object.keys(ORCHESTRATOR_LIMITS) as LimitKey[]) {
    put([key], next[key], accepted[key])
  }
  return ops
}

/**
 * Minimal `set`/`unset` ops for one workspace override layer (`workspaces[path]`).
 * Unsets leaves brought back to the global value, and drops the workspace entry
 * altogether when every leaf is unset.
 */
export function workspaceOrchestratorOps(
  base: OrchestratorConfigDraft,
  path: string,
  next: OrchestratorConfigDraft,
  previousOverride: unknown,
): SettingsPathOp[] {
  const ops: SettingsPathOp[] = []
  for (const leaf of LEAF_PATHS) {
    const value = leafAt(next, leaf)
    const before = leafAt(previousOverride, leaf)
    if (before !== undefined && JSON.stringify(before) === JSON.stringify(value)) continue
    if (JSON.stringify(value) === JSON.stringify(leafAt(base, leaf))) {
      if (before !== undefined) ops.push({ op: 'unset', path: ['workspaces', path, ...leaf] })
      continue
    }
    ops.push({ op: 'set', path: ['workspaces', path, ...leaf], value })
  }
  if (ops.length > 0 && ops.every(op => op.op === 'unset')) {
    ops.push({ op: 'unset', path: ['workspaces', path] })
  }
  return ops
}

/** True when `settings.describe()` exposes the `dsh-orchestrator` plugin config. */
export function hasOrchestratorSettings(ctx: Context): boolean {
  const settings = ctx.get('settings')
  if (settings === undefined) return false
  return settings.describe().some(d => d.ns === ORCHESTRATOR_CONFIG_NS)
}

// ----------------------------------------------------------------- UI view --

export interface OrchestratorConfigViewOptions {
  readonly ctx: Context
  readonly tui: TUI
  readonly theme: TuiTheme
  readonly cwd?: string
  /** Overlay height fraction used by the caller (85% standalone, 80% /settings). */
  readonly overlayPercent?: number
  readonly onExit: () => void
  readonly onError?: (message: string) => void
}

interface ScopeRow {
  readonly id: string
  readonly label: string
  readonly description: string
}

/** A decision subpage row plus its stable dispatch id (ids never change with a label). */
type DecisionRowId =
  | 'heading:master' | 'heading:sites' | 'heading:backend' | 'heading:review' | 'heading:key'
  | 'enabled' | 'site:classify' | 'site:review' | 'site:goal'
  | 'backend' | 'model' | 'timeout' | 'retention' | 'reviewMode' | 'threshold' | 'key'

type DecisionRow = readonly [DecisionRowId, FieldRow]

/** One picker row of the decision subpage (backend / model / review mode). */
interface DecisionChoiceRow {
  readonly id: string
  readonly label: string
  readonly description: string
}

/** The credentials service leg the decision probe consults; `resolve` is not on settings.ts's seam. */
interface DecisionCredentialSeam {
  resolve?(ref: string): Promise<string | undefined>
}

/**
 * Label per key source. Written as literal `t('…')` calls (not a map of keys):
 * the i18n coverage guard only sees string literals, and a computed key would
 * read as an orphaned catalog entry.
 */
function decisionKeySourceLabel(source: DecisionKeySource): string {
  switch (source) {
    case 'env': return t('orc.cfg.dec.key.env')
    case 'credentials': return t('orc.cfg.dec.key.credentials')
    case 'keychain': return t('orc.cfg.dec.key.keychain')
    case 'none': return t('orc.cfg.dec.key.none')
  }
}

/** Label per call-site switch (literal `t()` calls, same reason as above). */
function decisionSiteLabel(site: DecisionCallSiteKey): string {
  switch (site) {
    case 'decisionClassify': return t('orc.cfg.dec.fieldClassify')
    case 'decisionReview': return t('orc.cfg.dec.fieldReview')
    case 'decisionGoal': return t('orc.cfg.dec.fieldGoal')
  }
}

/**
 * The Decision-layer subpage: a self-contained editor over the same
 * `dsh-orchestrator` settings entry, rendered inside the main view's
 * `subview` slot.
 *
 * It owns its draft and its own `settings.mutate` call — the decision keys are
 * global-only, so this page never touches the main view's route/workspace
 * draft or its save path. Every row is read-only under a workspace scope,
 * matching the desktop card.
 */
class DecisionLayerView implements Component {
  private readonly ctx: Context
  private readonly tui: TUI
  private readonly theme: TuiTheme
  private readonly descriptor: SettingsDescriptor
  private readonly overlayPercent: number
  private readonly writable: boolean
  private readonly scopeOnly: boolean
  private readonly readOnly: boolean
  private readonly onExit: () => void
  private readonly onSaved: (message: string) => void

  private accepted: DecisionConfigDraft
  private draft: DecisionConfigDraft | undefined
  private revision: unknown
  private fieldErrors: Partial<Record<DecisionFieldKey, string>> = {}
  private statusText: string | undefined
  private saving = false
  private confirmDiscardEsc = false
  private selectedFieldIndex = 0
  /** Row ids in render order; `handleEditRow` dispatches on these. */
  private rowIds: readonly DecisionRowId[] = []
  private panel: FieldPanel | undefined
  private subview: Component | undefined
  /** Where the selected backend's key would come from; undefined while unknown. */
  private keySource: DecisionKeySource | undefined
  /** Monotonic guard: a stale probe result must not overwrite a newer backend's row. */
  private keyProbeToken = 0
  /** Overlay budget at the last rebuild; a terminal resize re-derives the window. */
  private builtBudget = 0

  constructor(options: {
    readonly ctx: Context
    readonly tui: TUI
    readonly theme: TuiTheme
    readonly descriptor: SettingsDescriptor
    readonly overlayPercent: number
    /** Global settings can be written (profile writable AND global scope). */
    readonly writable: boolean
    /** Read-only because this is a workspace scope (not because the profile is locked). */
    readonly scopeOnly: boolean
    /** Read-only because the profile/settings service is not writable. */
    readonly readOnly: boolean
    readonly onExit: () => void
    readonly onSaved: (message: string) => void
  }) {
    this.ctx = options.ctx
    this.tui = options.tui
    this.theme = options.theme
    this.descriptor = options.descriptor
    this.overlayPercent = options.overlayPercent
    this.writable = options.writable
    this.scopeOnly = options.scopeOnly
    this.readOnly = options.readOnly
    this.onExit = options.onExit
    this.onSaved = options.onSaved
    this.accepted = normalizeDecisionConfig(options.descriptor.value)
    this.revision = options.descriptor.revision
    this.rebuildPanel()
    void this.refreshKeySource()
  }

  private values(): DecisionConfigDraft {
    return this.draft ?? this.accepted
  }

  private dirty(): boolean {
    return this.draft !== undefined && diffDecisionOps(this.accepted, this.draft).length > 0
  }

  /** Re-probe the key chain for the selected backend (read-only; never shows a key). */
  private async refreshKeySource(): Promise<void> {
    const token = ++this.keyProbeToken
    const backend = this.values().decisionBackend
    this.keySource = undefined
    const credentials = this.ctx.get('credentials') as DecisionCredentialSeam | undefined
    const resolver = credentials?.resolve?.bind(credentials)
    let source: DecisionKeySource = 'none'
    try {
      source = await probeDecisionKey(backend, {
        env: process.env,
        ...(resolver === undefined ? {} : { credentialResolver: resolver }),
      })
    } catch {
      source = 'none'
    }
    if (token !== this.keyProbeToken) return
    this.keySource = source
    this.rebuildPanel()
    this.tui.requestRender()
  }

  private setFieldError(key: DecisionFieldKey, message: string | undefined): void {
    if (message === undefined) delete this.fieldErrors[key]
    else this.fieldErrors[key] = message
  }

  /** Value cell text with the inline error appended in the attention color. */
  private withError(key: DecisionFieldKey, value: string): string {
    const message = this.fieldErrors[key]
    if (message === undefined) return value
    return `${value}  ${ansiFg(this.theme.palette.attention)}⚠ ${message}${RESET}`
  }

  private rebuildPanel(): void {
    if (this.panel !== undefined) this.selectedFieldIndex = this.panel.selectedIndex()
    const fns = panelThemeFns(this.theme)
    const v = this.values()
    const onOff = (value: boolean): string => (value ? t('orc.cfg.on') : t('orc.cfg.off'))

    const content: string[] = [t('orc.cfg.dec.intro')]
    // Two INDEPENDENT reasons: a read-only profile and a workspace scope are
    // distinct conditions and must never swallow each other's hint.
    if (this.scopeOnly) content.push(t('orc.cfg.dec.scopeOnly'))
    if (this.readOnly) content.push(t('orc.cfg.readOnly'))

    const backendLabels: Record<DecisionBackendName, string> = {
      native: t('orc.cfg.dec.backend.native'),
      go: t('orc.cfg.dec.backend.go'),
    }
    const keyLine = this.keySource === undefined
      ? t('orc.cfg.dec.checking')
      : decisionKeySourceLabel(this.keySource)

    // Row ids travel alongside the rows: dispatch is positional, never by
    // comparing display text (a label change must not silently unwire a row).
    const rows: DecisionRow[] = [
      ['heading:master', { key: t('orc.cfg.dec.headMaster'), value: '', heading: true }],
      ['enabled', {
        key: t('orc.cfg.dec.fieldEnabled'),
        value: onOff(v.decisionEnabled),
        editable: this.writable,
      }],
      ['heading:sites', { key: t('orc.cfg.dec.headSites'), value: '', heading: true }],
      ['site:classify', {
        key: decisionSiteLabel('decisionClassify'),
        value: onOff(v.decisionClassify),
        editable: this.writable,
      }],
      ['site:review', {
        key: decisionSiteLabel('decisionReview'),
        value: onOff(v.decisionReview),
        editable: this.writable,
      }],
      ['site:goal', {
        key: decisionSiteLabel('decisionGoal'),
        value: onOff(v.decisionGoal),
        editable: this.writable,
      }],
      ['heading:backend', { key: t('orc.cfg.dec.headBackend'), value: '', heading: true }],
      ['backend', {
        key: t('orc.cfg.dec.fieldBackend'),
        value: backendLabels[v.decisionBackend],
        editable: this.writable,
      }],
      ['model', {
        key: t('orc.cfg.dec.fieldModel'),
        value: this.withError(
          'decisionModel',
          v.decisionModel === '' ? t('orc.cfg.dec.modelDefault') : v.decisionModel,
        ),
        editable: this.writable,
      }],
      ['timeout', {
        key: t('orc.cfg.dec.fieldTimeout'),
        value: this.withError(
          'decisionTimeoutMs',
          `${v.decisionTimeoutMs}  (${DECISION_LIMITS.decisionTimeoutMs.min}–${DECISION_LIMITS.decisionTimeoutMs.max})`,
        ),
        editable: this.writable,
      }],
      ['retention', {
        key: t('orc.cfg.dec.fieldRetention'),
        value: this.withError(
          'decisionLogRetentionDays',
          `${v.decisionLogRetentionDays}  (${DECISION_LIMITS.decisionLogRetentionDays.min}–${DECISION_LIMITS.decisionLogRetentionDays.max})`,
        ),
        editable: this.writable,
      }],
      ['heading:review', { key: t('orc.cfg.dec.headReview'), value: '', heading: true }],
      ['reviewMode', {
        key: t('orc.cfg.dec.fieldReviewMode'),
        value: v.decisionReviewMode,
        editable: this.writable,
      }],
      ['threshold', {
        key: t('orc.cfg.dec.fieldThreshold'),
        value: this.withError(
          'decisionReviewThreshold',
          `${v.decisionReviewThreshold}  (${DECISION_THRESHOLD.min}–${DECISION_THRESHOLD.max})`,
        ),
        editable: this.writable,
      }],
      ['heading:key', { key: t('orc.cfg.dec.headKey'), value: '', heading: true }],
      ['key', { key: t('orc.cfg.dec.fieldKey'), value: keyLine, editable: false }],
    ]
    this.rowIds = rows.map(([id]) => id)

    this.builtBudget = overlayContentBudget(undefined, this.overlayPercent)
    // Full page height = title + (blank + content lines + blank) + table
    // (4 frame rows + body) + optional status (blank + line) + blank + footer.
    // Reserve one extra line for a status message even when none is showing,
    // so the saved/modelReset/unsaved-Esc lines never slice the footer off.
    // FieldPanel emits: title, [blank, content..., blank], 3 top-frame rows,
    // body, 1 bottom rule, [blank, status], blank, footer. `maxBodyRows`
    // COUNTS the 4 frame rows itself, so subtract the other lines only.
    const chrome = 1 /* title */ + content.length /* no content gap */
      + 2 /* status */ + 1 /* blank */ + 1 /* footer */
    const maxBodyRows = Math.max(5, this.builtBudget - chrome)
    this.panel = new FieldPanel(this.theme, {
      title: fns.accent(BOLD + t('orc.cfg.dec.title') + RESET),
      content,
      fields: rows.map(([, row]) => row),
      preselect: this.selectedFieldIndex,
      onEdit: index => { this.handleEditRow(index) },
      onCancel: () => { this.handleRequestClose() },
      footer: t('orc.cfg.dec.footer'),
      shortcuts: { s: () => { void this.save() } },
      status: () => this.statusText,
      maxBodyRows,
      headingGap: false,
      contentGap: false,
    })
  }

  /** Dispatch on the row id, never on the rendered label (see `rebuildPanel`). */
  private handleEditRow(index: number): void {
    const id = this.rowIds[index]
    if (id === undefined) return
    // The key row is a read-only status line, not an edit target: it must not
    // raise a write-permission error either.
    if (id === 'key') return
    if (!this.writable) {
      this.statusText = this.readOnly ? t('orc.cfg.readOnly') : t('orc.cfg.dec.scopeOnly')
      this.tui.requestRender()
      return
    }
    const v = this.values()
    switch (id) {
      case 'enabled':
        this.editDraft('decisionEnabled', current => ({ ...current, decisionEnabled: !current.decisionEnabled }))
        return
      case 'site:classify':
        this.editDraft('decisionClassify', current => ({ ...current, decisionClassify: !current.decisionClassify }))
        return
      case 'site:review':
        this.editDraft('decisionReview', current => ({ ...current, decisionReview: !current.decisionReview }))
        return
      case 'site:goal':
        this.editDraft('decisionGoal', current => ({ ...current, decisionGoal: !current.decisionGoal }))
        return
      case 'backend':
        this.openChoicePicker(
          t('orc.cfg.dec.backendPicker'),
          t('orc.cfg.dec.fieldBackend'),
          [
            { id: 'native', label: 'native', description: t('orc.cfg.dec.backend.nativeDesc') },
            { id: 'go', label: 'go', description: t('orc.cfg.dec.backend.goDesc') },
          ],
          v.decisionBackend,
          row => this.applyBackend(row.id as DecisionBackendName),
        )
        return
      case 'model': {
        const models = DECISION_MODELS_BY_BACKEND[v.decisionBackend]
        this.openChoicePicker(
          t('orc.cfg.dec.modelPicker'),
          t('orc.cfg.dec.fieldModel'),
          models.map(model => ({
            id: model,
            label: model === '' ? t('orc.cfg.dec.modelDefault') : model,
            description: model === '' ? v.decisionBackend : '',
          })),
          v.decisionModel,
          row => this.editDraft('decisionModel', current => ({ ...current, decisionModel: row.id })),
        )
        return
      }
      case 'reviewMode':
        this.openChoicePicker(
          t('orc.cfg.dec.reviewModePicker'),
          t('orc.cfg.dec.fieldReviewMode'),
          [
            { id: 'hint', label: 'hint', description: t('orc.cfg.dec.reviewMode.hintDesc') },
            { id: 'gate', label: 'gate', description: t('orc.cfg.dec.reviewMode.gateDesc') },
          ],
          v.decisionReviewMode,
          row => this.editDraft('decisionReviewMode', current => ({ ...current, decisionReviewMode: row.id as DecisionReviewMode })),
        )
        return
      case 'timeout':
        this.openCountEditor('decisionTimeoutMs', t('orc.cfg.dec.fieldTimeout'))
        return
      case 'retention':
        this.openCountEditor('decisionLogRetentionDays', t('orc.cfg.dec.fieldRetention'))
        return
      case 'threshold':
        this.openThresholdEditor()
        return
      default:
        return
    }
  }

  private editDraft(
    key: DecisionFieldKey,
    mutate: (current: DecisionConfigDraft) => DecisionConfigDraft,
  ): void {
    this.confirmDiscardEsc = false
    this.statusText = undefined
    // Clear the edited row's inline error at once; save() re-validates all.
    this.setFieldError(key, undefined)
    this.draft = mutate(this.values())
    this.rebuildPanel()
    this.tui.requestRender()
  }

  private applyBackend(backend: DecisionBackendName): void {
    const result = applyDecisionBackend(this.values(), backend)
    const current = this.values()
    if (result.draft.decisionBackend === current.decisionBackend && !result.resetModel) {
      // Same backend and nothing to reset. The picker already unmounted, so the
      // subview must still repaint or the screen freezes until the next key.
      this.tui.requestRender()
      return
    }
    this.confirmDiscardEsc = false
    this.draft = result.draft
    this.setFieldError('decisionModel', undefined)
    this.statusText = result.resetModel ? t('orc.cfg.dec.modelReset') : undefined
    // Reset the key row to "checking…" and paint it before awaiting the
    // probe — otherwise it shows the PREVIOUS backend's leg for up to 3s.
    this.keySource = undefined
    this.rebuildPanel()
    this.tui.requestRender()
    void this.refreshKeySource()
  }

  private openChoicePicker(
    title: string,
    columnTitle: string,
    rows: readonly DecisionChoiceRow[],
    currentId: string,
    onPick: (row: DecisionChoiceRow) => void,
  ): void {
    const columns: readonly TableColumn[] = autoColumns(
      [
        { key: 'label', title: columnTitle, cap: 40 },
        { key: 'description', title: t('orc.cfg.colNote') },
      ],
      rows,
      (row, key) => (key === 'description' ? row.description : row.label),
    )
    this.subview = new TablePanel<DecisionChoiceRow>(this.theme, {
      title,
      columns,
      rows,
      renderCell: (row, col) => (col.key === 'description' ? row.description : row.label),
      preselect: Math.max(0, rows.findIndex(row => row.id === currentId)),
      onSelect: row => {
        this.subview = undefined
        onPick(row)
      },
      onCancel: () => {
        this.subview = undefined
        this.tui.requestRender()
      },
    })
    this.tui.requestRender()
  }

  private openCountEditor(key: DecisionLimitKey, title: string): void {
    const bounds = DECISION_LIMITS[key]
    const rangeError = (): ParseOutcome => ({
      kind: 'error',
      error: t('orc.cfg.errRange', { min: String(bounds.min), max: String(bounds.max) }),
    })
    this.subview = new EditField(this.tui, {
      title,
      subtitle: t('orc.cfg.countRangeHint', {
        min: String(bounds.min),
        max: String(bounds.max),
        fallback: String(bounds.fallback),
      }),
      initial: String(this.values()[key]),
      parse: (text): ParseOutcome => {
        const trimmed = text.trim()
        if (trimmed === '') return { kind: 'keep' }
        if (!/^\d+$/.test(trimmed)) return rangeError()
        const n = Number(trimmed)
        if (!Number.isInteger(n) || n < bounds.min || n > bounds.max) return rangeError()
        return { kind: 'value', value: n }
      },
      onCommit: async outcome => {
        if (outcome.kind === 'value' && typeof outcome.value === 'number') {
          this.editDraft(key, current => ({ ...current, [key]: outcome.value as number }))
        }
        return undefined
      },
      onDone: () => {
        this.subview = undefined
        this.rebuildPanel()
        this.tui.requestRender()
      },
      onError: message => { this.statusText = message },
    }, this.theme)
    this.tui.requestRender()
  }

  private openThresholdEditor(): void {
    const rangeError = (): ParseOutcome => ({ kind: 'error', error: t('orc.cfg.dec.errThreshold') })
    this.subview = new EditField(this.tui, {
      title: t('orc.cfg.dec.fieldThreshold'),
      subtitle: t('orc.cfg.dec.thresholdHint', {
        min: String(DECISION_THRESHOLD.min),
        max: String(DECISION_THRESHOLD.max),
        fallback: String(DECISION_THRESHOLD.fallback),
      }),
      initial: String(this.values().decisionReviewThreshold),
      parse: (text): ParseOutcome => {
        const trimmed = text.trim()
        if (trimmed === '') return { kind: 'keep' }
        if (!/^\d+(\.\d+)?$/.test(trimmed)) return rangeError()
        const n = Number(trimmed)
        if (!Number.isFinite(n) || n < DECISION_THRESHOLD.min || n > DECISION_THRESHOLD.max) return rangeError()
        return { kind: 'value', value: n }
      },
      onCommit: async outcome => {
        if (outcome.kind === 'value' && typeof outcome.value === 'number') {
          this.editDraft('decisionReviewThreshold', current => ({ ...current, decisionReviewThreshold: outcome.value as number }))
        }
        return undefined
      },
      onDone: () => {
        this.subview = undefined
        this.rebuildPanel()
        this.tui.requestRender()
      },
      onError: message => { this.statusText = message },
    }, this.theme)
    this.tui.requestRender()
  }

  private handleRequestClose(): void {
    if (this.dirty() && !this.confirmDiscardEsc) {
      this.confirmDiscardEsc = true
      this.statusText = t('orc.cfg.unsavedEsc')
      this.tui.requestRender()
      return
    }
    // Invalidate any in-flight key probe: its callback must not rebuild a panel
    // that is no longer mounted.
    ++this.keyProbeToken
    this.onExit()
  }

  private async save(): Promise<void> {
    if (this.saving || !this.writable) return
    const settings = this.ctx.get('settings')
    if (settings === undefined) {
      this.statusText = t('orc.cfg.unavailable')
      this.tui.requestRender()
      return
    }
    const next = this.values()
    const errors = validateDecisionConfig(next)
    this.fieldErrors = {}
    if (errors.length > 0) {
      for (const error of errors) this.setFieldError(error.key, error.message)
      this.statusText = errors[0].message
      this.rebuildPanel()
      this.tui.requestRender()
      return
    }
    const ops = diffDecisionOps(this.accepted, next)
    if (ops.length === 0) {
      this.draft = undefined
      this.confirmDiscardEsc = false
      this.statusText = t('orc.cfg.noChanges')
      this.rebuildPanel()
      this.tui.requestRender()
      return
    }

    this.saving = true
    this.confirmDiscardEsc = false
    this.statusText = t('orc.cfg.saving')
    this.tui.requestRender()
    try {
      await settings.mutate(ORCHESTRATOR_CONFIG_NS, ops, this.revision as Parameters<typeof settings.mutate>[2])
      // Symmetric with handleRequestClose: the subpage is about to unmount, so
      // an in-flight key probe must not rebuild a panel nobody renders any more.
      ++this.keyProbeToken
      this.onSaved(t('orc.cfg.dec.saved'))
    } catch (error: unknown) {
      if (error instanceof SettingsConflictError || (error instanceof Error && error.name === 'SettingsConflictError')) {
        // One retry is the contract: adopt the fresh descriptor so the next `s`
        // is not fenced out by the revision we just lost.
        const fresh = this.ctx.get('settings')?.describe().find(d => d.ns === ORCHESTRATOR_CONFIG_NS)
        if (fresh !== undefined) {
          this.revision = fresh.revision
          this.accepted = normalizeDecisionConfig(fresh.value)
        }
        this.statusText = t('orc.cfg.conflict')
      } else {
        const message = error instanceof Error ? error.message : String(error)
        this.statusText = t('orc.cfg.failed', { error: message })
      }
      this.rebuildPanel()
    } finally {
      this.saving = false
      this.tui.requestRender()
    }
  }

  invalidate(): void {
    this.subview?.invalidate()
    this.panel?.invalidate()
  }

  render(width: number): readonly string[] {
    if (this.subview !== undefined) return this.subview.render(width)
    if (overlayContentBudget(undefined, this.overlayPercent) !== this.builtBudget) this.rebuildPanel()
    return this.panel?.render(width) ?? []
  }

  handleInput(data: string): void {
    if (this.saving) return
    if (this.subview !== undefined) {
      this.subview.handleInput?.(data)
      return
    }
    this.panel?.handleInput(data)
  }
}

/**
 * Interactive Orchestrator configuration view built over `FieldPanel` +
 * `EditField` + `pickModel` (filtering out `dsh-orchestrator`).
 */
/**
 * Position of the `Decision layer` entry row in the main field table
 * (`rebuildPanel`). It is navigation, not a value: dispatch is positional, so
 * this constant is the single source of truth for both the row and the guard.
 */
const DECISION_ENTRY_INDEX = 3

export class OrchestratorConfigView implements Component {
  private readonly ctx: Context
  private readonly tui: TUI
  private readonly theme: TuiTheme
  private readonly cwd: string
  private readonly onExit: () => void
  private readonly onError: ((message: string) => void) | undefined
  private readonly overlayPercent: number
  /** Last derived overlay content budget; drives the resize re-derivation. */
  private builtBudget = 0

  private descriptor: SettingsDescriptor | undefined
  private writable = false
  private scope: string = GLOBAL_SCOPE
  private draft: { values: OrchestratorConfigDraft; revision: unknown } | undefined
  private statusText: string | undefined
  private saving = false
  private confirmDiscardEsc = false
  private subview: Component | undefined
  private fieldPanel: FieldPanel | undefined
  private selectedFieldIndex = 0

  constructor(options: OrchestratorConfigViewOptions) {
    this.ctx = options.ctx
    this.tui = options.tui
    this.theme = options.theme
    this.cwd = options.cwd ?? process.cwd()
    this.onExit = options.onExit
    this.onError = options.onError
    this.overlayPercent = options.overlayPercent ?? 0.85
    this.reloadDescriptor()
    // Default edit scope to the active workspace when per-workspace overrides
    // exist for it (matching the Web UI's workspace-aware convenience).
    const raw = this.descriptor?.value
    if (workspaceScopedOf(raw) && this.cwd !== '') {
      const matched = matchWorkspaceKey(workspaceOverridesOf(raw), this.cwd)
      if (matched !== undefined) this.scope = matched
    }
    this.rebuildPanel()
  }

  private reloadDescriptor(): void {
    const settings = this.ctx.get('settings')
    this.writable = settings?.writable === true
    this.descriptor = settings?.describe().find(d => d.ns === ORCHESTRATOR_CONFIG_NS)
  }

  private currentLayers(): {
    raw: Record<string, unknown>
    scoped: boolean
    overrides: WorkspaceOverridesMap
    globalDraft: OrchestratorConfigDraft
    effectiveScope: string
    scopedPath: string | undefined
    previousOverride: Record<string, unknown> | undefined
    accepted: OrchestratorConfigDraft
    values: OrchestratorConfigDraft
    dirty: boolean
  } {
    const raw = isObj(this.descriptor?.value) ? this.descriptor.value : {}
    const scoped = workspaceScopedOf(raw)
    const overrides = workspaceOverridesOf(raw)
    const globalDraft = normalizeOrchestratorConfig(raw)
    const scopedPath = scoped && this.scope !== GLOBAL_SCOPE ? this.scope : undefined
    const effectiveScope = scopedPath ?? GLOBAL_SCOPE
    const previousOverride = scopedPath === undefined ? undefined : (overrides[scopedPath] ?? {})
    const accepted = scopedPath === undefined
      ? globalDraft
      : appliedWorkspaceConfig(globalDraft, previousOverride)
    const values = this.draft !== undefined ? this.draft.values : accepted
    const dirty = this.draft !== undefined
    return {
      raw,
      scoped,
      overrides,
      globalDraft,
      effectiveScope,
      scopedPath,
      previousOverride,
      accepted,
      values,
      dirty,
    }
  }

  private editDraft(mutate: (current: OrchestratorConfigDraft) => OrchestratorConfigDraft): void {
    if (!this.writable) {
      this.statusText = t('orc.cfg.readOnly')
      this.tui.requestRender()
      return
    }
    this.confirmDiscardEsc = false
    this.statusText = undefined
    const { accepted } = this.currentLayers()
    const base = this.draft !== undefined
      ? this.draft.values
      : accepted
    this.draft = {
      values: mutate(base),
      revision: this.draft?.revision ?? this.descriptor?.revision,
    }
    this.rebuildPanel()
    this.tui.requestRender()
  }

  private rebuildPanel(): void {
    if (this.fieldPanel !== undefined) {
      this.selectedFieldIndex = this.fieldPanel.selectedIndex()
    }
    const fns = panelThemeFns(this.theme)
    const layers = this.currentLayers()
    const v = layers.values
    const scopeDisplay = layers.scopedPath === undefined
      ? t('orc.cfg.scopeGlobal')
      : layers.scopedPath

    const summaryLine = `${t('orc.cfg.currentTitle')}: ${layers.accepted.enabled ? '' : `${t('orc.cfg.currentOff')} · `}${formatOrchestratorRoute(layers.accepted.planner)} → ${formatOrchestratorRoute(layers.accepted.executor)}`
    const content: string[] = [
      summaryLine,
      `${t('orc.cfg.scopeLabel')}: ${scopeDisplay}${layers.dirty ? `   [${t('orc.cfg.dirty')}]` : ''}`,
    ]
    if (!this.writable) content.push(t('orc.cfg.readOnly'))

    const fields: FieldRow[] = [
      {
        key: t('orc.cfg.fieldWorkspaceScoped'),
        value: layers.scoped ? t('orc.cfg.on') : t('orc.cfg.off'),
        editable: this.writable,
      },
      {
        key: t('orc.cfg.fieldScope'),
        value: scopeDisplay,
        editable: this.writable && layers.scoped,
      },
      {
        key: t('orc.cfg.fieldEnabled'),
        value: v.enabled ? t('orc.cfg.on') : t('orc.cfg.off'),
        editable: this.writable,
      },
      {
        key: t('orc.cfg.dec.entry'),
        value: formatDecisionSummary(normalizeDecisionConfig(layers.raw)),
        // Navigation row: Enter always opens the subpage (browse-only under a
        // read-only profile), so the `✎` affordance is unconditional — every
        // other row gates it on `writable`, this one gates the EDIT, not the nav.
        editable: true,
      },
      {
        key: t('orc.cfg.fieldPlanner'),
        value: formatOrchestratorRoute(v.planner),
        editable: this.writable,
      },
      {
        key: t('orc.cfg.fieldExecutor'),
        value: formatOrchestratorRoute(v.executor),
        editable: this.writable,
      },
      {
        key: t('orc.cfg.fieldStepCap'),
        value: `${v.executorStepCap}  (${ORCHESTRATOR_LIMITS.executorStepCap.min}–${ORCHESTRATOR_LIMITS.executorStepCap.max})`,
        editable: this.writable,
      },
      {
        key: t('orc.cfg.fieldFailThreshold'),
        value: `${v.toolFailThreshold}  (${ORCHESTRATOR_LIMITS.toolFailThreshold.min}–${ORCHESTRATOR_LIMITS.toolFailThreshold.max})`,
        editable: this.writable,
      },
      {
        key: t('orc.cfg.fieldReviewRounds'),
        value: `${v.maxReviewRounds}  (${ORCHESTRATOR_LIMITS.maxReviewRounds.min}–${ORCHESTRATOR_LIMITS.maxReviewRounds.max})`,
        editable: this.writable,
      },
    ]

    // Same line budget as the Decision subpage: the 24-row terminal must never
    // slice the footer or the bottom rule off the main panel either.
    this.builtBudget = overlayContentBudget(undefined, this.overlayPercent)
    const chrome = 1 /* title */ + content.length /* no content gap */
      + 2 /* status */ + 1 /* blank */ + 1 /* footer */
    const maxBodyRows = Math.max(5, this.builtBudget - chrome)

    this.fieldPanel = new FieldPanel(this.theme, {
      title: fns.accent(BOLD + t('orc.cfg.title') + RESET),
      content,
      fields,
      preselect: this.selectedFieldIndex,
      onEdit: index => { this.handleEditField(index) },
      onCancel: () => { this.handleRequestClose() },
      footer: t('orc.cfg.footer'),
      maxBodyRows,
      contentGap: false,
      shortcuts: {
        s: () => { void this.save() },
        r: () => { this.discard() },
      },
      status: () => this.statusText,
    })
  }

  private handleRequestClose(): void {
    if (this.draft !== undefined && !this.confirmDiscardEsc) {
      this.confirmDiscardEsc = true
      this.statusText = t('orc.cfg.unsavedEsc')
      this.tui.requestRender()
      return
    }
    this.onExit()
  }

  private discard(): void {
    if (this.draft === undefined) {
      this.statusText = t('orc.cfg.noChanges')
      this.tui.requestRender()
      return
    }
    this.draft = undefined
    this.confirmDiscardEsc = false
    this.statusText = t('orc.cfg.discarded')
    this.rebuildPanel()
    this.tui.requestRender()
  }

  private handleEditField(index: number): void {
    const layers = this.currentLayers()
    // The Decision-layer entry (DECISION_ENTRY_INDEX) is BROWSE-ONLY navigation:
    // it must stay reachable under a read-only profile so the subpage can show
    // the current config and key status. Only value edits need write permission.
    if (index === DECISION_ENTRY_INDEX) {
      this.openDecisionLayer(layers.scopedPath === undefined)
      return
    }
    if (!this.writable) {
      this.statusText = t('orc.cfg.readOnly')
      this.tui.requestRender()
      return
    }
    switch (index) {
      case 0: {
        // Toggle workspaceScoped; resets scope to Global just like Web.
        const nextScoped = !layers.scoped
        this.scope = GLOBAL_SCOPE
        this.confirmDiscardEsc = false
        this.statusText = undefined
        const base = this.draft !== undefined && layers.scopedPath === undefined
          ? this.draft.values
          : layers.globalDraft
        this.draft = {
          values: { ...base, workspaceScoped: nextScoped },
          revision: this.descriptor?.revision,
        }
        this.rebuildPanel()
        this.tui.requestRender()
        break
      }
      case 1:
        if (!layers.scoped) {
          this.statusText = t('orc.cfg.scopeDisabledHint')
          this.tui.requestRender()
          return
        }
        this.openScopePicker()
        break
      case 2:
        this.editDraft(cur => ({ ...cur, enabled: !cur.enabled }))
        break
      case 4:
        void this.openRolePicker('planner')
        break
      case 5:
        void this.openRolePicker('executor')
        break
      case 6:
        this.openCountEditor('executorStepCap', t('orc.cfg.fieldStepCap'))
        break
      case 7:
        this.openCountEditor('toolFailThreshold', t('orc.cfg.fieldFailThreshold'))
        break
      case 8:
        this.openCountEditor('maxReviewRounds', t('orc.cfg.fieldReviewRounds'))
        break
      default:
        break
    }
  }

  /** Open the Decision-layer subpage (global-only; read-only under a workspace scope). */
  private openDecisionLayer(globalScope: boolean): void {
    const descriptor = this.descriptor
    if (descriptor === undefined) return
    this.subview = new DecisionLayerView({
      ctx: this.ctx,
      tui: this.tui,
      theme: this.theme,
      descriptor,
      overlayPercent: this.overlayPercent,
      writable: this.writable && globalScope,
      scopeOnly: !globalScope,
      readOnly: !this.writable,
      onExit: () => {
        this.subview = undefined
        // Discard path: reload the descriptor but deliberately do NOT adopt its
        // revision into the parent draft — an external write must still surface
        // as a conflict on the parent's next `s` instead of being skipped.
        this.reloadDescriptor()
        this.rebuildPanel()
        this.tui.requestRender()
      },
      onSaved: message => {
        this.subview = undefined
        this.reloadDescriptor()
        // The descriptor's revision moved; keep a parent draft in step so the
        // next `s` does not eat a spurious SettingsConflictError.
        if (this.draft !== undefined) this.draft = { ...this.draft, revision: this.descriptor?.revision }
        this.statusText = message
        this.rebuildPanel()
        this.tui.requestRender()
      },
    })
    this.tui.requestRender()
  }

  private openScopePicker(): void {
    const layers = this.currentLayers()
    const rows: ScopeRow[] = [
      { id: GLOBAL_SCOPE, label: t('orc.cfg.scopeGlobal'), description: t('orc.cfg.scopeGlobalDesc') },
    ]
    const seen = new Set<string>()
    if (this.cwd !== '') {
      const matched = matchWorkspaceKey(layers.overrides, this.cwd) ?? this.cwd
      seen.add(matched)
      rows.push({ id: matched, label: matched, description: t('orc.cfg.scopeCurrentCwd') })
    }
    for (const path of Object.keys(layers.overrides)) {
      if (seen.has(path)) continue
      seen.add(path)
      rows.push({ id: path, label: path, description: t('orc.cfg.scopeSaved') })
    }

    const columns: readonly TableColumn[] = autoColumns(
      [
        { key: 'label', title: t('orc.cfg.colScope'), cap: 48 },
        { key: 'description', title: t('orc.cfg.colNote') },
      ],
      rows,
      (row, key) => (key === 'description' ? row.description : row.label),
    )

    this.subview = new TablePanel<ScopeRow>(this.theme, {
      title: t('orc.cfg.scopePickerTitle'),
      columns,
      rows,
      renderCell: (row, col) => (col.key === 'description' ? row.description : row.label),
      preselect: Math.max(0, rows.findIndex(r => r.id === layers.effectiveScope)),
      onSelect: row => {
        this.subview = undefined
        this.draft = undefined
        this.confirmDiscardEsc = false
        this.statusText = undefined
        this.scope = row.id
        this.rebuildPanel()
        this.tui.requestRender()
      },
      onCancel: () => {
        this.subview = undefined
        this.tui.requestRender()
      },
    })
    this.tui.requestRender()
  }

  private async openRolePicker(role: RoleKey): Promise<void> {
    const layers = this.currentLayers()
    const current = layers.values[role]
    const currentSelection = current.provider !== '' && current.model !== ''
      ? {
          provider: current.provider,
          model: current.model,
          ...(current.effort === '' ? {} : { reasoningEffort: current.effort as never }),
        }
      : undefined
    const picked = await pickModel(
      this.ctx,
      this.tui,
      this.theme,
      currentSelection,
      () => { this.tui.requestRender() },
      undefined,
      { excludeProviders: [ORCHESTRATOR_PROVIDER] },
    )
    if (picked === undefined) {
      this.tui.requestRender()
      return
    }
    this.editDraft(cur => ({
      ...cur,
      [role]: {
        provider: picked.provider,
        model: picked.model,
        effort: picked.reasoningEffort === undefined ? '' : String(picked.reasoningEffort),
      },
    }))
  }

  private openCountEditor(key: LimitKey, title: string): void {
    const bounds = ORCHESTRATOR_LIMITS[key]
    const currentValue = this.currentLayers().values[key]
    this.subview = new EditField(this.tui, {
      title,
      subtitle: t('orc.cfg.countRangeHint', {
        min: String(bounds.min),
        max: String(bounds.max),
        fallback: String(bounds.fallback),
      }),
      initial: String(currentValue),
      parse: (text): ParseOutcome => {
        const trimmed = text.trim()
        if (trimmed === '') return { kind: 'keep' }
        if (!/^\d+$/.test(trimmed)) {
          return {
            kind: 'error',
            error: t('orc.cfg.errRange', { min: String(bounds.min), max: String(bounds.max) }),
          }
        }
        const n = Number(trimmed)
        if (!Number.isInteger(n) || n < bounds.min || n > bounds.max) {
          return {
            kind: 'error',
            error: t('orc.cfg.errRange', { min: String(bounds.min), max: String(bounds.max) }),
          }
        }
        return { kind: 'value', value: n }
      },
      onCommit: async outcome => {
        if (outcome.kind === 'value' && typeof outcome.value === 'number') {
          this.editDraft(cur => ({ ...cur, [key]: outcome.value as number }))
        }
        return undefined
      },
      onDone: () => {
        this.subview = undefined
        this.rebuildPanel()
        this.tui.requestRender()
      },
      onError: message => {
        this.statusText = message
        this.onError?.(message)
      },
    }, this.theme)
    this.tui.requestRender()
  }

  private async save(): Promise<void> {
    if (this.saving || !this.writable) return
    const settings = this.ctx.get('settings')
    if (settings === undefined || this.descriptor === undefined) {
      this.statusText = t('orc.cfg.unavailable')
      this.tui.requestRender()
      return
    }
    const layers = this.currentLayers()
    const next = layers.values
    const errors = validateOrchestratorConfig(next)
    if (errors.length > 0) {
      this.statusText = errors[0]
      this.tui.requestRender()
      return
    }
    const ops = layers.scopedPath === undefined
      ? diffOrchestratorOps(layers.accepted, next)
      : workspaceOrchestratorOps(layers.globalDraft, layers.scopedPath, next, layers.previousOverride)
    if (ops.length === 0) {
      this.draft = undefined
      this.confirmDiscardEsc = false
      this.statusText = t('orc.cfg.noChanges')
      this.rebuildPanel()
      this.tui.requestRender()
      return
    }

    this.saving = true
    this.confirmDiscardEsc = false
    this.statusText = t('orc.cfg.saving')
    this.tui.requestRender()
    const expectedRevision = (this.draft?.revision ?? this.descriptor.revision) as Parameters<typeof settings.mutate>[2]
    try {
      await settings.mutate(ORCHESTRATOR_CONFIG_NS, ops, expectedRevision)
      this.reloadDescriptor()
      this.draft = undefined
      this.statusText = layers.scopedPath === undefined
        ? t('orc.cfg.saved')
        : t('orc.cfg.savedWorkspace', { path: layers.scopedPath })
      this.rebuildPanel()
    } catch (error: unknown) {
      if (error instanceof SettingsConflictError || (error instanceof Error && error.name === 'SettingsConflictError')) {
        this.reloadDescriptor()
        if (this.draft !== undefined) {
          this.draft = { ...this.draft, revision: this.descriptor?.revision }
        }
        this.statusText = t('orc.cfg.conflict')
      } else {
        const message = error instanceof Error ? error.message : String(error)
        this.statusText = t('orc.cfg.failed', { error: message })
      }
    } finally {
      this.saving = false
      this.tui.requestRender()
    }
  }

  invalidate(): void {
    this.subview?.invalidate()
    this.fieldPanel?.invalidate()
  }

  render(width: number): readonly string[] {
    if (this.descriptor === undefined) {
      const fns = panelThemeFns(this.theme)
      return [
        fns.accent(BOLD + t('orc.cfg.title') + RESET),
        '',
        fns.muted(clipToWidth(t('orc.cfg.unavailable'), Math.max(10, width - 2))),
        '',
        fns.subtle(clipToWidth(t('panel.viewer.close'), Math.max(10, width - 2))),
      ]
    }
    if (this.subview !== undefined) return this.subview.render(width)
    // Resize: the budget is a function of the terminal height, so re-derive the
    // field window instead of keeping a stale one from the previous geometry.
    if (overlayContentBudget(undefined, this.overlayPercent) !== this.builtBudget) this.rebuildPanel()
    return this.fieldPanel?.render(width) ?? []
  }

  handleInput(data: string): void {
    if (this.saving) return
    if (this.descriptor === undefined) {
      const kb = getKeybindings()
      if (kb.matches(data, 'tui.select.cancel') || kb.matches(data, 'tui.select.confirm')) {
        this.onExit()
      }
      return
    }
    if (this.subview !== undefined) {
      this.subview.handleInput?.(data)
      return
    }
    this.fieldPanel?.handleInput(data)
  }
}

export interface OpenOrchestratorConfigOptions {
  readonly ctx: Context
  readonly tui: TUI
  readonly theme: TuiTheme
  readonly cwd?: string
  readonly restoreFocus: () => void
  readonly onError: (message: string) => void
}

/**
 * Open `/orchestrator config` as a standalone modal overlay. Resolves once closed.
 */
export function openOrchestratorConfigPanel(options: OpenOrchestratorConfigOptions): Promise<void> {
  return new Promise(resolve => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      host.close()
      options.restoreFocus()
      resolve()
    }
    const host = new PanelHost(options.tui, options.theme, message => {
      options.onError(message)
      if (!settled) {
        settled = true
        options.restoreFocus()
        resolve()
      }
    })
    const view = new OrchestratorConfigView({
      ctx: options.ctx,
      tui: options.tui,
      theme: options.theme,
      ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
      onExit: finish,
      onError: options.onError,
    })
    host.open(view, '85%', '85%')
  })
}
