/**
 * Decision-layer configuration: the pure layer behind the Decision subpage of
 * `/orchestrator config`.
 *
 * The constants and the normalize/validate rules mirror `dsh-orchestrator`'s
 * own tables (`src/config.ts` and `src/decision/backends.ts`). They are copied
 * rather than imported on purpose: the plugin's `exports` map does not expose
 * them, and `/orchestrator status` needs a live agent, which a read-only config
 * panel must not mint. Keep this file in lockstep with those sources — a new
 * backend there needs an entry here.
 *
 * Nothing in this module ever returns, logs or formats a key value: the probe
 * answers with the *source* that would supply one.
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { SettingsPathOp } from '@deepseek-ai/dsh-settings'
import { t } from './i18n/index.ts'

/** How the review call site uses its verdict (mirror of `DecisionReviewMode`). */
export type DecisionReviewMode = 'hint' | 'gate'

/** Backends the config UI offers; `zen` is reserved on the host and absent from the schema. */
export type DecisionBackendName = 'native' | 'go'

/** Integer bounds for the two numeric decision fields (threshold is a ratio, handled apart). */
export const DECISION_LIMITS = {
  decisionTimeoutMs: { min: 100, max: 60000, fallback: 3000 },
  decisionLogRetentionDays: { min: 1, max: 30, fallback: 7 },
} as const

export type DecisionLimitKey = keyof typeof DECISION_LIMITS

/** One backend's constants (the four key-related fields are why this table exists). */
export interface DecisionBackendSpec {
  readonly name: DecisionBackendName
  readonly keyEnv: string
  readonly credentialRef: string
  readonly keychainService: string
  readonly keychainByDefault: boolean
  readonly defaultModel: string
}

/** Mirror of `dsh-orchestrator/src/decision/backends.ts` (reserved `zen` omitted). */
export const DECISION_BACKENDS: Readonly<Record<DecisionBackendName, DecisionBackendSpec>> = {
  native: {
    name: 'native',
    keyEnv: 'TYPESAFE_API_KEY',
    credentialRef: '',
    keychainService: 'typesafe.ai',
    keychainByDefault: true,
    defaultModel: 'jev-1.13.0',
  },
  go: {
    name: 'go',
    keyEnv: 'OPENCODE_GO_API_KEY',
    credentialRef: 'OPENCODE_GO_API_KEY',
    keychainService: 'opencode-go',
    keychainByDefault: true,
    defaultModel: 'jev-1.14',
  },
}

/**
 * The model ids each backend may serve. `gemini-decision-1` is gateway-only:
 * `modelFor` rejects the native pairing, which would otherwise fail open on
 * every call with nothing in the status line to explain it.
 */
export const DECISION_MODELS_BY_BACKEND: Readonly<Record<DecisionBackendName, readonly string[]>> = {
  native: ['', 'jev-1.13.0', 'jev-1.14'],
  go: ['', 'jev-1.14', 'gemini-decision-1'],
}

/** Every decision key this page owns; the one list diff and validation walk. */
export const DECISION_FIELDS = [
  'decisionEnabled',
  'decisionClassify',
  'decisionReview',
  'decisionGoal',
  'decisionBackend',
  'decisionModel',
  'decisionTimeoutMs',
  'decisionReviewMode',
  'decisionReviewThreshold',
  'decisionLogRetentionDays',
] as const

export type DecisionFieldKey = (typeof DECISION_FIELDS)[number]

/** A complete decision-layer draft, normalized from the settings value. */
export interface DecisionConfigDraft {
  readonly decisionEnabled: boolean
  readonly decisionClassify: boolean
  readonly decisionReview: boolean
  readonly decisionGoal: boolean
  readonly decisionBackend: DecisionBackendName
  readonly decisionModel: string
  readonly decisionTimeoutMs: number
  readonly decisionReviewMode: DecisionReviewMode
  readonly decisionReviewThreshold: number
  readonly decisionLogRetentionDays: number
}

/** Switch on (only the three call sites; the master switch is its own row). */
export const DECISION_CALL_SITES = ['decisionClassify', 'decisionReview', 'decisionGoal'] as const

export type DecisionCallSiteKey = (typeof DECISION_CALL_SITES)[number]

