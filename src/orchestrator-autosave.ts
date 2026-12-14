/**
 * Per-workspace Orchestrator activation memory (2.42.0).
 *
 * Two seams, both pure-over-context and unit-testable without a TUI:
 *   1. `rememberActivation(ctx, cwd)` — when `/orchestrator on` activated the
 *      loop in `cwd`, persist `workspaces[cwd].enabled = true` into the shared
 *      `dsh-orchestrator` settings entry (the same document the Web config
 *      page edits), with one optimistic-concurrency retry. Fire-and-forget;
 *      failures ride the shared notice bridge, never a raw stderr line.
 *   2. `autoActivateSelection(ctx, cwd)` — for a NEW session in an enabled cwd,
 *      the virtual route selection the bridge should apply (or undefined).
 *      The caller decides WHEN to apply it (`/new` + startup only, never on a
 *      running session), so `/orchestrator off` in the same session sticks.
 *
 * No runtime import of the orchestrator package: all reads are structural over
 * the `dsh-orchestrator` settings descriptor.
 */

import { SettingsConflictError, type SettingsPathOp } from '@deepseek-ai/dsh-settings'
import type { Context } from '@deepseek-ai/cordis'
import { t } from './i18n/index.ts'
import { emitNotice } from './notice-bridge.ts'
import {
  ORCHESTRATOR_CONFIG_NS,
  shouldAutoActivate,
  workspaceEnableOps,
} from './orchestrator-config.ts'

/** Virtual route the orchestrator plugin registers for its loop. */
const ORCHESTRATOR_VIRTUAL_PROVIDER = 'dsh-orchestrator'
const ORCHESTRATOR_VIRTUAL_MODEL = 'orchestrator'

/** Structural slice of the settings service used here. */
interface SettingsSeam {
  describe(): Array<{ ns: string; value: unknown; revision: number }>
  mutate(ns: string, ops: SettingsPathOp[], revision?: number): Promise<unknown>
}

function settingsOf(ctx: Context): SettingsSeam | undefined {
  const settings = ctx.get('settings') as SettingsSeam | undefined
  return settings?.describe !== undefined ? settings : undefined
}

function descriptorValue(settings: SettingsSeam): { value: unknown; revision: number } | undefined {
  // Best-effort by contract: `describe()` re-emits `settings/document-updated`
  // and surfaces a failing listener as an AggregateError. A host-side
  // listener failure must not escape into the caller — at boot that caller
  // is runTui's synchronous path.
  let descriptors: Array<{ ns: string; value: unknown; revision: number }>
  try {
    descriptors = settings.describe()
  } catch {
    return undefined
  }
  const descriptor = descriptors.find(d => d.ns === ORCHESTRATOR_CONFIG_NS)
  return descriptor === undefined ? undefined : { value: descriptor.value, revision: descriptor.revision }
}

/**
 * Persist `workspaces[cwd].enabled = true` when activation happened in an
 * unrecorded workspace. No-op when already enabled, when scope is off, or when
 * settings are unavailable. One `SettingsConflictError` retry re-reads the
 * descriptor (a concurrent writer moved the revision).
 */
export async function rememberActivation(ctx: Context, cwd: string): Promise<void> {
  const settings = settingsOf(ctx)
  if (settings === undefined || cwd === '') return
  const current = descriptorValue(settings)
  if (current === undefined) return
  const ops = workspaceEnableOps(current.value, cwd)
  if (ops.length === 0) return
  try {
    await settings.mutate(ORCHESTRATOR_CONFIG_NS, ops, current.revision)
  } catch (error: unknown) {
    if (error instanceof SettingsConflictError || (error instanceof Error && error.name === 'SettingsConflictError')) {
      const fresh = descriptorValue(settings)
      if (fresh !== undefined) {
        const retryOps = workspaceEnableOps(fresh.value, cwd)
        // Another writer may have enabled it while we lost the race: writing an
        // empty op array would bump the revision pointlessly and could surface a
        // misleading "failed" notice for work that already succeeded.
        if (retryOps.length === 0) return
        try {
          await settings.mutate(ORCHESTRATOR_CONFIG_NS, retryOps, fresh.revision)
          return
        } catch (retryError) {
          emitNotice(t('orc.autosave.failed', { error: messageOf(retryError) }))
          return
        }
      }
    }
    emitNotice(t('orc.autosave.failed', { error: messageOf(error) }))
  }
}

/** Virtual route selection for a new session in an enabled cwd; undefined otherwise. */
export function autoActivateSelection(
  ctx: Context,
  cwd: string,
): { provider: string; model: string } | undefined {
  const settings = settingsOf(ctx)
  if (settings === undefined) return undefined
  const current = descriptorValue(settings)
  if (current === undefined) return undefined
  return shouldAutoActivate(current.value, cwd)
    ? { provider: ORCHESTRATOR_VIRTUAL_PROVIDER, model: ORCHESTRATOR_VIRTUAL_MODEL }
    : undefined
}

// Kept local (no import cycle) so a non-Error throw still stringifies.
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
