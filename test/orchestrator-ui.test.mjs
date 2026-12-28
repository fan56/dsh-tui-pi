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

// --------------------------------------------------------- catalog display name (2.42.0) --

test('dock shows catalog display name, falls back to raw id when getter is empty', () => {
  const fold = new OrchestratorStateFold()
  fold.apply({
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
      selection: { provider: 'zai', model: 'glm-5.3-flash', reasoningEffort: 'high' },
    },
  })
  const state = fold.getState()
  const named = formatOrchestratorDockPlain(state, true, 118, 0, 'GLM-5.3-Flash')
  assert.match(named, /GLM-5.3-Flash/)
  assert.doesNotMatch(named, /glm-5\.3-flash/)
  assert.match(named, /high/)

  const unnamed = formatOrchestratorDockPlain(state, true, 118, 0, '')
  assert.match(unnamed, /glm-5\.3-flash/)
  assert.doesNotMatch(unnamed, /GLM-5\.3-Flash/)

  // The component form (4th ctor arg) agrees with the plain layout.
  const dock = new OrchestratorDock(() => lightTheme, () => state, () => true, () => 'GLM-5.3-Flash')
  const rendered = stripAnsi(dock.render(120)[0])
  assert.match(rendered, /GLM-5.3-Flash/)
  assert.doesNotMatch(rendered, /glm-5\.3-flash/)
})