/** Bounds for `decisionReviewThreshold`; not integer, so it stays out of `DECISION_LIMITS`. */
export const DECISION_THRESHOLD = { min: 0, max: 1, fallback: 0.7 } as const

function isObj(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function boolOf(values: unknown, key: string): boolean {
  return isObj(values) && values[key] === true
}

function textOf(values: unknown, key: string): string {
  const raw = isObj(values) ? values[key] : undefined
  return typeof raw === 'string' ? raw : ''
}

/** An integer field, or the documented fallback when the value omits it. */
function countOf(values: unknown, key: DecisionLimitKey): number {
  const raw = isObj(values) ? values[key] : undefined
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  return DECISION_LIMITS[key].fallback
}

function backendOf(values: unknown): DecisionBackendName {
  return textOf(values, 'decisionBackend') === 'go' ? 'go' : 'native'
}

function reviewModeOf(values: unknown): DecisionReviewMode {
  return textOf(values, 'decisionReviewMode') === 'gate' ? 'gate' : 'hint'
}

function thresholdOf(values: unknown): number {
  const raw = isObj(values) ? values.decisionReviewThreshold : undefined
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= DECISION_THRESHOLD.min && raw <= DECISION_THRESHOLD.max) {
    return raw
  }
  return DECISION_THRESHOLD.fallback
}

/** Normalize the raw `dsh-orchestrator` settings value into a complete draft. */
export function normalizeDecisionConfig(values: unknown): DecisionConfigDraft {
  return {
    decisionEnabled: boolOf(values, 'decisionEnabled'),
    decisionClassify: boolOf(values, 'decisionClassify'),
    decisionReview: boolOf(values, 'decisionReview'),
    decisionGoal: boolOf(values, 'decisionGoal'),
    decisionBackend: backendOf(values),
    decisionModel: textOf(values, 'decisionModel'),
    decisionTimeoutMs: countOf(values, 'decisionTimeoutMs'),
    decisionReviewMode: reviewModeOf(values),
    decisionReviewThreshold: thresholdOf(values),
    decisionLogRetentionDays: countOf(values, 'decisionLogRetentionDays'),
  }
}

export interface DecisionFieldError {
  readonly key: DecisionFieldKey
  readonly message: string
}

/** Validate a draft for writing; returns `[]` when valid. Messages carry no label (the row does). */
export function validateDecisionConfig(values: DecisionConfigDraft): DecisionFieldError[] {
  const errors: DecisionFieldError[] = []
  for (const key of Object.keys(DECISION_LIMITS) as DecisionLimitKey[]) {
    const bounds = DECISION_LIMITS[key]
    const val = values[key]
    if (!Number.isInteger(val) || val < bounds.min || val > bounds.max) {
      errors.push({
        key,
        message: t('orc.cfg.errRange', { min: String(bounds.min), max: String(bounds.max) }),
      })
    }
  }
  const threshold = values.decisionReviewThreshold
  if (typeof threshold !== 'number' || !Number.isFinite(threshold)
    || threshold < DECISION_THRESHOLD.min || threshold > DECISION_THRESHOLD.max) {
    errors.push({ key: 'decisionReviewThreshold', message: t('orc.cfg.dec.errThreshold') })
  }
  const models = DECISION_MODELS_BY_BACKEND[values.decisionBackend]
  if (!models.includes(values.decisionModel)) {
    errors.push({
      key: 'decisionModel',
      message: t('orc.cfg.dec.errModelBackend', { backend: values.decisionBackend }),
    })
  }
  return errors
}

/** Minimal `set` ops for the decision keys; always top-level (global-layer) paths. */
export function diffDecisionOps(
  accepted: DecisionConfigDraft,
  next: DecisionConfigDraft,
): SettingsPathOp[] {
  const ops: SettingsPathOp[] = []
  for (const key of DECISION_FIELDS) {
    const value = next[key]
    if (JSON.stringify(value) !== JSON.stringify(accepted[key])) {
      ops.push({ op: 'set', path: [key], value })
    }
  }
  return ops
}

/**
 * Switch backends, keeping the pinned model only when the new backend serves
 * it. Returns the rewritten draft plus whether the model had to be cleared, so
 * the page can say why the model row just reset.
 */
