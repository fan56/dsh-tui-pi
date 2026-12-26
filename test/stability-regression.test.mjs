/**
 * Stability regression tests for the pi-tui 1.12.0 refactor:
 * - cache invalidation on live locale / icon-set switches
 * - Wayland-over-XWayland precedence for clipboard backend selection
 * - WCAG contrast safeguard across all 20 built-in themes
 * - O(1) TranscriptRenderer.relayout() identity preservation
 * - defensive optional terminal access in openApprovalPanel
 * - RouteDialogPanel framed height fits inside 24-row terminal budget
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { Container, stripTerminalSequences } from '@earendil-works/pi-tui'
import { openApprovalPanel } from '../lib/approval.js'
import { readClipboard, writeClipboard } from '../lib/clipboard.js'
import { PowerlineFooter } from '../lib/footer.js'
import { FramedOverlay } from '../lib/frame.js'
import { currentLocale, initI18n, setLocale } from '../lib/i18n/index.js'
import { applyIconSet, getResolvedIconSet } from '../lib/icons.js'
import { TodosPanel } from '../lib/live-widgets.js'
import { TranscriptRenderer } from '../lib/messages.js'
import { RouteDialogPanel } from '../lib/route-dialog.js'
import { ansiFg, buildTheme, darkTheme } from '../lib/theme/index.js'
import { hexContrast } from '../lib/theme/palette.js'
import { discoverThemes } from '../lib/theme/registry.js'

initI18n({ id: 'en' })

test('PowerlineFooter invalidates render cache on locale and icon-set changes', () => {
  const prevLocale = currentLocale().id
  const prevIconSet = getResolvedIconSet()
  const stats = {
    contextTokens: 2048,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    cacheHitRate: undefined,
    lastMessageCacheHitRate: undefined,
    msgCount: 2,
    toolCallCount: 4,
  }
  const footer = new PowerlineFooter({
    getStats: () => stats,
    getSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' }),
    getContextWindow: () => 64000,
    getBranch: () => 'main',
    getPreset: () => 'Standard',
    getCacheHitMode: () => 'message',
  }, () => darkTheme)

  try {
    setLocale('en')
    applyIconSet('nerdfont')
    const enNerd = footer.render(140)
    assert.ok(enNerd[0].includes('\uE0B0'), 'nerdfont separator present')

    applyIconSet('plain')
    const enPlain = footer.render(140)
    assert.notEqual(enPlain, enNerd, 'icon-set switch invalidates cache')
    assert.ok(enPlain[0].includes('▸'), 'plain separator rendered')
    assert.ok(!enPlain[0].includes('\uE0B0'), 'nerdfont separator replaced')

    setLocale('zh-CN')
    const zhPlain = footer.render(140)
    assert.notEqual(zhPlain, enPlain, 'locale switch invalidates cache')
    assert.notEqual(stripTerminalSequences(zhPlain[0]), stripTerminalSequences(enPlain[0]), 'locale text actually updated')
  } finally {
    setLocale(prevLocale)
    applyIconSet(prevIconSet)
  }
})

test('TodosPanel invalidates render cache on locale change', () => {
  const prevLocale = currentLocale().id
  const panel = new TodosPanel(() => darkTheme)
  const todos = [{ content: 'Run tests', status: 'in_progress' }]
  panel.setTodos(todos)
  try {
    setLocale('en')
    const en = panel.render(80)
    assert.equal(panel.render(80), en, 'same locale reuses cache')

    setLocale('zh-CN')
    const zh = panel.render(80)
    assert.notEqual(zh, en, 'locale change invalidates cache')
  } finally {
    setLocale(prevLocale)
  }
})

test('clipboard skips native X11 helper on Linux Wayland+XWayland and uses native on macOS', async () => {
  let nativeReads = 0
  let nativeWrites = 0
  const calls = []
  const waylandImpl = {
    env: { platform: 'linux', waylandDisplay: 'wayland-0', display: ':0' },
    write: () => {},
    execFile: async (cmd, args) => {
      calls.push([cmd, ...args])
      return { stdout: 'wayland-text' }
    },
    native: {
      getText: async () => { nativeReads++; return 'x11-stale' },
      setText: async () => { nativeWrites++ },
    },
  }
  assert.equal(await readClipboard(waylandImpl), 'wayland-text')
  assert.equal(await writeClipboard('hello', waylandImpl), true)
  assert.equal(nativeReads, 0, 'Wayland session must not read X11 native helper')
  assert.equal(nativeWrites, 0, 'Wayland session must not write X11 native helper')
  assert.deepEqual(calls.map(c => c[0]), ['wl-paste', 'wl-copy'])

  const darwinCalls = []
  const darwinImpl = {
    env: { platform: 'darwin', waylandDisplay: undefined, display: undefined },
    write: () => {},
    execFile: async (cmd) => { darwinCalls.push(cmd); return { stdout: 'should-not-run' } },
    native: {
      getText: async () => { nativeReads++; return 'native-mac' },
      setText: async () => { nativeWrites++ },
    },
  }
  assert.equal(await readClipboard(darwinImpl), 'native-mac')
  assert.equal(await writeClipboard('hello', darwinImpl), true)
  assert.equal(nativeReads, 1)
  assert.equal(nativeWrites, 1)
  assert.deepEqual(darwinCalls, [], 'macOS native path avoids spawning pbcopy/pbpaste')
})

test('all 20 built-in themes keep heading and inline code contrast-safe (>= 4.5 or fgDefault fallback)', () => {
  const registry = discoverThemes()
  assert.ok(registry.size >= 20, `expected >= 20 built-in themes, got ${registry.size}`)
  for (const [name, palette] of registry.entries()) {
    const theme = buildTheme(palette)
    const headingOut = theme.markdown.heading('H')
    const expectedHeadingFg = hexContrast(palette.accent, palette.canvas) >= 4.5 ? palette.accent : palette.fgDefault
    assert.ok(headingOut.includes(ansiFg(expectedHeadingFg)), `${name}: heading uses contrast-safe fg`)

    const codeOut = theme.markdown.code('x')
    const expectedCodeFg = hexContrast(palette.accent, palette.canvasSubtle) >= 4.5 ? palette.accent : palette.fgDefault
    assert.ok(codeOut.includes(ansiFg(expectedCodeFg)), `${name}: inline code uses contrast-safe fg`)
  }
})

test('TranscriptRenderer.relayout preserves message component identity on startup and post-clear', () => {
  const doc = new Container()
  const renderer = new TranscriptRenderer(doc, darkTheme, () => {})
  renderer.applyEvent({
    type: 'user/message',
    data: { content: [{ type: 'text', text: 'first prompt' }], source: { kind: 'user' } },
    ts: 1,
    seq: 1,
  })
  const msgNode = doc.children.at(-2)
  assert.ok(msgNode !== undefined)
  renderer.relayout()
  assert.equal(doc.children.at(-2), msgNode, 'startup relayout updates welcome in place without replacing messages')

  // Simulate post-/new or post-/resume state (no welcome banner).
  renderer.clear()
  renderer.applyEvent({
    type: 'user/message',
    data: { content: [{ type: 'text', text: 'after clear' }], source: { kind: 'user' } },
    ts: 2,
    seq: 2,
  })
  const postClearMsgNode = doc.children.at(-2)
  renderer.relayout()
  assert.equal(doc.children.at(-2), postClearMsgNode, 'post-clear relayout preserves message node without full replay')
})

test('openApprovalPanel tolerates a fake TUI without .terminal', async () => {
  const ac = new AbortController()
  let mountedPanel
  const deps = {
    tui: {
      requestRender() {},
      hideOverlay() {},
      setFocus(c) { mountedPanel = c },
    },
    theme: () => darkTheme,
    restoreFocus() {},
    mount() { return () => {} },
    setModalActive() {},
  }
  const pending = openApprovalPanel(deps, {
    agent: { session: { id: 's1' } },
    action: 'bash',
    subject: 'echo ok',
    signal: ac.signal,
  }, ac.signal)
  assert.ok(mountedPanel !== undefined)
  mountedPanel.handleInput('\x1b')
  assert.equal(await pending, 'rejected')
})

test('RouteDialogPanel framed overlay fits comfortably inside a 24-row terminal (75% = 18 rows)', () => {
  const panel = new RouteDialogPanel(darkTheme, 'check the failing test', () => {}, () => {})
  const framed = new FramedOverlay(darkTheme, panel)
  const lines = framed.render(80).map(stripTerminalSequences)
  assert.ok(lines.length <= 18, `expected <= 18 rows, got ${lines.length}`)
  assert.ok(lines[0].startsWith('┌') && lines[0].endsWith('┐'), 'top border intact')
  assert.ok(lines.at(-1).startsWith('└') && lines.at(-1).endsWith('┘'), 'bottom border intact')
  const joined = lines.join('\n')
  assert.ok(joined.includes('────────────'), 'divider rule present')
  assert.ok(joined.includes('check the failing test'), 'draft preview present')
})
