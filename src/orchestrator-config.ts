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
  maxReviewRounds: { min: 1, max: 10, fallback: 2 },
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
  readonly onExit: () => void
  readonly onError?: (message: string) => void
}

interface ScopeRow {
  readonly id: string
  readonly label: string
  readonly description: string
}

/**
 * Interactive Orchestrator configuration view built over `FieldPanel` +
 * `EditField` + `pickModel` (filtering out `dsh-orchestrator`).
 */
export class OrchestratorConfigView implements Component {
  private readonly ctx: Context
  private readonly tui: TUI
  private readonly theme: TuiTheme
  private readonly cwd: string
  private readonly onExit: () => void
  private readonly onError: ((message: string) => void) | undefined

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

    this.fieldPanel = new FieldPanel(this.theme, {
      title: fns.accent(BOLD + t('orc.cfg.title') + RESET),
      content,
      fields,
      preselect: this.selectedFieldIndex,
      onEdit: index => { this.handleEditField(index) },
      onCancel: () => { this.handleRequestClose() },
      footer: t('orc.cfg.footer'),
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
    if (!this.writable) {
      this.statusText = t('orc.cfg.readOnly')
      this.tui.requestRender()
      return
    }
    const layers = this.currentLayers()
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
      case 3:
        void this.openRolePicker('planner')
        break
      case 4:
        void this.openRolePicker('executor')
        break
      case 5:
        this.openCountEditor('executorStepCap', t('orc.cfg.fieldStepCap'))
        break
      case 6:
        this.openCountEditor('toolFailThreshold', t('orc.cfg.fieldFailThreshold'))
        break
      case 7:
        this.openCountEditor('maxReviewRounds', t('orc.cfg.fieldReviewRounds'))
        break
      default:
        break
    }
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

  render(width: number): string[] {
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
