/**
 * `/agents` — manage agent definition markdown files and host registry toggles
 * (the dsh terminal counterpart of pi's fun-agent `/fun-agent-cfg` and zcode's
 * subagents page).
 *
 * Two layers, both built on the select-panel framework (src/panels.ts):
 *
 *   1. agent table (TablePanel) — one row per agent (markdown files plus the
 *      built-in external `agy` entry when exposed by `dsh-subagent-registry`
 *      and not shadowed by a user `agy.md`), five columns
 *      (state | name | model | deep | description), ↑↓/PgUp/PgDn navigate,
 *      Space/e toggle enabled state via host `dsh-subagent-registry` settings,
 *      Enter opens the agent.
 *   2. agent fields window (FieldPanel) — for markdown agents: title,
 *      description, editable enabled / model / thinking / deep rows, v opens
 *      the system prompt body; for external `agy`: editable enabled / model /
 *      thinking / background rows (no deep or body), Esc returns to table.
 *   3. subagent-limits panel (FieldPanel, `l` from the table) — the live
 *      `maxAgents` / `maxRounds` caps, editable and written straight to the
 *      `dsh-tui` settings namespace. Also the initial view when neither agent
 *      files nor external `agy` exist yet.
 *
 * Edits go through the workspace-scoped path: when this directory tree is
 * pinned to an existing profile, model/think edits land in that profile's
 * per-agent overrides ($DSH_HOME/model-profiles.json) and the frontmatter
 * baseline is untouched; otherwise they write the agent file's frontmatter
 * as before. The table and the fields window always show the COMPOSED
 * values (frontmatter baseline ⊕ pinned-profile overrides — what a spawned
 * agent actually gets), so an edit never looks like a no-op.
 * `deep` stays a frontmatter-only key (profiles have no deep override).
 * Enable/disable and external `agy` settings always persist through the host
 * `dsh-subagent-registry` settings namespace so `.md` files stay untouched.
 */

