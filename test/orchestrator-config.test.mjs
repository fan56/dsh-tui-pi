/**
 * Pure Orchestrator config normalization, validation, and op-diff tests
 * (src/orchestrator-config.ts → lib/orchestrator-config.js).
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { initI18n, setLocale } from '../lib/i18n/index.js'
import {
  appliedWorkspaceConfig,
  diffOrchestratorOps,
  matchWorkspaceKey,
  normalizeOrchestratorConfig,
  validateOrchestratorConfig,
  workspaceOrchestratorOps,
} from '../lib/orchestrator-config.js'
import { FieldPanel } from '../lib/panels.js'
import { darkTheme } from '../lib/theme/index.js'

initI18n({ id: 'en' })
setLocale('en')

test('normalizeOrchestratorConfig & appliedWorkspaceConfig merge layers', () => {
  const base = normalizeOrchestratorConfig({
    enabled: true,
    planner: { provider: 'zai', model: 'glm-5.4', effort: 'max' },
    executor: { provider: 'zai', model: 'glm-5.3-flash', effort: 'high' },
    executorStepCap: 40,
  })
  assert.equal(base.enabled, true)
  assert.equal(base.workspaceScoped, true)
  assert.equal(base.executorStepCap, 40)
  assert.equal(base.toolFailThreshold, 2)

  const merged = appliedWorkspaceConfig(base, {
    executor: { model: 'glm-4.5-air' },
    toolFailThreshold: 4,
  })
  assert.equal(merged.executor.provider, 'zai')
  assert.equal(merged.executor.model, 'glm-4.5-air')
  assert.equal(merged.executor.effort, 'high')
  assert.equal(merged.toolFailThreshold, 4)
  assert.equal(merged.planner.model, 'glm-5.4')
})

test('matchWorkspaceKey tolerates trailing path separators', () => {
  const map = { '/Users/dev/project/': { enabled: false } }
  assert.equal(matchWorkspaceKey(map, '/Users/dev/project'), '/Users/dev/project/')
  assert.equal(matchWorkspaceKey(map, '/Users/dev/other'), undefined)
})

test('validateOrchestratorConfig enforces routes, self-route, distinctness, and numeric bounds', () => {
  const ok = normalizeOrchestratorConfig({
    enabled: true,
    planner: { provider: 'zai', model: 'glm-5.4', effort: 'max' },
    executor: { provider: 'zai', model: 'glm-5.3-flash', effort: 'high' },
  })
  assert.deepEqual(validateOrchestratorConfig(ok), [])

  const selfRef = { ...ok, planner: { provider: 'dsh-orchestrator', model: 'orchestrator', effort: '' } }
  assert.match(validateOrchestratorConfig(selfRef)[0], /dsh-orchestrator/)

  const identical = { ...ok, executor: { ...ok.planner } }
  assert.match(validateOrchestratorConfig(identical)[0], /same model/)

  const badCap = { ...ok, executorStepCap: 2 }
  assert.match(validateOrchestratorConfig(badCap)[0], /5.*500/)
})

test('diffOrchestratorOps & workspaceOrchestratorOps produce minimal set/unset ops', () => {
  const accepted = normalizeOrchestratorConfig({
    enabled: true,
    planner: { provider: 'zai', model: 'glm-5.4', effort: 'max' },
    executor: { provider: 'zai', model: 'glm-5.3-flash', effort: 'high' },
  })
  const nextGlobal = {
    ...accepted,
    executorStepCap: 50,
  }
  assert.deepEqual(diffOrchestratorOps(accepted, nextGlobal), [
    { op: 'set', path: ['executorStepCap'], value: 50 },
  ])

  // Workspace override set, then reverted back to global -> cleans whole entry
  const wsNext = { ...accepted, executor: { ...accepted.executor, model: 'glm-4.5-air' } }
  const setOps = workspaceOrchestratorOps(accepted, '/repo/a', wsNext, {})
  assert.deepEqual(setOps, [
    { op: 'set', path: ['workspaces', '/repo/a', 'executor', 'model'], value: 'glm-4.5-air' },
  ])

  const revertOps = workspaceOrchestratorOps(accepted, '/repo/a', accepted, { executor: { model: 'glm-4.5-air' } })
  assert.deepEqual(revertOps, [
    { op: 'unset', path: ['workspaces', '/repo/a', 'executor', 'model'] },
    { op: 'unset', path: ['workspaces', '/repo/a'] },
  ])
})

test('FieldPanel preserves preselected field index across panel rebuilds', () => {
  const fields = [
    { key: 'Workspace scoped', value: 'on' },
    { key: 'Edit scope', value: 'Global' },
    { key: 'Enabled', value: 'off' },
    { key: 'Planner', value: 'a/b' },
  ]
  const panel = new FieldPanel(darkTheme, {
    title: 'Config',
    fields,
    preselect: 2,
    onEdit() {},
    onCancel() {},
  })
  assert.equal(panel.selectedIndex(), 2)
  panel.handleInput('\x1b[B') // down -> 3
  assert.equal(panel.selectedIndex(), 3)
  const rebuilt = new FieldPanel(darkTheme, {
    title: 'Config',
    fields,
    preselect: panel.selectedIndex(),
    onEdit() {},
    onCancel() {},
  })
  assert.equal(rebuilt.selectedIndex(), 3)
})
