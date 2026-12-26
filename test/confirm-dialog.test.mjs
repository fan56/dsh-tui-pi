/**
 * Unit tests for the shared confirmation dialog module (src/confirm-dialog.ts)
 * and render-output caching identity on FooterHint / PowerlineFooter.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { stripTerminalSequences } from '@earendil-works/pi-tui'
import {
  ConfirmDialogPanel,
  confirmDialogOutcome,
  initialConfirmDialogState,
  openConfirmDialog,
  updateConfirmDialog,
} from '../lib/confirm-dialog.js'
import { DEFAULT_FOOTER_HINTS, FooterHint, PowerlineFooter } from '../lib/footer.js'
import { darkTheme, lightTheme } from '../lib/theme/index.js'

const sampleSpec = () => ({
  title: '● Confirm action?',
  bodyLines: ['This affects the active session.'],
  options: [
    { id: 'yes', label: 'Proceed', hint: 'runs now' },
    { id: 'no', label: 'Cancel' },
  ],
  footer: '↑↓ move · Enter confirm · Esc cancel',
})

test('updateConfirmDialog handles arrows, digits, enter, escape, and immutability after settle', () => {
  let state = initialConfirmDialogState()
  assert.equal(state.selected, 0)

  state = updateConfirmDialog(state, '\x1b[B', 2) // down
  assert.equal(state.selected, 1)

  state = updateConfirmDialog(state, '\x1b[B', 2) // clamped at last
  assert.equal(state.selected, 1)

  state = updateConfirmDialog(state, '1', 2) // digit direct-select
  assert.equal(state.selected, 0)
  assert.equal(state.settled, undefined)

  state = updateConfirmDialog(state, '9', 2) // out-of-range digit ignored
  assert.equal(state.selected, 0)

  const confirmed = updateConfirmDialog(state, '\r', 2)
  assert.equal(confirmed.settled, 'confirm')
  assert.equal(confirmDialogOutcome(confirmed, ['yes', 'no']), 'yes')
  assert.equal(updateConfirmDialog(confirmed, '\x1b', 2), confirmed, 'settled state is immutable')

  const cancelled = updateConfirmDialog(state, '\x1b', 2)
  assert.equal(cancelled.settled, 'cancel')
  assert.equal(confirmDialogOutcome(cancelled, ['yes', 'no']), undefined)
})

test('ConfirmDialogPanel renders divider rule, options, and caches identical array references', () => {
  let finishes = 0
  let renders = 0
  const panel = new ConfirmDialogPanel(
    darkTheme,
    sampleSpec,
    () => { finishes++ },
    () => { renders++ },
  )
  const first = panel.render(80)
  const second = panel.render(80)
  assert.equal(first, second, 'identical render returns cached array reference')

  const plain = first.map(stripTerminalSequences).join('\n')
  assert.ok(plain.includes('● Confirm action?'))
  assert.ok(plain.includes('────────────'))
  assert.ok(plain.includes('▸ 1. Proceed — runs now'))
  assert.ok(plain.includes('  2. Cancel'))

  panel.handleInput('2')
  assert.equal(renders, 1)
  const afterMove = panel.render(80)
  assert.notEqual(afterMove, first, 'selection change invalidates cache')
  assert.ok(afterMove.map(stripTerminalSequences).join('\n').includes('▸ 2. Cancel'))

  panel.invalidate()
  const afterInvalidate = panel.render(80)
  assert.notEqual(afterInvalidate, afterMove, 'invalidate clears cache')

  panel.handleInput('\r')
  assert.equal(finishes, 1)
})

test('openConfirmDialog settles undefined and restores focus when showOverlay throws', async () => {
  let restored = 0
  const brokenTui = {
    requestRender() {},
    showOverlay() { throw new Error('no viewport') },
    hideOverlay() {},
  }
  const outcome = await openConfirmDialog({
    tui: brokenTui,
    theme: darkTheme,
    getSpec: sampleSpec,
    restoreFocus: () => { restored++ },
  })
  assert.equal(outcome, undefined)
  assert.equal(restored, 1)
})

test('FooterHint caches render output per (width, theme, hints)', () => {
  let theme = darkTheme
  const hints = { ...DEFAULT_FOOTER_HINTS }
  const comp = new FooterHint(() => theme, () => hints)
  const a = comp.render(120)
  const b = comp.render(120)
  assert.equal(a, b, 'unchanged state reuses cached lines')

  theme = lightTheme
  const c = comp.render(120)
  assert.notEqual(c, a, 'theme swap invalidates cache')

  comp.invalidate()
  const d = comp.render(120)
  assert.notEqual(d, c, 'invalidate clears cache')
})

test('PowerlineFooter caches render output within the same clock second', () => {
  const stats = {
    contextTokens: 1200,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    cacheHitRate: undefined,
    lastMessageCacheHitRate: undefined,
    msgCount: 3,
    toolCallCount: 5,
  }
  const footer = new PowerlineFooter({
    getStats: () => stats,
    getSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' }),
    getContextWindow: () => 64000,
    getBranch: () => 'main',
    getPreset: () => 'Standard',
    getCacheHitMode: () => 'message',
  }, () => darkTheme)

  const first = footer.render(120)
  const second = footer.render(120)
  assert.equal(first, second, 'same second + same stats reuses cached array reference')

  stats.msgCount = 4
  const updated = footer.render(120)
  assert.notEqual(updated, first, 'changed stats invalidates cache')
})
