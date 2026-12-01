/**
 * Pure Orchestrator state fold tests (src/orchestrator-state.ts → lib/orchestrator-state.js).
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  dockTaskBadgeOf,
  ORCHESTRATOR_PHASE_RECORD,
  ORCHESTRATOR_ROLE_RECORD,
  OrchestratorStateFold,
  planTodosOf,
  stripMarkdownLine,
  summarizeToolCall,
} from '../lib/orchestrator-state.js'

let nextSeq = 1
function ev(type, data, extra = {}) {
  return {
    seq: nextSeq++,
    time: 1_700_000_000_000 + nextSeq * 1000,
    type,
    data,
    ...extra,
  }
}

function roleEv(data, ignorable = true) {
  return ev(ORCHESTRATOR_ROLE_RECORD, data, ignorable ? { ignorable: true } : {})
}

function phaseEv(data, ignorable = true) {
  return ev(ORCHESTRATOR_PHASE_RECORD, data, ignorable ? { ignorable: true } : {})
}

test('OrchestratorStateFold: initial state is inactive with no cards', () => {
  const fold = new OrchestratorStateFold()
  const s = fold.getState()
  assert.equal(s.seen, false)
  assert.equal(s.role, null)
  assert.equal(s.cards.length, 0)
  assert.equal(fold.isActive(), false)
  assert.equal(fold.hasInspectorData(), false)
})

test('OrchestratorStateFold: ignores non-ignorable or malformed plugin records', () => {
  const fold = new OrchestratorStateFold()
  const r1 = fold.apply(roleEv({ role: 'planner', reason: 'activate', plan: null, notes: null, reviewRound: 0, prev: null, selection: null }, false))
  assert.equal(r1.changed, false)
  assert.equal(fold.isActive(), false)

  const r2 = fold.apply(roleEv({ role: 'bogus', reason: 'activate' }, true))
  assert.equal(r2.changed, false)
  assert.equal(fold.isActive(), false)
})

test('OrchestratorStateFold: full planner -> handoff -> executor -> review -> done lifecycle', () => {
  nextSeq = 1
  const fold = new OrchestratorStateFold()
  const plannerSel = { provider: 'zai', model: 'glm-5.4', reasoningEffort: 'max' }
  const executorSel = { provider: 'zai', model: 'glm-5.3-flash', reasoningEffort: 'high' }

  // 1. Activate planner
  const openPlanner = fold.apply(roleEv({
    role: 'planner',
    reason: 'activate',
    plan: null,
    notes: null,
    reviewRound: 0,
    prev: null,
    selection: plannerSel,
  }))
  assert.equal(openPlanner.changed, true)
  assert.equal(openPlanner.openedCard?.role, 'planner')
  assert.equal(fold.isActive(), true)

  // 2. Planner streams delta, runs web_search, asks question, replies
  const streamUpdate = fold.applyStreamDelta({ type: 'text-delta', text: 'Checking repo...\nSecond line' })
  assert.equal(streamUpdate?.streamPreview, 'Second line')

  fold.apply(ev('tool/call', { turn: 1, step: 1, callId: 'c1', name: 'web_search', arguments: '{"query":"dsh"}' }, { surfaceOp: 'append' }))
  fold.apply(ev('tool/result', {
    turn: 1,
    step: 1,
    message: { role: 'tool', toolCallId: 'c1', isError: false, content: [{ type: 'text', text: 'ok' }], source: { callId: 'c1' } },
  }, { surfaceOp: 'append' }))
  assert.equal(fold.getState().activeCard?.latestTool?.status, 'done')

  fold.apply(ev('tool/call', {
    turn: 1,
    step: 1,
    callId: 'c_ask',
    name: 'ask_user_question',
    arguments: JSON.stringify({ questions: [{ id: 'q1', question: 'Format?' }] }),
  }, { surfaceOp: 'append' }))
  fold.apply(ev('user/message', {
    role: 'user',
    source: { kind: 'user-question-reply', callId: 'c_ask' },
    content: [{ type: 'text', text: JSON.stringify({ answers: [{ id: 'q1', selected: ['Markdown'] }] }) }],
  }, { surfaceOp: 'append' }))
  assert.equal(fold.getState().activeCard?.asks[0]?.items[0]?.answer, 'Markdown')

  fold.apply(ev('assistant/message', {
    turn: 1,
    step: 1,
    message: {
      role: 'assistant',
      content: [
        { type: 'reasoning', text: 'thinking' },
        { type: 'text', text: '**Plan ready** to execute' },
      ],
    },
    stream: [],
  }, { surfaceOp: 'append' }))
  assert.equal(fold.wasLastAssistantMuted(), true)
  assert.equal(fold.getState().activeCard?.replies[0]?.text, '**Plan ready** to execute')

  // 3. Handoff to executor
  const plan = '# Demo Plan\n## Steps\n1. Inspect repo\n2. Run tests'
  const closedPlannerSnapshot = fold.getState().activeCard
  const handoff = fold.apply(roleEv({
    role: 'executor',
    reason: 'handoff',
    plan,
    notes: null,
    reviewRound: 0,
    prev: 'planner',
    selection: executorSel,
    phase: { toolCalls: 2, toolFailures: 0, reasoningBlocks: 1, byTool: { web_search: 1, ask_user_question: 1 } },
    phaseSteps: 0,
    closedCard: closedPlannerSnapshot,
  }))
  assert.equal(handoff.updatedCards.length, 1)
  assert.equal(handoff.updatedCards[0]?.closed, true)
  assert.equal(handoff.openedCard?.role, 'executor')
  assert.equal(handoff.openedCard?.card.todos.length, 2)
  assert.equal(fold.getState().switches, 1)

  // 4. Executor step + bash failure + todo_write
  fold.apply(ev('step/start', { turn: 1, step: 2 }))
  assert.equal(fold.getState().sessionTodos[0]?.status, 'in_progress')

  fold.apply(ev('tool/call', { turn: 1, step: 2, callId: 'b1', name: 'bash', arguments: '{"command":"pnpm test"}' }, { surfaceOp: 'append' }))
  fold.apply(ev('tool/result', {
    turn: 1,
    step: 2,
    message: { role: 'tool', toolCallId: 'b1', isError: false, content: [{ type: 'text', text: 'fail\n[exit code: 1]' }], source: { callId: 'b1' } },
  }, { surfaceOp: 'append' }))
  assert.equal(fold.getState().consecutiveFailures, 1)
  assert.equal(fold.getState().sessionActivity.toolFailures, 1)

  fold.apply(ev('todo/write', {
    todos: [
      { content: 'Inspect repo', status: 'completed' },
      { content: 'Run tests', status: 'completed' },
    ],
  }))
  assert.equal(fold.getState().sessionTodos.every(t => t.status === 'completed'), true)

  // 5. Return for review -> done completion card
  fold.apply(roleEv({
    role: 'planner',
    reason: 'review',
    plan,
    notes: null,
    reviewRound: 0,
    prev: 'executor',
    selection: plannerSel,
    phase: { toolCalls: 1, toolFailures: 1, reasoningBlocks: 0, byTool: { bash: 1 } },
    phaseSteps: 1,
    closedCard: fold.getState().activeCard,
  }))

  const done = fold.apply(roleEv({
    role: 'planner',
    reason: 'done',
    plan,
    notes: null,
    reviewRound: 0,
    prev: 'planner',
    selection: plannerSel,
    summary: 'All checks passed.',
    phase: { toolCalls: 3, toolFailures: 1, reasoningBlocks: 1, byTool: { web_search: 1, ask_user_question: 1, bash: 1 } },
    phaseSteps: 1,
    closedCard: fold.getState().activeCard,
  }))
  assert.equal(done.openedFinalCard?.kind, 'final')
  assert.equal(done.openedFinalCard?.summary, 'All checks passed.')
  assert.equal(fold.getState().cards.length, 4) // planner, executor, review planner, final
  assert.equal(fold.getState().running, false)
})

test('OrchestratorStateFold: phase seal closes direct-answer card without final card', () => {
  nextSeq = 1
  const fold = new OrchestratorStateFold()
  const opened = fold.apply(roleEv({
    role: 'planner',
    reason: 'user',
    plan: null,
    notes: null,
    reviewRound: 0,
    prev: 'planner',
    selection: { provider: 'zai', model: 'glm-5.4' },
  }))
  const openSeq = opened.openedCard.seq
  fold.apply(ev('assistant/message', {
    turn: 1,
    step: 1,
    message: { role: 'assistant', content: [{ type: 'text', text: 'Direct answer body' }] },
    stream: [],
  }, { surfaceOp: 'append' }))

  const sealed = fold.apply(phaseEv({
    openSeq,
    card: fold.getState().activeCard,
  }))
  assert.equal(sealed.openedFinalCard, undefined)
  assert.equal(sealed.updatedCards.length, 1)
  assert.equal(sealed.updatedCards[0]?.closedReason, 'direct')
  assert.equal(fold.getState().activeCard, null)
})

test('helpers: planTodosOf, summarizeToolCall, stripMarkdownLine, dockTaskBadgeOf', () => {
  const todos = planTodosOf('# Title\n```md\n## Steps\n99. ignored\n```\n## Steps\n1. First step\n  1. sub-bullet ignored\n2) Second step\n## Other\n3. ignored')
  assert.deepEqual(todos, [
    { no: 1, text: 'First step', status: 'pending' },
    { no: 2, text: 'Second step', status: 'pending' },
  ])

  assert.equal(summarizeToolCall('bash', '{"command":"git status"}'), 'git status')
  assert.equal(stripMarkdownLine('## **Hello** [world](https://x) `code`'), 'Hello world code')

  const fold = new OrchestratorStateFold()
  fold.apply(roleEv({
    role: 'planner',
    reason: 'activate',
    plan: null,
    notes: null,
    reviewRound: 0,
    prev: null,
    selection: { provider: 'zai', model: 'glm-5.4' },
  }))
  const badge = dockTaskBadgeOf(fold.getState(), true)
  assert.deepEqual(badge, { kind: 'plan', state: 'live', phase: 'planning' })
})
