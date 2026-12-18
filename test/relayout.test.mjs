/**
 * Resize relayout guard (src/relayout.ts + the resize timer in src/index.ts).
 * A throw from `renderer.relayout()` used to escape the 0ms resize timer as
 * an uncaught exception and kill the TUI; the guard keeps it contained and
 * reports once through the shared notice channel.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { runRelayoutGuarded } from '../lib/relayout.js'

test('a throwing relayout does not escape and reports exactly once', () => {
  const failure = new TypeError('Cannot read properties of null (reading \'name\')')
  let calls = 0
  const reported = []
  const renderer = {
    relayout() {
      calls++
      throw failure
    },
  }
  assert.doesNotThrow(() => {
    runRelayoutGuarded(renderer, message => reported.push(message))
  })
  assert.equal(calls, 1, 'relayout was attempted once')
  assert.equal(reported.length, 1, 'error channel called exactly once')
  assert.ok(reported[0].includes(failure.message), `report carries the failure (${reported[0]})`)
  assert.ok(!reported[0].includes('{error}'), 'template placeholder substituted')
})

test('a throwing notice reporter is contained too', () => {
  const renderer = { relayout() { throw new Error('boom') } }
  assert.doesNotThrow(() => {
    runRelayoutGuarded(renderer, () => { throw new Error('sink down') })
  })
})

test('a healthy relayout calls relayout once and never reports', () => {
  let calls = 0
  let reports = 0
  const renderer = { relayout() { calls++ } }
  runRelayoutGuarded(renderer, () => { reports++ })
  assert.equal(calls, 1, 'relayout called once')
  assert.equal(reports, 0, 'no error reported on the normal path')
})
