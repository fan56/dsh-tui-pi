/**
 * Catalog display-name lookup tests (model-display.ts).
 * Pure seam — no terminal, no real services.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { createModelNameLookup, displayNameOf } from '../lib/model-display.js'

test('displayNameOf: uses name, falls back to id when empty or missing', () => {
  assert.equal(displayNameOf({ name: 'GLM-5.3-Flash' }, 'glm-5.3-flash'), 'GLM-5.3-Flash')
  assert.equal(displayNameOf({ name: '' }, 'glm-5.3-flash'), 'glm-5.3-flash')
  assert.equal(displayNameOf(undefined, 'glm-5.3-flash'), 'glm-5.3-flash')
  assert.equal(displayNameOf({}, 'glm-5.3-flash'), 'glm-5.3-flash')
})

test('createModelNameLookup: first call returns id, repaint after fill, cached name thereafter', async () => {
  let renderCount = 0
  const ctx = {
    get(name) {
      if (name === 'llm') {
        return { resolveModelInfo: async () => ({ name: 'GLM-5.3-Flash' }) }
      }
      return undefined
    },
  }
  const get = createModelNameLookup(ctx, () => { renderCount += 1 })
  assert.equal(get('zai', 'glm-5.3-flash'), 'glm-5.3-flash') // sync, cache miss
  assert.equal(renderCount, 0) // getter never repaints
  // Let the async fill settle.
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(renderCount, 1)
  assert.equal(get('zai', 'glm-5.3-flash'), 'GLM-5.3-Flash')
  assert.equal(renderCount, 1) // no extra repaint on cache hit
})

test('createModelNameLookup: missing llm service always yields id, no repaint', async () => {
  let renderCount = 0
  const ctx = { get() { return undefined } }
  const get = createModelNameLookup(ctx, () => { renderCount += 1 })
  assert.equal(get('zai', 'glm-5.3-flash'), 'glm-5.3-flash')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(renderCount, 0)
  assert.equal(get('zai', 'glm-5.3-flash'), 'glm-5.3-flash')
})

test('createModelNameLookup: a rejected resolve keeps id and does not repaint', async () => {
  let renderCount = 0
  const ctx = {
    get(name) {
      if (name === 'llm') {
        return { resolveModelInfo: async () => { throw new Error('offline') } }
      }
      return undefined
    },
  }
  const get = createModelNameLookup(ctx, () => { renderCount += 1 })
  assert.equal(get('zai', 'glm-5.3-flash'), 'glm-5.3-flash')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(renderCount, 0)
  assert.equal(get('zai', 'glm-5.3-flash'), 'glm-5.3-flash')
})

test('createModelNameLookup: empty model yields empty label, no lookup', async () => {
  let renderCount = 0
  const ctx = { get() { throw new Error('should not be called') } }
  const get = createModelNameLookup(ctx, () => { renderCount += 1 })
  assert.equal(get('zai', ''), '')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(renderCount, 0)
})

test('a rejected resolve fires resolveModelInfo exactly once across many frames', () => {
  let calls = 0
  const ctx = {
    get: name => (name === 'llm'
      ? { resolveModelInfo: () => { calls += 1; return Promise.reject(new Error('catalog down')) } }
      : undefined),
  }
  let repaints = 0
  const get = createModelNameLookup(ctx, () => { repaints += 1 })
  // Simulate 5 render frames before the promise settles, then more afterwards.
  for (let i = 0; i < 5; i += 1) assert.equal(get('zai', 'glm-5.4'), 'glm-5.4')
  assert.equal(calls, 1, 'the in-flight guard coalesces the pre-settle frames')
  return Promise.resolve().then(() => Promise.resolve()).then(() => {
    // Post-settle frames: the failure is cached as the id, so no new request.
    for (let i = 0; i < 5; i += 1) assert.equal(get('zai', 'glm-5.4'), 'glm-5.4')
    assert.equal(calls, 1, 'a rejected route is never re-requested')
    assert.equal(repaints, 0, 'a failure never repaints')
  })
})

test('a synchronous throw from resolveModelInfo returns the id and does not escape', () => {
  const ctx = {
    get: name => (name === 'llm'
      ? { resolveModelInfo: () => { throw new Error('sync boom') } }
      : undefined),
  }
  const get = createModelNameLookup(ctx, () => {})
  assert.equal(get('zai', 'glm-5.4'), 'glm-5.4', 'no throw escapes the getter')
  assert.equal(get('zai', 'glm-5.4'), 'glm-5.4', 'repeatable')
})
