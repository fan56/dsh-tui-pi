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

test('OrchestratorStateFold: plugin:timeline/* folding, turn isolation, priority, remove, closedCard & skip synthetic todo', () => {
  nextSeq = 1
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

  // 1. Create tree with group + done + active (with note) + paused + retired
  const tlUp = fold.apply(ev('plugin:timeline/tree', {
    tree: {
      id: 'tree-1',
      title: 'Timeline 迁移计划',
      tasks: [
        { id: 'g1', parent: null, title: '核心模块', status: 'active', done: [0, 1], timeShare: 1, priority: 'P1' },
        { id: 't1', parent: 'g1', title: '状态折叠', status: 'done', done: [1, 1], timeShare: 1 },
        { id: 't2', parent: 'g1', title: '卡片渲染', status: 'active', done: [1, 2], timeShare: 1, note: '正在接线 ANSI 进度条' },
        { id: 't3', parent: 'g1', title: '等待审核', status: 'paused', done: [0, 1], timeShare: 1 },
        { id: 't4', parent: 'g1', title: '已废弃项', status: 'retired', done: [0, 1], timeShare: 1 },
      ],
    },
  }))
  assert.equal(tlUp.changed, true)
  assert.equal(fold.getState().timelinePlanTreeId, 'tree-1')
  assert.equal(fold.getState().timelineActiveTreeId, 'tree-1')
  const snap = fold.getState().timeline
  assert.ok(snap)
  assert.equal(snap.title, 'Timeline 迁移计划')
  assert.equal(snap.done, 1)
  assert.equal(snap.active, 1)
  assert.equal(snap.paused, 1)
  assert.equal(snap.blocked, 0)
  assert.equal(snap.total, 3) // retired excluded
  assert.equal(snap.progress, 0.5) // (1 + 0.5 + 0) / 3
  assert.equal(snap.tasks[1].priority, 'P1') // inherited from group g1
  assert.equal(snap.tasks[2].note, '正在接线 ANSI 进度条')
  assert.deepEqual(dockTaskBadgeOf(fold.getState(), true), {
    kind: 'timeline',
    state: 'live',
    progress: 0.5,
    done: 1,
    total: 3,
    paused: 1,
    blocked: 0,
  })

  // 2. Priority override
  fold.apply(ev('plugin:timeline/priority', { treeId: 'tree-1', taskId: 't2', priority: 'P0' }))
  assert.equal(fold.getState().timeline?.tasks.find(t => t.id === 't2')?.priority, 'P0')

  // 3. Handoff carries Timeline snapshot into Executor card and skips synthetic todo activation
  const handoff = fold.apply(roleEv({
    role: 'executor',
    reason: 'handoff',
    plan: '# Plan\n## Steps\n1. First todo\n2. Second todo',
    notes: null,
    reviewRound: 0,
    prev: 'planner',
    selection: { provider: 'zai', model: 'glm-5.3' },
  }))
  assert.equal(handoff.openedCard?.card.timeline?.treeId, 'tree-1')
  fold.apply(ev('step/start', { turn: 1, step: 1 }))
  assert.equal(fold.getState().sessionTodos[0]?.status, 'pending')

  // 4. Prepared import + import-ready + select
  fold.apply(ev('plugin:timeline/import', {
    prepared: true,
    callId: 'imp-1',
    tree: { id: 'tree-2', title: 'Imported', tasks: [{ id: 'a1', parent: null, title: 'Only task', status: 'done', done: [1, 1], timeShare: 1 }] },
  }))
  assert.equal(fold.getState().timelineActiveTreeId, 'tree-1')
  fold.apply(ev('plugin:timeline/import-ready', { callId: 'imp-1' }))
  assert.equal(fold.getState().timelineActiveTreeId, 'tree-2')
  assert.equal(fold.getState().timelinePlanTreeId, 'tree-2')
  assert.equal(fold.getState().timeline?.progress, 1)

  fold.apply(ev('plugin:timeline/select', { treeId: 'tree-1' }))
  assert.equal(fold.getState().timelinePlanTreeId, 'tree-1')

  // 5. Remove clears plan binding when removed
  fold.apply(ev('plugin:timeline/remove', { treeId: 'tree-1' }))
  assert.equal(fold.getState().timelinePlanTreeId, null)
  assert.equal(fold.getState().timeline, null)
  assert.equal(fold.getState().timelineActiveTreeId, 'tree-2')

  // 6. New user turn isolates timelinePlanTreeId while keeping session trees
  fold.apply(ev('plugin:timeline/select', { treeId: 'tree-2' }))
  assert.equal(fold.getState().timelinePlanTreeId, 'tree-2')
  fold.apply(roleEv({
    role: 'planner',
    reason: 'user',
    plan: null,
    notes: null,
    reviewRound: 0,
    prev: 'executor',
    selection: { provider: 'zai', model: 'glm-5.4' },
  }))
  assert.equal(fold.getState().timelinePlanTreeId, null)
  assert.equal(fold.getState().timelineActiveTreeId, 'tree-2')

  // 7. summarizeToolCall for timeline_* tools
  assert.equal(summarizeToolCall('timeline_tree', '{"action":"create","title":"Release"}'), 'create: Release')
  assert.equal(summarizeToolCall('timeline_tasks', '{"id":"t2","status":"done"}'), 't2 → done')
  assert.equal(summarizeToolCall('timeline_reply', '{"summary":"All checks green"}'), 'All checks green')
})
