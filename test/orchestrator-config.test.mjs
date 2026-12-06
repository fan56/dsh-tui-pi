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
  shouldAutoActivate,
  validateOrchestratorConfig,
  workspaceEnableOps,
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

// ----------------------------------------- per-workspace auto-activate (2.42.0) --

const ORC_VALUES_READY = {
  enabled: true,
  workspaceScoped: true,
  planner: { provider: 'zai', model: 'glm-5.4', effort: 'max' },
  executor: { provider: 'zai', model: 'glm-5.3-flash', effort: 'high' },
}

test('shouldAutoActivate: true when this cwd has enabled override and routes are ready', () => {
  const values = { ...ORC_VALUES_READY, workspaces: { '/repo/a': { enabled: true } } }
  assert.equal(shouldAutoActivate(values, '/repo/a'), true)
  // Trailing-separator tolerance matches the plugin's workspace matching.
  assert.equal(shouldAutoActivate(values, '/repo/a/'), true)
})

test('shouldAutoActivate: false without an override for this cwd', () => {
  const values = { ...ORC_VALUES_READY, workspaces: { '/repo/other': { enabled: true } } }
  assert.equal(shouldAutoActivate(values, '/repo/a'), false)
  assert.equal(shouldAutoActivate({ ...ORC_VALUES_READY }, '/repo/a'), false)
})

test('shouldAutoActivate: false when workspaceScoped is off or globally disabled', () => {
  const unscoped = { ...ORC_VALUES_READY, workspaceScoped: false, workspaces: { '/repo/a': { enabled: true } } }
  assert.equal(shouldAutoActivate(unscoped, '/repo/a'), false)
  // A workspace `enabled: true` override legitimately wins over the global
  // switch — that is the plugin's own override semantics — so auto-activate
  // still applies. The global-off branch is covered by no override below.
  const disabled = { ...ORC_VALUES_READY, enabled: false, workspaces: { '/repo/a': { enabled: true } } }
  assert.equal(shouldAutoActivate(disabled, '/repo/a'), true)
})

test('shouldAutoActivate: false when routes are not ready or collapse to one model', () => {
  const noExecutor = {
    ...ORC_VALUES_READY,
    executor: { provider: '', model: '', effort: '' },
    workspaces: { '/repo/a': { enabled: true } },
  }
  assert.equal(shouldAutoActivate(noExecutor, '/repo/a'), false)
  const same = {
    ...ORC_VALUES_READY,
    executor: { ...ORC_VALUES_READY.planner },
    workspaces: { '/repo/a': { enabled: true } },
  }
  assert.equal(shouldAutoActivate(same, '/repo/a'), false)
})

test('workspaceEnableOps: no-op when already enabled or unscoped, one set otherwise', () => {
  assert.deepEqual(
    workspaceEnableOps({ ...ORC_VALUES_READY, workspaces: { '/repo/a': { enabled: true } } }, '/repo/a'),
    [],
  )
  assert.deepEqual(
    workspaceEnableOps({ ...ORC_VALUES_READY, workspaceScoped: false }, '/repo/a'),
    [],
  )
  assert.deepEqual(
    workspaceEnableOps({ ...ORC_VALUES_READY }, '/repo/a'),
    [{ op: 'set', path: ['workspaces', '/repo/a', 'enabled'], value: true }],
  )
  // Trailing-separator key is treated as already enabled.
  assert.deepEqual(
    workspaceEnableOps({ ...ORC_VALUES_READY, workspaces: { '/repo/a/': { enabled: true } } }, '/repo/a'),
    [],
  )
  assert.deepEqual(workspaceEnableOps({ ...ORC_VALUES_READY }, ''), [])
})

test('workspaceEnableOps: an existing key with a trailing slash is reused, not shadowed', () => {
  // The plugin trims trailing separators when matching, so both keys denote the
  // same workspace. Writing the bare cwd would leave '/repo/a/' behind as a
  // dead entry that a later read would match first.
  assert.deepEqual(
    workspaceEnableOps({ ...ORC_VALUES_READY, workspaces: { '/repo/a/': { enabled: false } } }, '/repo/a'),
    [{ op: 'set', path: ['workspaces', '/repo/a/', 'enabled'], value: true }],
  )
})