test('phase & final card headers show catalog display name; missing route falls back to frozen model', () => {
  const fold = new OrchestratorStateFold()
  fold.apply({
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
  const sealed = fold.apply({
    seq: 11,
    time: 1_700_000_001_000,
    type: ORCHESTRATOR_PHASE_RECORD,
    ignorable: true,
    data: { openSeq: 10, card: fold.getState().activeCard },
  })
  const phaseEntry = sealed.updatedCards[0]
  assert.equal(phaseEntry.model, 'glm-5.4 · max') // frozen id preserved
  const named = stripAnsi(new OrchestratorPhaseCardComponent(phaseEntry, () => lightTheme, () => 'GLM-5.4-Flash').render(84).join('\n'))
  assert.match(named, /GLM-5\.4-Flash · max/)
  assert.doesNotMatch(named, /glm-5\.4 · max/)
  const fallback = stripAnsi(new OrchestratorPhaseCardComponent(phaseEntry, () => lightTheme, () => '').render(84).join('\n'))
  assert.match(fallback, /glm-5\.4 · max/)

  const finalEntry = {
    kind: 'final',
    key: 'final:20',
    seq: 20,
    time: 1_700_000_005_000,
    reason: 'done',
    reviewRound: 1,
    model: 'glm-5.3-flash · high',
    provider: 'zai',
    modelId: 'glm-5.3-flash',
    effort: 'high',
    summary: 'All done.',
    phase: null,
    phaseSteps: null,
  }
  const namedFinal = stripAnsi(new OrchestratorFinalCardComponent(finalEntry, () => lightTheme, () => 'GLM-5.3-Flash').render(84).join('\n'))
  assert.match(namedFinal, /GLM-5\.3-Flash · high/)
  assert.doesNotMatch(namedFinal, /glm-5\.3-flash · high/)
  // An entry without the frozen route fields falls back to its frozen label.
  const legacyFinal = { ...finalEntry }
  delete legacyFinal.provider
  delete legacyFinal.modelId
  delete legacyFinal.effort
  const legacyOut = stripAnsi(new OrchestratorFinalCardComponent(legacyFinal, () => lightTheme, () => 'GLM-5.3-Flash').render(84).join('\n'))
  assert.match(legacyOut, /glm-5\.3-flash · high/)
})

// -------------------------------------------------- closed-phase reply markdown (2.42.0) --

function makeRoleEvent(seq, time, role, reason, prev, selection) {
  return {
    seq,
    time,
    type: ORCHESTRATOR_ROLE_RECORD,
    ignorable: true,
    data: { role, reason, plan: '# P\n## Steps\n1. A', notes: null, reviewRound: 1, prev, selection },
  }
}

function makeAssistantEvent(seq, time, text) {
  return {
    seq,
    time,
    type: 'assistant/message',
    surfaceOp: 'append',
    data: {
      turn: 1,
      step: 1,
      message: { role: 'assistant', content: [{ type: 'text', text }] },
      stream: [],
    },
  }
}

const MD_REPLY = '# Report\n- did a\n- did b\n**done**'

function bodyLines(comp, width) {
  // Strip ANSI and the card's left bar prefix (" ┃ ") so assertions can match
  // the markdown body text directly.
  return comp.render(width).map(stripAnsi).map(l => l.replace(/^\s*┃\s?/, '').trimEnd())
}

test('closed EXECUTOR card (reason review) renders its last reply as full Markdown', () => {
  const fold = new OrchestratorStateFold()
  const opened = fold.apply(makeRoleEvent(10, 1, 'planner', 'activate', null, { provider: 'zai', model: 'glm-5.4', reasoningEffort: 'max' }))
  fold.apply(makeRoleEvent(11, 2, 'executor', 'handoff', 'planner', { provider: 'zai', model: 'glm-5.3-flash', reasoningEffort: 'high' }))
  fold.apply(makeAssistantEvent(12, 3, MD_REPLY))
  const sealed = fold.apply({
    seq: 13,
    time: 4,
    type: ORCHESTRATOR_ROLE_RECORD,
    ignorable: true,
    data: {
      role: 'planner', reason: 'review', plan: '# P', notes: null, reviewRound: 1,
      prev: 'executor', selection: { provider: 'zai', model: 'glm-5.4', reasoningEffort: 'max' },
      closedCard: fold.getState().activeCard,
    },
  })
  // The sealed executor card is the one with closedReason 'review'.
  const executorCard = sealed.updatedCards.find(c => c.kind === 'phase' && c.role === 'executor' && c.closed)
  assert.ok(executorCard, 'expected a sealed executor card')
  const raw = new OrchestratorPhaseCardComponent(executorCard, () => darkTheme).render(84).join('\n')
  const lines = bodyLines(new OrchestratorPhaseCardComponent(executorCard, () => darkTheme), 84)
  assert.ok(raw.includes('\x1b[1m'), 'heading/bold must produce bold SGR')
  const reportLine = lines.find(l => l.trim() === 'Report')
  assert.ok(reportLine, 'a plain-text "Report" line must exist')
  assert.ok(lines.some(l => l.trim() === '- did a'), 'list item - did a on its own line')
  assert.ok(lines.some(l => l.trim() === '- did b'), 'list item - did b on its own line')
  assert.ok(!lines.some(l => l.includes('# Report')), 'raw markdown heading must not appear')
})

test('closed PLANNER card (reason handoff) renders its last reply as full Markdown', () => {
  const fold = new OrchestratorStateFold()
  fold.apply(makeRoleEvent(10, 1, 'planner', 'activate', null, { provider: 'zai', model: 'glm-5.4', reasoningEffort: 'max' }))
  fold.apply(makeAssistantEvent(11, 2, MD_REPLY))
  const sealed = fold.apply(makeRoleEvent(12, 3, 'executor', 'handoff', 'planner', { provider: 'zai', model: 'glm-5.3-flash', reasoningEffort: 'high' }))
  const plannerCard = sealed.updatedCards.find(c => c.kind === 'phase' && c.role === 'planner' && c.closed && c.closedReason === 'handoff')
  assert.ok(plannerCard, 'expected a sealed planner card with handoff')
  const raw = new OrchestratorPhaseCardComponent(plannerCard, () => darkTheme).render(84).join('\n')
  const lines = bodyLines(new OrchestratorPhaseCardComponent(plannerCard, () => darkTheme), 84)
  assert.ok(raw.includes('\x1b[1m'))
  assert.ok(lines.some(l => l.trim() === 'Report'))
  assert.ok(lines.some(l => l.trim() === '- did a') && lines.some(l => l.trim() === '- did b'))
  assert.ok(!lines.some(l => l.includes('# Report')))
})

test('OPEN executor card still shows a single-line LLM reply preview', () => {
  const fold = new OrchestratorStateFold()
  fold.apply(makeRoleEvent(10, 1, 'planner', 'activate', null, { provider: 'zai', model: 'glm-5.4', reasoningEffort: 'max' }))
  const opened = fold.apply(makeRoleEvent(11, 2, 'executor', 'handoff', 'planner', { provider: 'zai', model: 'glm-5.3-flash', reasoningEffort: 'high' }))
  fold.apply(makeAssistantEvent(12, 3, MD_REPLY))
  const openCard = opened.openedCard
  assert.ok(openCard && !openCard.closed)
  // Pull the freshly folded card from state (assistant event updates it in place).
  const liveCard = fold.getState().cards.find(c => c.kind === 'phase' && c.role === 'executor' && !c.closed)
  const lines = bodyLines(new OrchestratorPhaseCardComponent(liveCard, () => darkTheme), 84)
  const preview = lines.find(l => l.includes('LLM reply'))
  assert.ok(preview, 'open card must still show the LLM reply preview line')
  // stripMarkdownLine flattens '# Report\n- did a\n- did b\n**done**' to one line.
  assert.ok(!lines.some(l => l.trim() === '- did a'), 'open card must NOT expand markdown')
  assert.ok(!lines.some(l => l.trim() === 'Report'), 'open card must NOT render markdown headings')
})

test('closed card with GFM table reply stays within width at 80 columns', () => {
  const fold = new OrchestratorStateFold()
  fold.apply(makeRoleEvent(10, 1, 'planner', 'activate', null, { provider: 'zai', model: 'glm-5.4', reasoningEffort: 'max' }))
  fold.apply(makeAssistantEvent(11, 2, '| a | b |\n| --- | --- |\n| 1 | 2 |'))
  const sealed = fold.apply(makeRoleEvent(12, 3, 'executor', 'handoff', 'planner', { provider: 'zai', model: 'glm-5.3-flash', reasoningEffort: 'high' }))
  const plannerCard = sealed.updatedCards.find(c => c.kind === 'phase' && c.role === 'planner' && c.closed)
  const lines = new OrchestratorPhaseCardComponent(plannerCard, () => darkTheme).render(80)
  for (const line of lines) {
    assert.ok(visibleWidth(stripAnsi(line)) <= 80, `line overflows 80: ${stripAnsi(line)}`)
  }
})

test('sealed card with 2 replies: #1 is a one-line preview, #2 expands as Markdown', () => {
  const fold = new OrchestratorStateFold()
  fold.apply(makeRoleEvent(10, 1, 'planner', 'activate', null, { provider: 'zai', model: 'glm-5.4', reasoningEffort: 'max' }))
  fold.apply(makeRoleEvent(11, 2, 'executor', 'handoff', 'planner', { provider: 'zai', model: 'glm-5.3-flash', reasoningEffort: 'high' }))
  // Reply #1: a passing remark. Reply #2: the conclusion.
  fold.apply(makeAssistantEvent(12, 3, 'Working on it'))
  fold.apply(makeAssistantEvent(13, 4, MD_REPLY))
  const sealed = fold.apply(makeRoleEvent(14, 5, 'planner', 'review', 'executor', { provider: 'zai', model: 'glm-5.4', reasoningEffort: 'max' }))
  const executorCard = sealed.updatedCards.find(c => c.kind === 'phase' && c.role === 'executor' && c.closed)
  assert.ok(executorCard)
  assert.equal(executorCard.card.replies.length, 2, 'both replies are kept on the card')
  const lines = bodyLines(new OrchestratorPhaseCardComponent(executorCard, () => darkTheme), 84)
  // Reply #1 folded into one preview line, on the same row as its label.
  assert.ok(lines.some(l => l.includes('Working on it') && l.includes('LLM reply')),
    'reply #1 must stay a single preview line')
  // Reply #2 expands: heading text on its own line, list items separated.
  assert.ok(lines.some(l => l.trim() === 'Report'), 'reply #2 heading must render')
  assert.ok(lines.some(l => l.trim() === '- did a') && lines.some(l => l.trim() === '- did b'))
  assert.ok(!lines.some(l => l.includes('# Report')), 'no raw markdown heading')
  // Exactly one expanded block: only the conclusion carries a bare label line.
  const bareLabels = lines.filter(l => l.trim() === '▸ LLM reply')
  assert.equal(bareLabels.length, 1, 'exactly one expanded reply (the last)')
})

test('Planner card closed by done drops only its last reply (the Final card renders it)', () => {
  const fold = new OrchestratorStateFold()
  fold.apply(makeRoleEvent(10, 1, 'planner', 'activate', null, { provider: 'zai', model: 'glm-5.4', reasoningEffort: 'max' }))
  fold.apply(makeAssistantEvent(11, 2, 'Working on it'))
  fold.apply(makeAssistantEvent(12, 3, MD_REPLY))
  const sealed = fold.apply(makeRoleEvent(13, 4, 'planner', 'done', 'planner', { provider: 'zai', model: 'glm-5.4', reasoningEffort: 'max' }))
  const doneCard = sealed.updatedCards.find(c => c.kind === 'phase' && c.role === 'planner' && c.closed)
  assert.ok(doneCard, 'expected the sealed planner card')
  assert.equal(doneCard.closedReason, 'done')
  const lines = bodyLines(new OrchestratorPhaseCardComponent(doneCard, () => darkTheme), 84)
  // The LAST reply belongs to the Final card — not expanded (and not previewed) here.
  assert.ok(!lines.some(l => l.includes('Report')), 'the conclusion is the Final card\'s job')
  assert.ok(!lines.some(l => l.includes('- did a')), 'no expanded markdown block on a done card')
  // Earlier replies survive as previews: dropping ALL of them hid the turn's
  // only visible text whenever the plugin sent no summary (regression N-1).
  assert.ok(lines.some(l => l.includes('Working on it')), 'earlier replies stay visible as previews')
})

test('done record with no summary backfills the Final card from the sealed reply', () => {
  const fold = new OrchestratorStateFold()
  fold.apply(makeRoleEvent(10, 1, 'planner', 'activate', null, { provider: 'zai', model: 'glm-5.4', reasoningEffort: 'max' }))
  fold.apply(makeAssistantEvent(11, 2, MD_REPLY))
  // No `summary` on the record — the plugin often sends none.
  const sealed = fold.apply(makeRoleEvent(12, 3, 'planner', 'done', 'planner', { provider: 'zai', model: 'glm-5.4', reasoningEffort: 'max' }))
  const finalEntry = sealed.openedFinalCard
  assert.ok(finalEntry, 'expected a Final card')
  assert.equal(finalEntry.summary, MD_REPLY, 'summary backfilled from the last reply')
  // And it actually renders as Markdown, so the text is visible somewhere.
  const finalLines = new OrchestratorFinalCardComponent(finalEntry, () => darkTheme).render(84).map(stripAnsi)
  assert.ok(finalLines.some(l => l.includes('Report')), 'the conclusion is on screen')
})

test('plugin-supplied closedCard replies are capped to PHASE_REPLIES_CAP and per-reply length', () => {
  const fold = new OrchestratorStateFold()
  fold.apply(makeRoleEvent(10, 1, 'planner', 'activate', null, { provider: 'zai', model: 'glm-5.4', reasoningEffort: 'max' }))
  fold.apply(makeRoleEvent(11, 2, 'executor', 'handoff', 'planner', { provider: 'zai', model: 'glm-5.3-flash', reasoningEffort: 'high' }))
  const huge = 'x'.repeat(9000)
  const replies = Array.from({ length: 20 }, (_, i) => ({ seq: i + 1, text: i === 19 ? huge : `reply ${i + 1}` }))
  const closedCard = {
    openSeq: 11,
    role: 'executor',
    startedAt: 2,
    latestTool: null,
    asks: [],
    todos: [],
    replies,
  }
  const sealed = fold.apply({
    seq: 12,
    time: 3,
    type: ORCHESTRATOR_ROLE_RECORD,
    ignorable: true,
    data: {
      role: 'planner', reason: 'review', plan: '# P', notes: null, reviewRound: 1,
      prev: 'executor', selection: { provider: 'zai', model: 'glm-5.4', reasoningEffort: 'max' },
      closedCard,
    },
  })
  const executorCard = sealed.updatedCards.find(c => c.kind === 'phase' && c.role === 'executor')
  assert.ok(executorCard)
  assert.equal(executorCard.card.replies.length, 12, 'exactly PHASE_REPLIES_CAP replies survive')
  for (const reply of executorCard.card.replies) {
    assert.ok(reply.text.length <= 4000, `reply text capped (got ${reply.text.length})`)
  }
  // The surviving tail keeps the most recent replies (the conclusion).
  assert.ok(executorCard.card.replies.at(-1).text.endsWith('…'), 'the oversized last reply is truncated')
})

test('DshSessionBridge: isReplaying() is true only while replay() feeds onEvent', async () => {
  const seen = []
  const ctx = {
    on() { return () => {} },
    get() { return undefined },
    agents: {
      async create() { return { agent: { session: { id: 'orc-replay-session' } }, async dispose() {} } },
    },
  }
  const bridge = new DshSessionBridge(ctx, {
    onLive: () => {},
    onStatus: () => {},
    onEvent: () => seen.push(bridge.isReplaying()),
  })
  await bridge.ensureAgent()
  assert.equal(bridge.isReplaying(), false, 'idle before replay')
  bridge.replay([
    { seq: 1, time: 1, type: 'user/message', surfaceOp: 'append', data: { turn: 1 } },
    { seq: 2, time: 2, type: 'assistant/message', surfaceOp: 'append', data: { turn: 1, step: 1, message: { role: 'assistant', content: [] }, stream: [] } },
  ])
  assert.deepEqual(seen, [true, true], 'every replayed event sees the flag set')
  assert.equal(bridge.isReplaying(), false, 'cleared once replay returns')
  // A throwing listener must not leave the bridge stuck in replay mode.
  const thrower = new DshSessionBridge({
    on() { return () => {} },
    get() { return undefined },
    agents: { async create() { return { agent: { session: { id: 'orc-throw' } }, async dispose() {} } } },
  }, {
    onLive: () => {},
    onStatus: () => {},
    onEvent: () => { throw new Error('listener boom') },
  })
  await thrower.ensureAgent()
  assert.throws(() => thrower.replay([{ seq: 1, time: 1, type: 'user/message', surfaceOp: 'append', data: { turn: 1 } }]))
  assert.equal(thrower.isReplaying(), false, 'finally restores the flag')
})

test('DshSessionBridge: clearSelection() drops the pending route so a resume cannot inherit it', async () => {
  const ctx = {
    on() { return () => {} },
    get() { return undefined },
    agents: {
      async create() { return { agent: { session: { id: 'orc-clear-session' } }, async dispose() {} } },
    },
  }
  const bridge = new DshSessionBridge(ctx, { onLive: () => {}, onStatus: () => {}, onEvent: () => {} })
  bridge.setSelection({ provider: 'dsh-orchestrator', model: 'orchestrator' })
  assert.deepEqual(bridge.getSelection(), { provider: 'dsh-orchestrator', model: 'orchestrator' })
  bridge.clearSelection()
  assert.equal(bridge.getSelection(), undefined, 'no route survives to carry into agents.resume')
})

test('DshSessionBridge: getRemoteWatchId() is undefined while driving its own session', async () => {
  const ctx = {
    on() { return () => {} },
    get() { return undefined },
    agents: {
      async create() { return { agent: { session: { id: 'orc-own-session' } }, async dispose() {} } },
    },
  }
  const bridge = new DshSessionBridge(ctx, { onLive: () => {}, onStatus: () => {}, onEvent: () => {} })
  // Before a session exists and after creating one, this process OWNS the
  // session — so the activation hook must treat its events as live.
  assert.equal(bridge.getRemoteWatchId(), undefined, 'no watch before a session')
  await bridge.ensureAgent()
  assert.equal(bridge.getRemoteWatchId(), undefined, 'owning a session is not watching one')
})

test('planner todo_write updates planner phase card without polluting sessionTodos, and handoff freezes plan/notes', () => {
  const fold = new OrchestratorStateFold()
  const opened = fold.apply(makeRoleEvent(1, 10, 'planner', 'activate', null, { provider: 'anthropic', model: 'opus', reasoningEffort: 'high' }))
  assert.ok(opened.openedCard)

  fold.apply({
    seq: 2, time: 20, type: 'todo/write', surfaceOp: 'append',
    data: { todos: [{ content: 'Read state.ts', status: 'pending' }, { content: 'Draft plan', status: 'pending' }] },
  })
  assert.equal(fold.getState().activeCard.todos.length, 2)
  assert.deepEqual(fold.getState().sessionTodos, [], 'planner todo_write must not pollute sessionTodos')

  fold.apply({ seq: 3, time: 25, type: 'step/start', surfaceOp: 'append', data: {} })
  assert.equal(fold.getState().activeCard.todos[0].status, 'in_progress')
  assert.deepEqual(fold.getState().sessionTodos, [])

  const livePlannerComp = new OrchestratorPhaseCardComponent(opened.openedCard, () => lightTheme)
  const liveLines = livePlannerComp.render(80).map(stripAnsi).join('\n')
  assert.match(liveLines, /Read state\.ts/)
  assert.match(liveLines, /Draft plan/)

  // Handoff R0 freezes handoffPlan and renders closed planner todos expanded by default
  const handoffR0 = fold.apply({
    seq: 4, time: 30, type: ORCHESTRATOR_ROLE_RECORD, ignorable: true,
    data: {
      role: 'executor', reason: 'handoff', plan: '# Ship Feature\n\n## Steps\n1. Edit\n2. Verify', notes: null,
      reviewRound: 0, prev: 'planner', selection: { provider: 'zai', model: 'glm-5.3' },
      closedCard: {
        openSeq: 1, role: 'planner', startedAt: 10, latestTool: null, asks: [],
        todos: [{ no: 1, text: 'Read state.ts', status: 'completed' }, { no: 2, text: 'Draft plan', status: 'completed' }],
        replies: [],
      },
    },
  })
  const closedR0 = handoffR0.updatedCards.find(c => c.kind === 'phase' && c.role === 'planner')
  assert.ok(closedR0)
  assert.equal(closedR0.handoffPlan, '# Ship Feature\n\n## Steps\n1. Edit\n2. Verify')
  assert.equal(closedR0.handoffNotes, '')
  const r0Text = new OrchestratorPhaseCardComponent(closedR0, () => lightTheme).render(80).map(stripAnsi).join('\n')
  assert.match(r0Text, /2\/2/)
  assert.match(r0Text, /Read state\.ts/, 'closed planner todos render expanded by default')
  assert.match(r0Text, /Draft plan/, 'closed planner todos render expanded by default')
  assert.match(r0Text, /Ship Feature/)

  // Review R1 send-back freezes handoffNotes and shows notes + plan heading
  const reviewOpen = fold.apply(makeRoleEvent(5, 40, 'planner', 'review', 'executor', { provider: 'anthropic', model: 'opus' }))
  fold.apply({
    seq: 6, time: 45, type: 'todo/write', surfaceOp: 'append',
    data: { todos: [{ content: 'Check diff', status: 'completed' }] },
  })
  assert.deepEqual(fold.getState().sessionTodos.map(t => t.text), ['Edit', 'Verify'], 'review todo_write must preserve executor sessionTodos')
  const handoffR1 = fold.apply({
    seq: 7, time: 50, type: ORCHESTRATOR_ROLE_RECORD, ignorable: true,
    data: {
      role: 'executor', reason: 'handoff', plan: '# Ship Feature\n\n## Steps\n1. Edit\n2. Verify', notes: 'Fix missing edge case test.',
      reviewRound: 1, prev: 'planner', selection: { provider: 'zai', model: 'glm-5.3' },
    },
  })
  const closedR1 = handoffR1.updatedCards.find(c => c.kind === 'phase' && c.seq === 5)
  assert.ok(closedR1)
  const r1Text = new OrchestratorPhaseCardComponent(closedR1, () => lightTheme).render(80).map(stripAnsi).join('\n')
  assert.match(r1Text, /Fix missing edge case test\./)
  assert.match(r1Text, /# Ship Feature/)
  assert.ok(reviewOpen.openedCard)
})

test('Timeline UI: Planner & Executor cards, CJK width safety, Dock badge, and Inspector Plan tab', () => {
  const fold = new OrchestratorStateFold()
  const open = fold.apply(makeRoleEvent(1, 10, 'planner', 'user', null, { provider: 'zai', model: 'glm-5.4', reasoningEffort: 'max' }))
  fold.apply({
    seq: 2,
    time: 15,
    type: 'plugin:timeline/tree',
    data: {
      tree: {
        id: 'tl-ui',
        title: '支持时间线任务树替代 Todo',
        tasks: [
          { id: 'g1', parent: null, title: '核心改造', status: 'active', done: [0, 1], timeShare: 1, priority: 'P0' },
          { id: 't1', parent: 'g1', title: '折叠状态机与事件投影', status: 'done', done: [1, 1], timeShare: 1, priority: 'P0' },
          { id: 't2', parent: 'g1', title: '卡片内嵌树状进度条', status: 'active', done: [1, 2], timeShare: 1, priority: 'P0', note: '遵循 CJK 裁剪铁律' },
        ],
      },
    },
  })

  // Planner card renders embedded Timeline tree and respects narrow CJK width
  const plannerCard = open.openedCard
  assert.ok(plannerCard)
  for (const w of [100, 60, 42]) {
    const lines = new OrchestratorPhaseCardComponent(plannerCard, () => darkTheme).render(w)
    for (const line of lines) {
      assert.ok(visibleWidth(stripAnsi(line)) <= w, `planner width ${w} overflowed: ${stripAnsi(line)}`)
    }
  }
  const plannerText = new OrchestratorPhaseCardComponent(plannerCard, () => darkTheme).render(96).map(stripAnsi).join('\n')
  assert.match(plannerText, /🌳/)
  assert.match(plannerText, /支持时间线任务树替代 Todo/)
  assert.match(plannerText, /75% \(1\/2\)/)
  assert.match(plannerText, /\[t1\]/)
  assert.match(plannerText, /\[t2\]/)
  assert.match(plannerText, /\[P0\]/)
  assert.match(plannerText, /遵循 CJK 裁剪铁律/)

  // Handoff to Executor card inherits Timeline tree instead of legacy Todo
  const handoff = fold.apply({
    seq: 3,
    time: 20,
    type: ORCHESTRATOR_ROLE_RECORD,
    ignorable: true,
    data: {
      role: 'executor',
      reason: 'handoff',
      plan: '# Plan\n## Steps\n1. Legacy todo step',
      notes: null,
      reviewRound: 1,
      prev: 'planner',
      selection: { provider: 'zai', model: 'glm-5.3', reasoningEffort: 'high' },
    },
  })
  const execText = new OrchestratorPhaseCardComponent(handoff.openedCard, () => lightTheme).render(96).map(stripAnsi).join('\n')
  assert.match(execText, /支持时间线任务树替代 Todo/)
  assert.match(execText, /75% \(1\/2\)/)
  assert.match(execText, /\[t2\]/)
  assert.doesNotMatch(execText, /Legacy todo step/)

  // Dock shows Timeline progress badge and clips cleanly
  const dockPlain = formatOrchestratorDockPlain(fold.getState(), true, 120)
  assert.match(dockPlain, /Timeline 75% \(1\/2\)/)

  // Inspector Plan tab renders hierarchical Timeline tree
  const inspectorDoc = buildInspectorTabContainer('plan', fold.getState(), darkTheme)
  const inspectorText = inspectorDoc.render(96).map(stripAnsi).join('\n')
  assert.match(inspectorText, /支持时间线任务树替代 Todo/)
  assert.match(inspectorText, /\[t1\]/)
  assert.match(inspectorText, /\[t2\]/)
  assert.match(inspectorText, /遵循 CJK 裁剪铁律/)
})
