// IME candidate-window anchoring: every editable surface must expose the
// hardware-cursor marker (CURSOR_MARKER) so pi-tui parks the cursor — and with
// it the Windows IME candidate window — at the editing position instead of
// wherever the last frame's draw left it.
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  CURSOR_MARKER,
} from '@earendil-works/pi-tui'
import {
  initialState,
  enterCustomEdit,
  patchCustomInput,
  renderQuestionsView,
} from '../lib/ask-user.js'
import { EditField } from '../lib/settings.js'
import { githubLight } from '../lib/theme/palette.js'

const theme = { palette: githubLight }
const stripAnsi = line => line.replace(/\x1b\[[0-9;]*m/g, '')
const sentinelQuestion = () => [
  { id: 'q1', question: 'Notes?', header: 'Notes', options: [{ label: 'a' }, { label: 'b' }] },
]

// ------------------------------------------------------------ ask-user --

test('ask-user: the edited sentinel line carries CURSOR_MARKER (IME anchor)', () => {
  const state = enterCustomEdit(initialState(sentinelQuestion()), 0)
  const withText = patchCustomInput(state, 0, cur => cur + 'hello')
  const lines = renderQuestionsView(theme, withText, 80, 20)
  const editLine = lines.find(l => stripAnsi(l).includes('hello'))
  assert.ok(editLine !== undefined, 'the edited text is rendered')
  assert.ok(editLine.includes(CURSOR_MARKER), 'the edit line carries the cursor marker')
})

test('ask-user: the literal "_" fake cursor is gone from the edit line', () => {
  const state = enterCustomEdit(initialState(sentinelQuestion()), 0)
  const lines = renderQuestionsView(theme, state, 80, 20).map(stripAnsi)
  const editLine = lines.find(l => l.endsWith('_'))
  assert.equal(editLine, undefined, 'no line ends with the fake underscore cursor')
})

test('ask-user: the marker rides the LAST wrapped segment (caret is at text end)', () => {
  // Long enough text to fold into multiple wrapped lines at width 40.
  const state = enterCustomEdit(initialState(sentinelQuestion()), 0)
  const withText = patchCustomInput(state, 0, () => 'x'.repeat(120))
  const lines = renderQuestionsView(theme, withText, 40, 20)
  const marked = lines.filter(l => l.includes(CURSOR_MARKER))
  assert.equal(marked.length, 1, 'exactly one line carries the marker')
  const stripped = lines.map(stripAnsi)
  const markerIndex = lines.findIndex(l => l.includes(CURSOR_MARKER))
  // The marker must sit on the LAST line that still shows typed text: nothing
  // below it may carry text, or the caret (and the IME anchor) is stranded
  // above the continuation lines.
  for (let i = markerIndex + 1; i < stripped.length; i++) {
    assert.ok(!stripped[i].includes('x'.repeat(10)), `line ${i} below the marker must not carry typed text, got: ${stripped[i]}`)
  }
  const textLines = stripped.filter(l => l.includes('x'.repeat(10)))
  assert.equal(textLines.at(-1)?.trim(), stripped[markerIndex].trim(), 'the marker line is the last line holding text')
})

test('ask-user: non-editing views carry NO cursor marker at all', () => {
  const lines = renderQuestionsView(theme, initialState(sentinelQuestion()), 80, 20)
  assert.ok(lines.every(l => !l.includes(CURSOR_MARKER)), 'marker only appears while editing')
})

// ------------------------------------------------- settings EditField --

const stubTui = { requestRender() {} }
const makeField = initial => new EditField(stubTui, {
  title: 'Key',
  subtitle: 'Enter the value',
  initial,
  parse: () => ({ kind: 'error', error: 'no-op' }),
  onCommit: async () => undefined,
  onDone: () => {},
  secret: true,
}, theme)

test('settings: the masked secret line carries CURSOR_MARKER at the end position', () => {
  const field = makeField('abc')
  const line = field.render(40).find(l => l.includes('•'))
  assert.ok(line !== undefined, 'the dot-masked line renders')
  assert.ok(line.includes(CURSOR_MARKER), 'the mask line carries the cursor marker')
  // Cursor parks after the LAST dot: the marker splits nothing before the
  // three dots of 'abc'.
  const [before] = line.split(CURSOR_MARKER)
  assert.equal(stripAnsi(before).length, 3, 'marker sits at the end of the 3-dot row')
})

test('settings: the mask line never echoes the secret value', () => {
  const field = makeField('supersecret')
  const rendered = field.render(40).join('\n')
  assert.ok(!rendered.includes('supersecret'), 'the value stays out of the render output')
  const maskLine = rendered.split('\n').find(l => l.includes('•'))
  assert.ok(maskLine.includes(CURSOR_MARKER), 'the marker anchors the IME on the mask line')
})
