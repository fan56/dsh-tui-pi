/**
 * Cross-line accessor for the Cordis application root context.
 *
 * The dsh rc line (cordis 4.1.x) exposes the root as the plain property
 * `ctx.root`. The dsh alpha line (cordis 4.2.0-alpha.x) moved it behind a
 * symbol key — `ctx[Context.root]` (also mirrored as `ctx[symbols.root]`).
 * Both shapes are live; this plugin keeps one additive accessor so the same
 * source boots on either line instead of branching at every call site.
 *
 * Returns `undefined` on an embedding host that provides neither shape.
 */

import { Context, symbols } from '@deepseek-ai/cordis'
import type { Context as ContextType } from '@deepseek-ai/cordis'

/** Root-key symbol on this cordis line, when the line uses one. */
function rootKey(): symbol | undefined {
  // `Context.root` exists only on the alpha line; `symbols.root` is its
  // mirrored export. Both are absent on the rc line, where `ctx.root` is a
  // regular property. Casts keep this file compilable against either closure.
  const fromClass = (Context as unknown as { root?: symbol }).root
  if (fromClass !== undefined) return fromClass
  const fromSymbols = (symbols as unknown as { root?: symbol }).root
  if (fromSymbols !== undefined) return fromSymbols
  // Last resort: the key is a globally registered symbol on the alpha line,
  // so a fake context built against a DIFFERENT cordis copy still resolves it.
  return Symbol.for('cordis.root')
}

/**
 * The application's root context, or `undefined` when no root shape exists.
 *
 * Probe BOTH shapes and prefer whichever is actually populated: a symbol key
 * exists on the alpha line even for lightweight/fake contexts that only carry
 * the plain `.root` property (test doubles, embedding hosts), so a symbol-first
 * lookup that ignores an empty result would drop a valid rc-style root.
 */
export function applicationRoot(ctx: ContextType): ContextType | undefined {
  const key = rootKey()
  if (key !== undefined) {
    const bySymbol = (ctx as unknown as Record<symbol, ContextType | undefined>)[key]
    if (bySymbol !== undefined) return bySymbol
  }
  return (ctx as unknown as { root?: ContextType }).root
}
