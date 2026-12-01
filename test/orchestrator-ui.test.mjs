/**
 * Orchestrator TUI component & TranscriptRenderer integration tests.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { Container } from '@earendil-works/pi-tui'
import { initI18n, setLocale } from '../lib/i18n/index.js'
import { LiveWidgets } from '../lib/live-widgets.js'
import { TranscriptRenderer } from '../lib/messages.js'
import { OrchestratorFinalCardComponent, OrchestratorPhaseCardComponent } from '../lib/orchestrator-cards.js'
import { formatOrchestratorDockPlain, OrchestratorDock } from '../lib/orchestrator-dock.js'
import { buildInspectorTabContainer } from '../lib/orchestrator-inspector.js'
import { ORCHESTRATOR_PHASE_RECORD, ORCHESTRATOR_ROLE_RECORD, OrchestratorStateFold } from '../lib/orchestrator-state.js'
import { DshSessionBridge } from '../lib/session.js'
import { visibleWidth } from '../lib/text.js'
import { darkTheme, lightTheme } from '../lib/theme/index.js'

initI18n({ id: 'en' })
setLocale('en')

function stripAnsi(s) {
  return s.replace(/\x1b\[[0-9;]*m/g, '')
}

test('OrchestratorDock: renders nothing when inactive and 1 clipped row when active', () => {
  const fold = new OrchestratorStateFold()
  let running = false
  const dock = new OrchestratorDock(() => lightTheme, () => fold.getState(), () => running)
  assert.deepEqual(dock.render(120), [])

  fold.apply({
    seq: 1,
    time: 1000,
    type: ORCHESTRATOR_ROLE_RECORD,
    ignorable: true,
    data: {
      role: 'executor',
      reason: 'handoff',
      plan: '# P\n## Steps\n1. A\n2. B',
      notes: null,
      reviewRound: 1,
      prev: 'planner',
      selection: { provider: 'zai', model: 'glm-5.3-flash-long-model-name', reasoningEffort: 'high' },
    },
  })
  running = true
  assert.equal(dock.tick(), true)

  for (const w of [140, 100, 72]) {
    const lines = dock.render(w)
    assert.equal(lines.length, 1, `width ${w} must render 1 line`)
    assert.ok(visibleWidth(stripAnsi(lines[0])) <= w, `width ${w} overflowed`)
    const plain = formatOrchestratorDockPlain(fold.getState(), true, Math.max(1, w - 2), 1)
    assert.ok(visibleWidth(plain) <= Math.max(1, w - 2))
  }
})

test('OrchestratorPhaseCardComponent & FinalCardComponent: direct answer expands Markdown, closed card shows metrics', () => {
  const fold = new OrchestratorStateFold()
  const open = fold.apply({
    seq: 10,
    time: 1_700_000_000_000,
    type: ORCHESTRATOR_ROLE_RECORD,
    ignorable: true,
    data: {
      role: 'planner',
      reason: 'user',
      plan: null,
      notes: null,
      reviewRound: 0,
      prev: null,
      selection: { provider: 'zai', model: 'glm-5.4', reasoningEffort: 'max' },
    },
  })
  fold.apply({
    seq: 11,
    time: 1_700_000_001_000,
    type: 'assistant/message',
    surfaceOp: 'append',
    data: {
      turn: 1,
      step: 1,
      message: { role: 'assistant', content: [{ type: 'text', text: '# Direct Heading\n\nAnswer body line.' }] },
      stream: [],
    },
  })
  const sealed = fold.apply({
    seq: 12,
    time: 1_700_000_002_000,
    type: ORCHESTRATOR_PHASE_RECORD,
    ignorable: true,
    data: { openSeq: 10, card: fold.getState().activeCard },
  })

  const comp = new OrchestratorPhaseCardComponent(sealed.updatedCards[0], () => darkTheme)
  const rendered = comp.render(84).map(stripAnsi).join('\n')
  assert.match(rendered, /Planner/)
  assert.match(rendered, /Direct Heading/)
  assert.match(rendered, /Answer body line\./)

  const finalComp = new OrchestratorFinalCardComponent({
    kind: 'final',
    key: 'final:20',
    seq: 20,
    time: 1_700_000_005_000,
    reason: 'done',
    reviewRound: 1,
    model: 'glm-5.4 · max',
    summary: 'Everything completed cleanly.',
    phase: { toolCalls: 4, toolFailures: 1, reasoningBlocks: 2, byTool: { bash: 4 } },
    phaseSteps: 3,
  }, () => lightTheme)
  const finalOut = finalComp.render(84).map(stripAnsi).join('\n')
  assert.match(finalOut, /Final reply/)
  assert.match(finalOut, /Everything completed cleanly\./)
  assert.match(finalOut, /3 steps/)
  assert.match(finalOut, /1 failed/)
})

test('TranscriptRenderer: mutes active phase assistant bubbles and steer notices, keeps cards across setTheme', () => {
  const doc = new Container()
  const renderer = new TranscriptRenderer(doc, lightTheme, () => {})

  renderer.applyEvent({
    seq: 1,
    time: 1000,
    type: ORCHESTRATOR_ROLE_RECORD,
    ignorable: true,
    data: {
      role: 'planner',
      reason: 'activate',
      plan: null,
      notes: null,
      reviewRound: 0,
      prev: null,
      selection: { provider: 'zai', model: 'glm-5.4' },
    },
  })
  // Internal steer notice + streaming + assistant message must be muted out of raw transcript
  renderer.applyEvent({
    seq: 2,
    time: 1001,
    type: 'user/message',
    surfaceOp: 'append',
    data: {
      role: 'user',
      source: { kind: 'dsh-orchestrator', form: 'notice', summary: 'internal steer' },
      content: [{ type: 'text', text: 'Handoff accepted — you are the executor now.' }],
    },
  })
  renderer.applyStreamChunk(1, 1, { type: 'text-delta', text: 'internal stream text' })
  renderer.applyEvent({
    seq: 3,
    time: 1002,
    type: 'assistant/message',
    surfaceOp: 'append',
    data: {
      turn: 1,
      step: 1,
      message: { role: 'assistant', content: [{ type: 'text', text: 'MUTED_INTERMEDIATE_TEXT' }] },
      stream: [],
    },
  })

  const outBeforeTheme = doc.render(90).map(stripAnsi).join('\n')
  assert.doesNotMatch(outBeforeTheme, /Handoff accepted/)
  assert.doesNotMatch(outBeforeTheme, /🐳:/)
  assert.match(outBeforeTheme, /MUTED_INTERMEDIATE_TEXT/) // appears inside card's 1-line Reply preview

  // Theme switch rebuilds cards via replay
  renderer.setTheme(darkTheme)
  const outAfterTheme = doc.render(90).map(stripAnsi).join('\n')
  assert.match(outAfterTheme, /Planner/)
  assert.match(outAfterTheme, /MUTED_INTERMEDIATE_TEXT/)
})

test('buildInspectorTabContainer: builds all three tabs without error', () => {
  const fold = new OrchestratorStateFold()
  fold.apply({
    seq: 1,
    time: 1000,
    type: ORCHESTRATOR_ROLE_RECORD,
    ignorable: true,
    data: {
      role: 'executor',
      reason: 'handoff',
      plan: '# Plan\n## Steps\n1. Step one',
      notes: 'Fix lint',
      reviewRound: 1,
      prev: 'planner',
      selection: { provider: 'zai', model: 'glm-5.3-flash' },
    },
  })
  for (const tab of ['plan', 'replies', 'activity']) {
    const container = buildInspectorTabContainer(tab, fold.getState(), lightTheme)
    const lines = container.render(80)
    assert.ok(lines.length > 0)
  }
})

test('DshSessionBridge: syncs getSelection() on model/selection events', async () => {
  const handlers = new Map()
  const ctx = {
    on(evt, fn) { handlers.set(evt, fn); return () => handlers.delete(evt) },
    get() { return undefined },
    agents: {
      async create() { return { agent: { session: { id: 'orc-sync-session' } }, async dispose() {} } },
    },
  }
  const bridge = new DshSessionBridge(ctx, { onLive: () => {}, onStatus: () => {}, onEvent: () => {} })
  await bridge.ensureAgent()
  handlers.get('session/event')(
    { id: 'orc-sync-session', header: {} },
    {
      type: 'model/selection',
      seq: 1,
      time: 1000,
      data: { provider: 'dsh-orchestrator', model: 'orchestrator', reasoningEffort: 'high' },
    },
  )
  assert.deepEqual(bridge.getSelection(), {
    provider: 'dsh-orchestrator',
    model: 'orchestrator',
    reasoningEffort: 'high',
  })
})

test('LiveWidgets: setOrchestratorActive hides native TodosPanel while orchestrator is active', () => {
  const todosDoc = new Container()
  const activityDoc = new Container()
  const widgets = new LiveWidgets(todosDoc, activityDoc, lightTheme, () => {})
  widgets.renderTodos([
    { content: 'Write code', status: 'in_progress' },
  ])
  assert.match(todosDoc.render(80).map(stripAnsi).join('\n'), /Write code/)
  widgets.setOrchestratorActive(true)
  assert.doesNotMatch(todosDoc.render(80).map(stripAnsi).join('\n'), /Write code/)
  widgets.setOrchestratorActive(false)
  assert.match(todosDoc.render(80).map(stripAnsi).join('\n'), /Write code/)
})