export function applyDecisionBackend(
  draft: DecisionConfigDraft,
  backend: DecisionBackendName,
): { draft: DecisionConfigDraft; resetModel: boolean } {
  const models = DECISION_MODELS_BY_BACKEND[backend]
  const keep = models.includes(draft.decisionModel)
  return {
    draft: { ...draft, decisionBackend: backend, decisionModel: keep ? draft.decisionModel : '' },
    resetModel: !keep,
  }
}

/** Entry-row summary: `on|off · <backend> · <n> sites`. */
export function formatDecisionSummary(draft: DecisionConfigDraft): string {
  const state = draft.decisionEnabled ? t('orc.cfg.on') : t('orc.cfg.off')
  const sites = DECISION_CALL_SITES.filter(key => draft[key]).length
  // Literal `t()` calls: the i18n coverage guard only sees string literals.
  const siteText = sites === 1
    ? t('orc.cfg.dec.summarySite', { count: String(sites) })
    : t('orc.cfg.dec.summarySites', { count: String(sites) })
  return `${state} · ${draft.decisionBackend} · ${siteText}`
}

/** Where a backend's key would come from. Never the key itself. */
export type DecisionKeySource = 'env' | 'credentials' | 'keychain' | 'none'

/** Everything the probe reads from the outside world; all injectable for tests. */
export interface DecisionKeyProbeDeps {
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly credentialResolver?: (ref: string) => Promise<string | undefined>
  readonly keychainRunner?: (args: readonly string[]) => Promise<string | null>
}

/** Budget for one `security` lookup; a locked keychain must not park the panel. */
export const KEYCHAIN_TIMEOUT_MS = 3000

/** Successful keychain answers, keyed by service. Mirror of the host's key.ts: only hits are cached. */
const keychainMemo = new Map<string, true>()

/** Drop memoized keychain answers (tests, or a long-lived process that rotated a key). */
export function clearDecisionKeyCache(): void {
  keychainMemo.clear()
}

const execFileAsync = promisify(execFile)

const defaultKeychainRunner = async (args: readonly string[]): Promise<string | null> => {
  if (process.platform !== 'darwin') return null
  try {
    const { stdout } = await execFileAsync('security', [...args, '-w'], {
      encoding: 'utf8',
      timeout: KEYCHAIN_TIMEOUT_MS,
    })
    const secret = stdout.trim()
    return secret === '' ? null : secret
  } catch {
    // Missing entry, no binary, access denied, timeout: all "no key".
    return null
  }
}

function blank(value: string | undefined | null): boolean {
  return typeof value !== 'string' || value.trim() === ''
}

/**
 * Report which leg of the key chain answers for `backend` — `env`, the dsh
 * credentials service, the macOS keychain, or `none`.
 *
 * Mirrors `dsh-orchestrator`'s resolver order and fails closed on every step: a
 * rejecting credentials service, a locked keychain and a malformed ref all land
 * on the next leg, and an absent key is a configuration state, not an error.
 * The resolved secret is discarded unread — only the leg name leaves here.
 */
export async function probeDecisionKey(
  backend: DecisionBackendName,
  deps: DecisionKeyProbeDeps = {},
): Promise<DecisionKeySource> {
  const spec = DECISION_BACKENDS[backend]
  const env = deps.env ?? process.env
  if (spec.keyEnv !== '' && !blank(env[spec.keyEnv])) return 'env'

  if (spec.credentialRef !== '' && deps.credentialResolver !== undefined) {
    try {
      const value = await deps.credentialResolver(spec.credentialRef)
      if (!blank(value)) return 'credentials'
    } catch {
      // Fall through: an absent key stays absent.
    }
  }

  if (spec.keychainByDefault) {
    if (keychainMemo.has(spec.keychainService)) return 'keychain'
    try {
      const secret = await (deps.keychainRunner ?? defaultKeychainRunner)([
        'find-generic-password',
        '-s',
        spec.keychainService,
      ])
      if (!blank(secret)) {
        keychainMemo.set(spec.keychainService, true)
        return 'keychain'
      }
    } catch {
      return 'none'
    }
  }
  return 'none'
}