import { basename } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { LlmReasoningEffortInfo, ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import {
  SettingsConflictError,
  type SettingsForms,
  type SettingsPathOp,
} from '@deepseek-ai/dsh-settings'
import {
  getKeybindings,
  type Component,
  type OverlayHandle,
  type TUI,
} from '@earendil-works/pi-tui'
import {
  agentsDir,
  listAgentFiles,
  migrateLegacyAgentsDir,
  seedFromZcode,
  updateAgentFrontmatter,
  zcodeAgentsDir,
  type AgentFile,
  type AgentMeta,
} from './agent-manager.ts'
import {
  extractAgentSwitches,
  planAgentSwitchOps,
  resolveEffectiveAgentValues,
  type AgentEditPayload,
  type AgentSwitchEntry,
  type AgentValueSource,
  type EffectiveAgentValues,
} from './agent-runtime.ts'
import { EditField, type ParseOutcome } from './settings.ts'
import type { SubagentPolicyStats } from './subagent-policy.ts'
import { readOfficialSubagentLimits, readSubagentLimits, writeSubagentLimit } from './theme-settings.ts'
import {
  autoColumns,
  FieldPanel,
  PanelHost,
  TablePanel,
  type TableColumn,
  ViewerPanel,
} from './panels.ts'
import { openEffortPicker } from './selectors.ts'
import { ansiFg, BOLD, RESET, type TuiTheme } from './theme/index.ts'
import { clipToWidth } from './text.ts'
import { t } from './i18n/index.ts'

/** zcode-style 8-color label palette — GitHub-flavored hexes, per theme. */
const AGENT_COLORS: Record<string, string> = {
  red: '#d1242f',
  blue: '#0969da',
  green: '#1a7f37',
  yellow: '#9a6700',
  purple: '#8250df',
  orange: '#bc4c00',
  pink: '#bf3989',
  cyan: '#1b7c83',
}

/** Bright variants for the dark theme — the cmux GitHub Dark bright half
 * (#ffa198/#79c0ff/#56d364/#e3b341/#d2a8ff + GitHub emphasis orange/pink),
 * matching the theme palette's brightened status hues. */
const AGENT_COLORS_DARK: Record<string, string> = {
  red: '#ffa198',
  blue: '#79c0ff',
  green: '#56d364',
  yellow: '#e3b341',
  purple: '#d2a8ff',
  orange: '#ffa657',
  pink: '#f778ba',
  cyan: '#56d4dd',
}

/** The label-dot color for an agent color name under the active theme. */
function agentDotColor(theme: TuiTheme, name: string): string | undefined {
  const table = theme.palette.dark ? AGENT_COLORS_DARK : AGENT_COLORS
  return table[name]
}

/** Depth editor parse: empty = keep, otherwise a non-negative integer. */
function parseDeepInput(text: string): ParseOutcome {
  const trimmed = text.trim()
  if (trimmed === '') return { kind: 'keep' }
  if (!/^\d+$/.test(trimmed)) {
    return { kind: 'error', error: t('agentsmg.error.integer', { text: trimmed }) }
  }
  return { kind: 'value', value: Number(trimmed) }
}

/** Subagent-limit editor parse: empty = keep, otherwise a non-negative integer. */
function parseLimitInput(text: string): ParseOutcome {
  const trimmed = text.trim()
  if (trimmed === '') return { kind: 'keep' }
  if (!/^\d+$/.test(trimmed)) {
    return { kind: 'error', error: t('agentsmg.error.integer', { text: trimmed }) }
  }
  return { kind: 'value', value: Number(trimmed) }
}

/** Host settings namespace owned by `@aiwayds/dsh-subagent-registry`. */
export const SUBAGENT_REGISTRY_NS = 'dsh-subagent-registry'

/** Agent id of the built-in external ACP agent exposed by the registry. */
export const AGY_AGENT_NAME = 'agy'

/** Known `agy` model families offered by the built-in ACP integration. */
export const AGY_MODEL_FAMILIES: readonly string[] = [
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-4-argon',
  'gemini-4-hydrogen',
  'gemini-pro-orchestrator-neon',
  'gemini-pro-orchestrator',
  'gemini-pro-orchestrator-argon',
  'gemini-3.8-flash',
  'claude-opus-5-5',
  'claude-sonnet-5-5',
  'gpt-oss-120b-medium',
]

/** Supported reasoning/thinking tiers for external `agy`. */
export const AGY_THINKING_VALUES = ['low', 'medium', 'high', 'xhigh'] as const

/** Snapshot of host `dsh-subagent-registry` settings for the `/agents` UI. */
export interface SubagentRegistryState {
  available: boolean
  writable: boolean
  revision: number | undefined
  disabledAgents: string[]
  agyEnabled: boolean
  agyModel: string
  agyThinking: string
  agyBackground: boolean
  agentSwitches: Record<string, AgentSwitchEntry>
}

/** Result of mutating `dsh-subagent-registry` settings. */
export type RegistryMutateResult =
  | { ok: true; state: SubagentRegistryState }
  | { ok: false; error: string }

function normalizeStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (trimmed === '' || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

function isSettingsConflict(error: unknown): boolean {
  return error instanceof SettingsConflictError
    || (error instanceof Error && error.name === 'SettingsConflictError')
}

/**
 * Read the host `dsh-subagent-registry` settings slice defensively. Missing
 * service or namespace degrades to `available: false` (never throws).
 */
export function readSubagentRegistryState(ctx: Context): SubagentRegistryState {
  const settings = ctx.get('settings') as SettingsForms | undefined
  const descriptor = settings?.describe().find(d => d.ns === SUBAGENT_REGISTRY_NS)
  if (settings === undefined || descriptor === undefined) {
    return {
      available: false,
      writable: false,
      revision: undefined,
      disabledAgents: [],
      agyEnabled: false,
      agyModel: '',
      agyThinking: '',
      agyBackground: true,
      agentSwitches: {},
    }
  }
  const v = descriptor.value !== null && typeof descriptor.value === 'object'
    ? descriptor.value as Record<string, unknown>
    : {}
  const rawThinking = typeof v.agyThinking === 'string' ? v.agyThinking.trim() : ''
  const agyThinking = (AGY_THINKING_VALUES as readonly string[]).includes(rawThinking) ? rawThinking : ''
  return {
    available: true,
    writable: settings.writable !== false,
    revision: descriptor.revision,
    disabledAgents: normalizeStringList(v.disabledAgents),
    agyEnabled: typeof v.agyEnabled === 'boolean' ? v.agyEnabled : false,
    agyModel: typeof v.agyModel === 'string' ? v.agyModel.trim() : '',
    agyThinking,
    agyBackground: typeof v.agyBackground === 'boolean' ? v.agyBackground : true,
    agentSwitches: extractAgentSwitches(v.agentSwitches),
  }
}

/**
 * Pure transition for the `disabledAgents` list when toggling `name` to
 * `enabled`, preserving existing order cleanly.
 */
export function computeDisabledAgents(
  current: readonly string[],
  name: string,
  enabled: boolean,
): string[] {
  if (enabled) return current.filter(entry => entry !== name)
  return current.includes(name) ? [...current] : [...current, name]
}

/**
 * Mutate host `dsh-subagent-registry` settings with optimistic-concurrency
 * retry: on `SettingsConflictError`, re-reads `describe()` and rebuilds ops so
 * concurrent updates to other entries (like `disabledAgents`) are merged.
 */
export async function mutateSubagentRegistry(
  ctx: Context,
  buildOps: (state: SubagentRegistryState) => SettingsPathOp[],
): Promise<RegistryMutateResult> {
  const settings = ctx.get('settings') as SettingsForms | undefined
  const initial = readSubagentRegistryState(ctx)
  if (!initial.available || settings === undefined) {
    return { ok: false, error: t('agentsmg.error.registryUnavailable') }
  }
  if (!initial.writable) {
    return { ok: false, error: t('agentsmg.error.registryReadOnly') }
  }
  for (let attempt = 0; ; attempt++) {
    const current = readSubagentRegistryState(ctx)
    if (!current.available) {
      return { ok: false, error: t('agentsmg.error.registryUnavailable') }
    }
    const ops = buildOps(current)
    if (ops.length === 0) return { ok: true, state: current }
    try {
      await settings.mutate(SUBAGENT_REGISTRY_NS, ops, current.revision)
      return { ok: true, state: readSubagentRegistryState(ctx) }
    } catch (error) {
      if (isSettingsConflict(error)) {
        if (attempt === 0) continue
        return { ok: false, error: t('agentsmg.error.conflict') }
      }
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
}

/**
 * Toggle an agent enabled/disabled in `dsh-subagent-registry`. For external
 * `agy`, syncs both `agyEnabled` and `disabledAgents` atomically.
 */
export async function setAgentEnabled(
  ctx: Context,
  name: string,
  enabled: boolean,
  externalAgy = false,
): Promise<RegistryMutateResult> {
  return mutateSubagentRegistry(ctx, state => {
    if (externalAgy) {
      return [
        { op: 'set', path: ['agyEnabled'], value: enabled },
        { op: 'set', path: ['disabledAgents'], value: computeDisabledAgents(state.disabledAgents, AGY_AGENT_NAME, enabled) },
      ]
    }
    return [
      { op: 'set', path: ['disabledAgents'], value: computeDisabledAgents(state.disabledAgents, name, enabled) },
    ]
  })
}

/** Persist external `agy` model family (`''` clears to agy default). */
export async function setAgyModel(ctx: Context, model: string): Promise<RegistryMutateResult> {
  return mutateSubagentRegistry(ctx, () => [{ op: 'set', path: ['agyModel'], value: model }])
}

/** Persist external `agy` thinking tier (`''` clears to default). */
export async function setAgyThinking(ctx: Context, thinking: string): Promise<RegistryMutateResult> {
  return mutateSubagentRegistry(ctx, () => [{ op: 'set', path: ['agyThinking'], value: thinking }])
}

/** Persist external `agy` background execution flag. */
export async function setAgyBackground(ctx: Context, background: boolean): Promise<RegistryMutateResult> {
  return mutateSubagentRegistry(ctx, () => [{ op: 'set', path: ['agyBackground'], value: background }])
}

/** Persist per-agent model/thinking overrides to host `dsh-subagent-registry.agentSwitches`. */
export async function setAgentSwitch(
  ctx: Context,
  name: string,
  patch: AgentEditPayload,
): Promise<RegistryMutateResult> {
  return mutateSubagentRegistry(ctx, state => planAgentSwitchOps(name, patch, state.agentSwitches))
}

/** Unified `/agents` table row: markdown file or built-in external `agy`. */
type AgentListItem =
  | { kind: 'file'; file: AgentFile }
  | { kind: 'external-agy' }

interface PickerOption {
  value: string
  label: string
  description: string
}

/** The five agent-table columns under the auto layout: STATE/NAME/MODEL/DEEP fit
 *  the loaded agents (capped), DESCRIPTION runs to the right edge. The
 *  model cell shows the COMPOSED value (frontmatter ⊕ pinned profile). */
function agentColumns(
  items: readonly AgentListItem[],
  cell: (item: AgentListItem, key: string) => string,
): readonly TableColumn[] {
  return autoColumns(
    [
      { key: 'state', title: t('agentsmg.col.state'), cap: 10 },
      { key: 'name', title: t('agentsmg.col.name'), cap: 18 },
      { key: 'model', title: t('agentsmg.col.model'), cap: 30 },
      { key: 'deep', title: t('agentsmg.col.deep'), align: 'right' as const },
      { key: 'description', title: t('agentsmg.col.description') },
    ],
    items,
    cell,
  )
}

function itemName(item: AgentListItem): string {
  return item.kind === 'file' ? item.file.meta.name : AGY_AGENT_NAME
}

function itemEnabled(item: AgentListItem, registry: SubagentRegistryState): boolean | undefined {
  if (!registry.available) return undefined
  if (item.kind === 'external-agy') {
    return registry.agyEnabled && !registry.disabledAgents.includes(AGY_AGENT_NAME)
  }
  return !registry.disabledAgents.includes(item.file.meta.name)
}

function formatEnabledState(enabled: boolean | undefined): string {
  if (enabled === undefined) return '—'
  return enabled ? t('agentsmg.state.on') : t('agentsmg.state.off')
}

/** Format an effective model/thinking field value with its precedence source tag. */
function formatFieldWithSource(
  value: string,
  source: AgentValueSource,
  pin: string | undefined,
): string {
  if (source === 'switch') return t('agentsmg.source.switch', { value })
  if (source === 'profile') {
    return pin !== undefined
      ? t('agentsmg.source.profile', { value, name: pin })
      : t('agentsmg.source.profileUnnamed', { value })
  }
  if (source === 'frontmatter') return t('agentsmg.source.frontmatter', { value })
  return value
}

/** Cell text for one agent table row, model column runtime-effective (`switch > profile > frontmatter`). */
function agentCellFor(
  effective: ReadonlyMap<string, EffectiveAgentValues>,
  registry: SubagentRegistryState,
): (item: AgentListItem, column: { key: string }) => string {
  return (item, column) => {
    if (item.kind === 'external-agy') {
      switch (column.key) {
        case 'state': return formatEnabledState(itemEnabled(item, registry))
        case 'name': return t('agentsmg.externalName', { name: AGY_AGENT_NAME })
        case 'model': return registry.agyModel !== '' ? registry.agyModel : t('agentsmg.agyDefault')
        case 'deep': return '—'
        default: return t('agentsmg.agyDescription')
      }
    }
    const meta = item.file.meta
    switch (column.key) {
      case 'state': return formatEnabledState(itemEnabled(item, registry))
      case 'name': return meta.displayName ?? meta.name
      case 'model': return effective.get(meta.name)?.model ?? t('agentsmg.inherit')
      case 'deep': return String(meta.deep)
      default: return meta.description ?? ''
    }
  }
}

/** Shared single-stage TablePanel picker used by external `agy` model/thinking fields. */
function pickAgyOption(
  theme: TuiTheme,
  host: PanelHost,
  title: string,
  colHeader: string,
  options: readonly PickerOption[],
  currentValue: string,
): Promise<PickerOption | undefined> {
  return new Promise(resolve => {
    let settled = false
    const settleOnce = (picked: PickerOption | undefined): void => {
      if (settled) return
      settled = true
      resolve(picked)
    }
    const idx = options.findIndex(opt => opt.value === currentValue)
    const list = new TablePanel(theme, {
      title,
      columns: autoColumns(
        [{ key: 'label', title: colHeader, cap: 34 }, { key: 'description', title: t('agentsmg.col.description') }],
        options,
        (opt, key) => (key === 'description' ? opt.description : opt.label),
      ),
      rows: options,
      renderCell: (opt, column) => (column.key === 'description' ? opt.description : opt.label),
      preselect: idx >= 0 ? idx : 0,
      onSelect: opt => settleOnce(opt),
      onCancel: () => settleOnce(undefined),
    })
    const opened = host.open(list)
    if (opened === undefined) settleOnce(undefined)
  })
}

/** The colored-dot title line of the fields window. */
function agentTitle(theme: TuiTheme, meta: AgentMeta): string {
  const dotColor = agentDotColor(theme, meta.color ?? '')
  const dot = dotColor !== undefined ? ansiFg(dotColor) + '● ' + RESET : ''
  const name = clipToWidth(meta.displayName ?? meta.name, 100)
  return ansiFg(theme.palette.accent) + BOLD + `${dot}${name}` + RESET
}

/**
 * Flat `provider/model` picker for one agent — every route's models in one
 * list (the current frontmatter `model` is preselected), then — when that
 * model exposes reasoning levels — a think-level stage. Esc at either stage
 * cancels the whole change. `host` is the shared overlay lifecycle; the
 * stage-1 overlay is returned so the effort stage can hide it once it owns
 * focus.
 */
async function pickAgentModel(
  ctx: Context,
  tui: TUI,
  theme: TuiTheme,
  meta: AgentMeta,
  host: PanelHost,
): Promise<{ model: string; thinking: string | null } | undefined> {
  const llm = ctx.get('llm')
  if (llm === undefined) return undefined
  const models: Array<{ value: string; label: string; description?: string }> = []
  for (const provider of llm.listProviders()) {
    try {
      for (const model of await llm.listModels(provider.id)) {
        models.push({
          value: `${provider.id}/${model.id}`,
          label: model.name === '' ? model.id : model.name,
          description: provider.id,
        })
      }
    } catch { /* one provider's listing failure must not kill the picker */ }
  }
  if (models.length === 0) return undefined

  return new Promise(resolve => {
    // Settle-once guard replaces the old handler detachment (a stray Esc or
    // a second Enter while the effort stage resolves must not re-settle).
    let settled = false
    const settleOnce = (value: { model: string; thinking: string | null } | undefined): void => {
      if (settled) return
      settled = true
      resolve(value)
    }
    const list = new TablePanel(theme, {
      title: t('agentsmg.model.title'),
      // Auto layout: MODEL fits its content, PROVIDER runs to the edge.
      columns: autoColumns(
        [{ key: 'label', title: t('agentsmg.picker.colModel'), cap: 40 }, { key: 'description', title: t('agentsmg.picker.colProvider') }],
        models,
        (model, key) => (key === 'description' ? model.description ?? '' : model.label),
      ),
      rows: models,
      renderCell: (model, column) => (column.key === 'description' ? model.description ?? '' : model.label),
      preselect: meta.model === undefined ? undefined : Math.max(0, models.findIndex(model => model.value === meta.model)),
      onSelect: item => {
        void (async () => {
          const slash = item.value.indexOf('/')
          if (slash <= 0) {
            settleOnce({ model: item.value, thinking: null })
            return
          }
          const providerId = item.value.slice(0, slash)
          const modelId = item.value.slice(slash + 1)
          let efforts: readonly LlmReasoningEffortInfo[] | undefined
          try {
            efforts = (await llm.resolveModelInfo(providerId, modelId)).reasoning?.efforts
          } catch { /* an unresolvable model just skips the effort stage */ }
          if (efforts === undefined || efforts.length === 0) {
            settleOnce({ model: item.value, thinking: null })
            return
          }
          const current = meta.thinking as ReasoningEffortId | undefined
          const chosen = await openEffortPicker(
            tui, theme, efforts, current, () => {}, () => stage1?.hide(),
          )
          if (chosen === undefined) settleOnce(undefined)
          else if (chosen.effort === 'default') settleOnce({ model: item.value, thinking: null })
          else settleOnce({ model: item.value, thinking: chosen.effort })
        })()
      },
      onCancel: () => settleOnce(undefined),
    })
    const stage1 = host.open(list)
    if (stage1 === undefined) settleOnce(undefined)
  })
}

/**
 * Open the `/agents` manager. Resolves with a summary text when the user
 * made changes (or seeded agents) and exits, or `undefined` when nothing
 * changed. `preselect` jumps straight into one agent's fields window.
 * `getStats` optionally feeds the limits panel the live subagent-runtime
 * counters (the policy's admission snapshot) — omitted when the caller has
 * no policy handle (tests, foreign hosts).
 */
export async function openAgentManager(
  ctx: Context,
  tui: TUI,
  theme: TuiTheme,
  restoreFocus: () => void,
  preselect?: string,
  getStats?: () => SubagentPolicyStats,
): Promise<string | undefined> {
  const dir = agentsDir()
  migrateLegacyAgentsDir(dir)
  const seed = seedFromZcode(dir)
  const { agents, broken } = listAgentFiles(dir)

  const cwd = process.cwd()
  let registry = readSubagentRegistryState(ctx)
  /** Effective runtime value per agent (`switch > profile > frontmatter`), resolved
   *  on open and after each edit — never inside a render callback (iron
   *  rule 1: no I/O in render). */
  const effective: Map<string, EffectiveAgentValues> = new Map()
  const refreshEffective = (): void => {
    effective.clear()
    const switches = registry.available ? registry.agentSwitches : undefined
    for (const agent of agents) {
      effective.set(agent.meta.name, resolveEffectiveAgentValues(agent.meta.name, {
        model: agent.meta.model ?? null,
        thinking: agent.meta.thinking ?? null,
      }, switches, { startDir: cwd }))
    }
  }
  refreshEffective()
  // Any user-owned `agy.md` (valid OR broken) shadows the built-in external `agy` row.
  const hasUserAgyFile =
    agents.some(agent => agent.meta.name === AGY_AGENT_NAME) ||
    broken.some(entry => basename(entry.path, '.md') === AGY_AGENT_NAME)
  const items: AgentListItem[] = [
    ...agents.map((file): AgentListItem => ({ kind: 'file', file })),
    ...(registry.available && !hasUserAgyFile ? [{ kind: 'external-agy' as const }] : []),
  ]

  const changed: string[] = []
  let tableStatus: string | undefined
  let detailStatus: string | undefined
  let limitsStatus: string | undefined
  let pendingPreselect = preselect
  let toggling = false
  /** Settles the manager promise (assigned inside the executor below). */
  let settle: ((value: string | undefined) => void) | undefined
  /** The fields-window overlay handle (for effort-stage afterShow). */
  let fieldsHandle: OverlayHandle | undefined

  const host = new PanelHost(tui, theme, message => {
    restoreFocus()
    settle?.(t('agentsmg.openFailed', { message }))
  })

  return new Promise(resolve => {
    settle = resolve

    const recordChanged = (name: string): void => {
      if (!changed.includes(name)) changed.push(name)
    }

    const showTable = (focusName?: string): void => {
      registry = readSubagentRegistryState(ctx)
      refreshEffective()
      const targetName = focusName ?? pendingPreselect
      pendingPreselect = undefined
      const preselectIndex = targetName === undefined
        ? undefined
        : items.findIndex(item => itemName(item) === targetName)
      const renderCell = agentCellFor(effective, registry)
      const table: TablePanel<AgentListItem> = new TablePanel(theme, {
        title: t('agentsmg.title'),
        columns: agentColumns(items, (item, key) => renderCell(item, { key })),
        rows: items,
        renderCell,
        preselect: preselectIndex !== undefined && preselectIndex >= 0 ? preselectIndex : undefined,
        dimRow: item => itemEnabled(item, registry) === false,
        status: () => tableStatus,
        footer: t('agentsmg.tableFooter'),
        // Defensive: an empty table (never shown, but guards the round-trip)
        // must not hand `undefined` to showFields.
        onSelect: item => {
          if (item === undefined) return
          detailStatus = undefined
          if (item.kind === 'external-agy') showAgyFields()
          else showFields(item.file)
        },
        onCancel: () => closeManager(),
        shortcuts: {
          ' ': () => void toggleTableRow(table.selectedRow()),
          e: () => void toggleTableRow(table.selectedRow()),
          l: showLimits,
        },
      })
      host.open(table)
    }

    const toggleTableRow = async (item: AgentListItem | undefined): Promise<void> => {
      if (item === undefined || toggling) return
      const name = itemName(item)
      const nextEnabled = !(itemEnabled(item, registry) ?? false)
      toggling = true
      let result: RegistryMutateResult
      try {
        result = await setAgentEnabled(ctx, name, nextEnabled, item.kind === 'external-agy')
      } finally {
        toggling = false
      }
      if (!result.ok) {
        tableStatus = `✘ ${result.error}`
        showTable(name)
        return
      }
      registry = result.state
      recordChanged(name)
      tableStatus = t('agentsmg.savedEnabled', {
        name,
        state: nextEnabled ? t('agentsmg.state.on') : t('agentsmg.state.off'),
      })
      showTable(name)
    }

    const closeManager = (): void => {
      host.close()
      restoreFocus()
      if (changed.length > 0) {
        const seededNote = seed.seeded > 0
          ? t('agentsmg.seededNote', { n: seed.seeded, dir: zcodeAgentsDir() })
          : ''
        resolve(t('agentsmg.updated', { list: changed.join(', '), note: seededNote }))
      } else {
        resolve(seed.seeded > 0
          ? t('agentsmg.seededOnly', { n: seed.seeded, dir: zcodeAgentsDir() })
          : undefined)
      }
    }

    const showFields = (agent: AgentFile, preselectField?: number): void => {
      registry = readSubagentRegistryState(ctx)
      refreshEffective()
      const meta = agent.meta
      const eff = effective.get(meta.name)
      const enabled = registry.available ? !registry.disabledAgents.includes(meta.name) : undefined
      const enabledValue = enabled === undefined
        ? t('agentsmg.state.unavailable')
        : enabled ? t('agentsmg.state.on') : t('agentsmg.state.off')
      const content = (meta.description ?? t('agentsmg.noDescription')).split('\n')
      content.push(
        registry.available
          ? t('agentsmg.target.switch')
          : t('agentsmg.target.switchUnavailable'),
      )
      if (registry.available && !registry.writable) {
        content.push(t('agentsmg.error.registryReadOnly'))
      }
      const canMutateRegistry = registry.available && registry.writable
      const modelValue = eff?.model !== undefined
        ? formatFieldWithSource(eff.model, eff.modelSource, eff.pin)
        : t('agentsmg.inheritDefault')
      const thinkingValue = eff?.thinking !== undefined
        ? formatFieldWithSource(eff.thinking, eff.thinkingSource, eff.pin)
        : t('agentsmg.inherit')
      const fields = [
        { key: 'enabled', value: enabledValue, editable: canMutateRegistry },
        { key: 'model', value: modelValue, editable: canMutateRegistry },
        { key: 'thinking', value: thinkingValue, editable: canMutateRegistry },
        { key: 'deep', value: String(meta.deep), editable: true },
      ]
      const toggleFileEnabled = async (): Promise<void> => {
        if (toggling) return
        const nextEnabled = !(enabled ?? false)
        toggling = true
        let result: RegistryMutateResult
        try {
          result = await setAgentEnabled(ctx, meta.name, nextEnabled, false)
        } finally {
          toggling = false
        }
        if (!result.ok) {
          detailStatus = `✘ ${result.error}`
          showFields(agent, 0)
          return
        }
        registry = result.state
        recordChanged(meta.name)
        detailStatus = t('agentsmg.savedEnabled', {
          name: meta.name,
          state: nextEnabled ? t('agentsmg.state.on') : t('agentsmg.state.off'),
        })
        showFields(agent, 0)
      }
      const view = new FieldPanel(theme, {
        title: agentTitle(theme, meta),
        content,
        fields,
        preselect: preselectField,
        status: () => detailStatus,
        footer: t('agentsmg.fieldsFooter'),
        shortcuts: {
          ' ': () => void toggleFileEnabled(),
          e: () => void toggleFileEnabled(),
          m: () => void changeModel(agent),
          t: () => void changeThinking(agent),
          d: () => showDeepEditor(agent),
          v: () => showBody(agent),
        },
        onEdit: index => {
          if (index === 0) void toggleFileEnabled()
          else if (index === 1) void changeModel(agent)
          else if (index === 2) void changeThinking(agent)
          else showDeepEditor(agent)
        },
        onCancel: () => showTable(meta.name),
      })
      fieldsHandle = host.open(view)
    }

    const showAgyFields = (preselectField?: number): void => {
      registry = readSubagentRegistryState(ctx)
      const agyEnabled = registry.agyEnabled && !registry.disabledAgents.includes(AGY_AGENT_NAME)
      const content = [
        t('agentsmg.agyDescription'),
        t('agentsmg.agyTarget'),
        ...(!registry.writable ? [t('agentsmg.error.registryReadOnly')] : []),
      ]
      const fields = [
        { key: 'enabled', value: agyEnabled ? t('agentsmg.state.on') : t('agentsmg.state.off'), editable: registry.writable },
        { key: 'model', value: registry.agyModel !== '' ? registry.agyModel : t('agentsmg.agyDefault'), editable: registry.writable },
        { key: 'thinking', value: registry.agyThinking !== '' ? registry.agyThinking : t('agentsmg.defaultOption'), editable: registry.writable },
        { key: 'background', value: registry.agyBackground ? t('agentsmg.on') : t('agentsmg.off'), editable: registry.writable },
      ]
      const toggleAgyEnabled = async (): Promise<void> => {
        if (toggling) return
        const nextEnabled = !agyEnabled
        toggling = true
        let result: RegistryMutateResult
        try {
          result = await setAgentEnabled(ctx, AGY_AGENT_NAME, nextEnabled, true)
        } finally {
          toggling = false
        }
        if (!result.ok) {
          detailStatus = `✘ ${result.error}`
          showAgyFields(0)
          return
        }
        registry = result.state
        recordChanged(AGY_AGENT_NAME)
        detailStatus = t('agentsmg.savedEnabled', {
          name: AGY_AGENT_NAME,
          state: nextEnabled ? t('agentsmg.state.on') : t('agentsmg.state.off'),
        })
        showAgyFields(0)
      }
      const changeAgyModel = async (): Promise<void> => {
        if (!registry.writable) {
          detailStatus = `✘ ${t('agentsmg.error.registryReadOnly')}`
          showAgyFields(1)
          return
        }
        const options: PickerOption[] = [
          { value: '', label: t('agentsmg.agyDefault'), description: t('agentsmg.agyModel.defaultDesc') },
          ...AGY_MODEL_FAMILIES.map(family => ({
            value: family,
            label: family,
            description: t('agentsmg.agyModel.familyDesc'),
          })),
        ]
        if (registry.agyModel !== '' && !AGY_MODEL_FAMILIES.includes(registry.agyModel)) {
          options.push({
            value: registry.agyModel,
            label: registry.agyModel,
            description: t('agentsmg.agyModel.familyDesc'),
          })
        }
        const picked = await pickAgyOption(
          theme, host, t('agentsmg.agyModel.title'), t('agentsmg.picker.colModel'), options, registry.agyModel,
        )
        if (picked === undefined) {
          showAgyFields(1)
          return
        }
        const result = await setAgyModel(ctx, picked.value)
        if (!result.ok) {
          detailStatus = `✘ ${result.error}`
          showAgyFields(1)
          return
        }
        registry = result.state
        recordChanged(AGY_AGENT_NAME)
        detailStatus = t('agentsmg.savedModel', {
          name: AGY_AGENT_NAME,
          model: picked.value !== '' ? picked.value : t('agentsmg.agyDefault'),
          think: '',
          scope: '',
        })
        showAgyFields(1)
      }
      const changeAgyThinking = async (): Promise<void> => {
        if (!registry.writable) {
          detailStatus = `✘ ${t('agentsmg.error.registryReadOnly')}`
          showAgyFields(2)
          return
        }
        const options: PickerOption[] = [
          { value: '', label: t('agentsmg.defaultOption'), description: t('agentsmg.agyThinking.defaultDesc') },
          ...AGY_THINKING_VALUES.map(id => ({ value: id, label: id, description: '' })),
        ]
        const picked = await pickAgyOption(
          theme, host, t('agentsmg.agyThinking.title'), t('sel.col.effort'), options, registry.agyThinking,
        )
        if (picked === undefined) {
          showAgyFields(2)
          return
        }
        const result = await setAgyThinking(ctx, picked.value)
        if (!result.ok) {
          detailStatus = `✘ ${result.error}`
          showAgyFields(2)
          return
        }
        registry = result.state
        recordChanged(AGY_AGENT_NAME)
        detailStatus = t('agentsmg.savedThink', {
          name: AGY_AGENT_NAME,
          effort: picked.value !== '' ? picked.value : t('agentsmg.defaultOption'),
          scope: '',
        })
        showAgyFields(2)
      }
      const toggleAgyBackground = async (): Promise<void> => {
        if (toggling) return
        const nextBg = !registry.agyBackground
        toggling = true
        let result: RegistryMutateResult
        try {
          result = await setAgyBackground(ctx, nextBg)
        } finally {
          toggling = false
        }
        if (!result.ok) {
          detailStatus = `✘ ${result.error}`
          showAgyFields(3)
          return
        }
        registry = result.state
        recordChanged(AGY_AGENT_NAME)
        detailStatus = t('agentsmg.savedBackground', {
          name: AGY_AGENT_NAME,
          value: nextBg ? t('agentsmg.on') : t('agentsmg.off'),
        })
        showAgyFields(3)
      }
      const view = new FieldPanel(theme, {
        title: ansiFg(theme.palette.accent) + BOLD + t('agentsmg.externalName', { name: AGY_AGENT_NAME }) + RESET,
        content,
        fields,
        preselect: preselectField,
        status: () => detailStatus,
        footer: t('agentsmg.agyFieldsFooter'),
        shortcuts: {
          ' ': () => void toggleAgyEnabled(),
          e: () => void toggleAgyEnabled(),
          m: () => void changeAgyModel(),
          t: () => void changeAgyThinking(),
          d: () => void toggleAgyBackground(),
          b: () => void toggleAgyBackground(),
        },
        onEdit: index => {
          if (index === 0) void toggleAgyEnabled()
          else if (index === 1) void changeAgyModel()
          else if (index === 2) void changeAgyThinking()
          else void toggleAgyBackground()
        },
        onCancel: () => showTable(AGY_AGENT_NAME),
      })
      fieldsHandle = host.open(view)
    }

    /** The agent meta as the user sees it: composed values feed the picker's
     *  preselect (a profile override is what the fields window shows). */
    const effectiveMeta = (agent: AgentFile): AgentMeta => {
      const eff = effective.get(agent.meta.name)
      return eff === undefined
        ? agent.meta
        : { ...agent.meta, model: eff.model, thinking: eff.thinking }
    }

    const changeModel = async (agent: AgentFile): Promise<void> => {
      registry = readSubagentRegistryState(ctx)
      if (!registry.available) {
        detailStatus = `✘ ${t('agentsmg.error.registryUnavailable')}`
        showFields(agent, 1)
        return
      }
      if (!registry.writable) {
        detailStatus = `✘ ${t('agentsmg.error.registryReadOnly')}`
        showFields(agent, 1)
        return
      }
      const picked = await pickAgentModel(ctx, tui, theme, effectiveMeta(agent), host)
      if (picked === undefined) {
        showFields(agent, 1)
        return
      }
      const result = await setAgentSwitch(ctx, agent.meta.name, {
        model: picked.model,
        thinking: picked.thinking,
      })
      if (!result.ok) {
        detailStatus = `✘ ${result.error}`
        showFields(agent, 1)
        return
      }
      registry = result.state
      refreshEffective()
      recordChanged(agent.meta.name)
      const thinkText = picked.thinking !== null ? t('agentsmg.thinkSuffix', { effort: picked.thinking }) : ''
      detailStatus = t('agentsmg.savedModel', {
        name: agent.meta.name,
        model: picked.model,
        think: thinkText,
        scope: t('agentsmg.scopeNoteSwitch'),
      })
      showFields(agent, 1)
    }

    const changeThinking = async (agent: AgentFile): Promise<void> => {
      registry = readSubagentRegistryState(ctx)
      if (!registry.available) {
        detailStatus = `✘ ${t('agentsmg.error.registryUnavailable')}`
        showFields(agent, 2)
        return
      }
      if (!registry.writable) {
        detailStatus = `✘ ${t('agentsmg.error.registryReadOnly')}`
        showFields(agent, 2)
        return
      }
      const model = effective.get(agent.meta.name)?.model
      if (model === undefined) {
        detailStatus = t('agentsmg.error.noModel')
        showFields(agent, 2)
        return
      }
      const llm = ctx.get('llm')
      if (llm === undefined) {
        detailStatus = t('agentsmg.error.noLlm')
        showFields(agent, 2)
        return
      }
      const slash = model.indexOf('/')
      if (slash <= 0) {
        detailStatus = t('agentsmg.error.noThinkLevels', { model })
        showFields(agent, 2)
        return
      }
      let efforts: readonly LlmReasoningEffortInfo[] | undefined
      try {
        efforts = (await llm.resolveModelInfo(model.slice(0, slash), model.slice(slash + 1))).reasoning?.efforts
      } catch {
        efforts = undefined
      }
      if (efforts === undefined || efforts.length === 0) {
        detailStatus = t('agentsmg.error.modelNoThink', { model })
        showFields(agent, 2)
        return
      }
      const currentEffort = effective.get(agent.meta.name)?.thinking as ReasoningEffortId | undefined
      const chosen = await openEffortPicker(
        tui, theme, efforts, currentEffort, () => {}, () => fieldsHandle?.hide(),
      )
      if (chosen === undefined) {
        showFields(agent, 2)
        return
      }
      const thinking = chosen.effort === 'default' ? null : chosen.effort
      const result = await setAgentSwitch(ctx, agent.meta.name, { thinking })
      if (!result.ok) {
        detailStatus = `✘ ${result.error}`
        showFields(agent, 2)
        return
      }
      registry = result.state
      refreshEffective()
      recordChanged(agent.meta.name)
      detailStatus = t('agentsmg.savedThink', {
        name: agent.meta.name,
        effort: thinking ?? t('agentsmg.inheritWord'),
        scope: t('agentsmg.scopeNoteSwitch'),
      })
      showFields(agent, 2)
    }

    const showDeepEditor = (agent: AgentFile): void => {
      let committed = false
      const field = new EditField(tui, {
        title: t('agentsmg.deep.title', { name: agent.meta.displayName ?? agent.meta.name }),
        subtitle: t('agentsmg.deep.subtitle'),
        initial: String(agent.meta.deep),
        parse: parseDeepInput,
        onCommit: async parsed => {
          if (parsed.kind !== 'value') return undefined
          const n = parsed.value as number
          const error = updateAgentFrontmatter(agent.path, { deep: n })
          if (error !== undefined) return { error }
          agent.meta.deep = n
          committed = true
          return { notice: t('agentsmg.deep.saved', { n }) }
        },
        onDone: () => {
          // onDone fires on every terminal transition (commit, keep, Esc) —
          // only a real commit counts as a change.
          if (committed) {
            if (!changed.includes(agent.meta.name)) changed.push(agent.meta.name)
            detailStatus = t('agentsmg.deep.status', { name: agent.meta.name, n: agent.meta.deep })
          }
          showFields(agent)
        },
        onError: message => { detailStatus = `✘ ${message}` },
      }, theme)
      host.open(field)
    }

    const showBody = (agent: AgentFile): void => {
      host.open(new ViewerPanel(theme, {
        title: t('agentsmg.body.title', { name: agent.meta.displayName ?? agent.meta.name }),
        lines: agent.body.split('\n'),
        footer: t('agentsmg.body.footer'),
        onClose: () => showFields(agent),
      }))
    }

    /**
     * The subagent-limits panel: the live `maxAgents` / `maxRounds` values
     * (0 = unlimited), editable like the field rows, plus two READ-ONLY rows
     * mirroring the official dsh-subagent plugin's 0.1.7 caps
     * (`maxActiveSubagents` / `maxDepth`, read through the settings forms —
     * editable in /settings, not here; an unreadable entry shows n/a).
     * Esc returns to the table — from here the limits are reachable even
     * with no agent files at all.
     */
    const showLimits = (): void => {
      const limits = readSubagentLimits(ctx)
      const official = readOfficialSubagentLimits(ctx)
      const stats = getStats?.()
      const fields = [
        { key: 'maxAgents', value: t('agentsmg.limits.maxAgents', { n: limits.maxAgents }), editable: true },
        { key: 'maxRounds', value: t('agentsmg.limits.maxRounds', { n: limits.maxRounds }), editable: true },
        { key: 'maxRoundsGrace', value: t('agentsmg.limits.maxRoundsGrace', { n: limits.maxRoundsGrace }), editable: true },
        { key: 'disableSubagent', value: t('agentsmg.limits.disableSubagent', { value: limits.disableSubagent ? t('agentsmg.on') : t('agentsmg.off') }), editable: true },
        { key: 'registeredOnly', value: t('agentsmg.limits.registeredOnly', { value: limits.registeredOnly ? t('agentsmg.on') : t('agentsmg.off') }), editable: true },
        {
          key: 'maxActiveSubagents',
          value: t('agentsmg.limits.maxActiveSubagents', { n: official.maxActiveSubagents ?? t('agentsmg.limits.unread') }),
          editable: false,
        },
        {
          key: 'maxDepth',
          value: t('agentsmg.limits.maxDepth', { n: official.maxDepth ?? t('agentsmg.limits.unread') }),
          editable: false,
        },
      ]
      const content: string[] = [
        t('agentsmg.limits.intro'),
        t('agentsmg.limits.officialNote'),
        ...(stats !== undefined
          ? [t('agentsmg.limits.runtime', {
              live: stats.live,
              allowed: stats.allowed,
              denied: stats.denied,
              pruned: stats.pruned,
              inFlight: stats.inFlight,
            })]
          : []),
        ...(agents.length === 0
          ? [t('agentsmg.limits.noAgents', { dir }),
              ...(broken.length > 0 ? [t('agentsmg.limits.broken', { n: broken.length })] : [])]
          : []),
      ]
      const panel = new FieldPanel(theme, {
        title: ansiFg(theme.palette.accent) + BOLD + t('agentsmg.limits.title') + RESET,
        content,
        fields,
        status: () => limitsStatus,
        footer: t('agentsmg.limits.footer'),
        shortcuts: { d: () => void toggleDisableSubagent(), r: () => void toggleRegisteredOnly() },
        onEdit: index => {
          if (index === 3) toggleDisableSubagent()
          else if (index === 4) toggleRegisteredOnly()
          else if (index >= 5) {
            // Read-only mirror of the official subagent plugin's own config.
            limitsStatus = t('agentsmg.limits.officialReadOnly')
          }
          else editLimit(index === 0 ? 'maxAgents' : index === 1 ? 'maxRounds' : 'maxRoundsGrace')
        },
        // With neither markdown agents nor external `agy` the table is empty
        // — Esc then closes the whole manager.
        onCancel: () => (items.length === 0 ? closeManager() : showTable()),
      })
      host.open(panel)
    }

    /**
     * EditField for one subagent limit: a non-negative integer, 0 = unlimited,
     * empty keeps the current value. A commit writes the setting live — the
     * policy reads `readSubagentLimits` at its next decision point.
     */
    const editLimit = (key: 'maxAgents' | 'maxRounds' | 'maxRoundsGrace'): void => {
      const current = readSubagentLimits(ctx)[key]
      let committed = false
      const field = new EditField(tui, {
        title: t('agentsmg.limit.title', { key, current }),
        subtitle: t('agentsmg.limit.subtitle'),
        initial: String(current),
        parse: parseLimitInput,
        onCommit: async parsed => {
          if (parsed.kind !== 'value') return undefined
          const n = parsed.value as number
          const error = await writeSubagentLimit(ctx, key, n)
          if (error !== undefined) return { error }
          committed = true
          return undefined
        },
        onDone: () => {
          // onDone fires on every terminal transition (commit, keep, Esc) —
          // only a real commit counts and flashes the status line.
          if (committed) {
            const n = readSubagentLimits(ctx)[key]
            limitsStatus = t('agentsmg.limit.saved', { key, n })
          }
          showLimits()
        },
        onError: message => { limitsStatus = `✘ ${message}` },
      }, theme)
      host.open(field)
    }

    /**
     * Toggle the native `subagent` tool on/off (Enter on the disableSubagent
     * row, or the `d` shortcut). Flips the live setting — the guard reads it
     * at the next subagent call, and the tool-hide applies to agents created
     * afterwards. The status line flashes the committed state.
     */
    const toggleDisableSubagent = async (): Promise<void> => {
      const next = !readSubagentLimits(ctx).disableSubagent
      const error = await writeSubagentLimit(ctx, 'disableSubagent', next)
      limitsStatus = error !== undefined
        ? `✘ ${error}`
        : next
          ? t('agentsmg.subagent.enabled')
          : t('agentsmg.subagent.disabled')
      showLimits()
    }

    /**
     * Toggle the registeredOnly fence (the `r` shortcut / the 5th field
     * row): on, every spawn tool except `use_agent` is denied, so children
     * may only ever be backed by a registered agent definition. The live
     * read means the next spawn call is already fenced.
     */
    const toggleRegisteredOnly = async (): Promise<void> => {
      const next = !readSubagentLimits(ctx).registeredOnly
      const error = await writeSubagentLimit(ctx, 'registeredOnly', next)
      limitsStatus = error !== undefined
        ? `✘ ${error}`
        : next
          ? t('agentsmg.fence.on')
          : t('agentsmg.fence.off')
      showLimits()
    }

    // Neither markdown agents nor external `agy`? Open straight into limits
    // so maxAgents/maxRounds stay configurable before any agent exists.
    if (items.length === 0) showLimits()
    else showTable()
  })
}
