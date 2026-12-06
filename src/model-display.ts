/**
 * Catalog display-name lookup for Orchestrator surfaces (dock, cards, inspector).
 *
 * The Web/Desktop client resolves a route's human name through `displayNameOf`:
 * the exact model's catalog `name`, falling back to the raw id when the catalog
 * has not loaded or never knew the route. This module is the terminal equivalent
 * and keeps the same `name || id` contract using the host's `llm` service
 * (`resolveModelInfo` is a pure config read — no credential needed).
 *
 * Iron rule 1 (render never re-scans / never awaits): the getter handed to
 * components is SYNCHRONOUS and only reads a bounded in-memory cache. A cache
 * miss returns the id immediately and kicks off one async fill; on completion
 * it requests a repaint so the next frame shows the display name. Entries are
 * capped and cleared on misses/failures so a dead route never accumulates.
 *
 * No runtime import of the dsh-llm package: the seam is structural, so unit
 * tests can drive it with a plain object and the plugin never hard-depends on
 * a service shape that may be absent in an embedding host.
 */

import type { Context } from '@deepseek-ai/cordis'

/** Structural slice of the `llm` service this lookup needs. */
interface LlmNameSeam {
  resolveModelInfo(provider: string, model: string): Promise<{ name?: string }>
}

export type ModelNameGetter = (provider: string, model: string) => string
const CACHE_CAP = 128

/**
 * Build a synchronous display-name getter over a small LRU-ish cache.
 * `requestRender` is called only from the async fill, never from the getter,
 * so render paths stay O(1) and side-effect free.
 */
export function createModelNameLookup(
  ctx: Context,
  requestRender: () => void,
): ModelNameGetter {
  const cache = new Map<string, string>()
  const pending = new Set<string>()

  return (provider: string, model: string): string => {
    if (model === '') return ''
    const key = `${provider}/${model}`
    const hit = cache.get(key)
    if (hit !== undefined) return hit
    // Cache miss: show the id now, fill the name in the background.
    if (!pending.has(key)) {
      pending.add(key)
      const llm = ctx.get('llm') as LlmNameSeam | undefined
      if (llm?.resolveModelInfo === undefined) {
        // Negatively cache the id so the miss is resolved once, not per frame.
        remember(key, model)
        return model
      }
      const settle = (name: string, repaint: boolean): void => {
        // Always cache the outcome — the id itself on failure. Caching only
        // successes would leave `pending` empty on every later call, so each
        // render frame of the same unavailable route would re-fire the request.
        remember(key, name)
        pending.delete(key)
        if (repaint) requestRender()
      }
      // Wrap the call itself: a SYNCHRONOUS throw from resolveModelInfo would
      // escape render(), abort the frame, and leave `pending` permanently set.
      let request: Promise<{ name?: string }>
      try {
        request = llm.resolveModelInfo(provider, model)
      } catch {
        settle(model, false)
        return model
      }
      void request.then(info => {
        settle(typeof info?.name === 'string' && info.name !== '' ? info.name : model, true)
      }).catch(() => {
        // No repaint on failure: the id is already on screen and correct.
        settle(model, false)
      })
    }
    return model
  }

  function remember(key: string, name: string): void {
    cache.set(key, name)
    if (cache.size > CACHE_CAP) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
  }
}

/**
 * Pure display-name resolver over an already-fetched catalog entry — the
 * `name || id` rule extracted for unit tests and for callers that already hold
 * the info (no service call, no cache).
 */
export function displayNameOf(info: { name?: string } | undefined, model: string): string {
  return info !== undefined && typeof info.name === 'string' && info.name !== '' ? info.name : model
}
