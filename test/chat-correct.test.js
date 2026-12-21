import assert from 'node:assert/strict'
import test from 'node:test'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details'
import Image from '@tiptap/extension-image'
import { formulas } from '../math.js'
import { isCorrection, prepareCorrection } from '../chat-correct.js'

const text = (value, marks = []) => ({ type: 'text', text: value, marks })
const paragraph = (...content) => ({ type: 'paragraph', content })
const block = latex => ({ type: 'blockMath', attrs: { latex } })
const output = (...edits) => JSON.stringify({ edits })
const signal = new AbortController().signal
function page(t, content, title = '') {
  const editor = new Editor({
    element: null,
    extensions: [StarterKit, ...formulas(), Image, Details.configure({ persist: true }), DetailsContent, DetailsSummary],
    content: { type: 'doc', content },
  })
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }))
  // Let StarterKit add its normal trailing paragraph before taking a snapshot.
  editor.view.dispatch(editor.state.tr)
  t.after(() => editor.destroy())
  const note = { title }
  const current = () => ({ editor, note, setTitle(value) { note.title = value } })
  return { editor, note, current }
}

test('/Correct runs only as a standalone command', () => {
  assert(isCorrection(' /Correct '))
  assert(isCorrection('/correct'))
  for (const prompt of ['Explain /Correct', 'Correct', '/Correction', '/Correct this']) {
    assert.equal(isCorrection(prompt), false)
  }
})

test('corrects title, styled text, folded proofs and editable math as one undo event', async t => {
  const { editor, note, current } = page(t, [
    paragraph(text('This are ', [{ type: 'bold' }]), text('a fraction.', [{ type: 'link', attrs: { href: 'https://private.example' } }]),
      { type: 'hardBreak' }, { type: 'inlineMath', attrs: { latex: '\\frac{a}{b' } }),
    { type: 'details', attrs: { open: false }, content: [
      { type: 'detailsSummary', content: [text('Proof')] },
      { type: 'detailsContent', content: [paragraph(text('They is equal.')), block('x=y\n=\\sqrt{a')] },
    ] },
    paragraph(text('secretInline', [{ type: 'code' }])),
    { type: 'codeBlock', content: [text('secretBlock')] },
    { type: 'image', attrs: { src: 'data:image/png;base64,secretImage' } },
  ], 'A examples')
  const before = editor.getJSON()
  const count = await prepareCorrection(current)(input => {
    assert.doesNotMatch(input, /secret|private.example/)
    const parts = JSON.parse(input).flat()
    const id = type => parts.find(item => item.type === type).id
    return output(
      { id: id('title'), before: 'A examples', after: 'Examples' },
      { id: id('text'), before: 'are', after: 'is' },
      { id: id('inlineMath'), before: '{b', after: '{b}' },
      { id: parts.find(item => item.text === 'They is equal.').id, before: 'is', after: 'are' },
      { id: id('blockMath'), before: '{a', after: '{a}' })
  }, signal)
  assert.equal(count, 5)
  assert.equal(note.title, 'Examples')
  const after = editor.getJSON()
  const expected = structuredClone(before)
  expected.content[0].content[0].text = 'This is '
  expected.content[0].content[3].attrs.latex = '\\frac{a}{b}'
  const proof = expected.content[1].content[1].content
  proof[0].content[0].text = 'They are equal.'
  proof[1].attrs.latex = 'x=y\n=\\sqrt{a}'
  assert.deepEqual(structuredClone(after), expected)
  assert(editor.commands.undo())
  assert.deepEqual(editor.getJSON(), before)
  assert.equal(note.title, 'A examples')
  assert(editor.commands.redo())
  assert.equal(note.title, 'Examples')
  assert.deepEqual(structuredClone(editor.getJSON()), expected)
})

test('explicit Selection limits both the request and changes to the chosen text', async t => {
  const { editor, current } = page(t, [paragraph(text('Before she go after'))], 'Private title')
  editor.commands.setTextSelection({ from: 8, to: 14 })
  await prepareCorrection(current, true)(input => {
    assert.deepEqual(JSON.parse(input).flat(), [{ id: 0, type: 'text', text: 'she go' }])
    return output({ id: 0, before: 'go', after: 'goes' })
  }, signal)
  assert.equal(editor.getText(), 'Before she goes after')
})

test('unmatched, overlapping, malformed or unsafe suggestions never partially edit a page', async t => {
  const { editor, current } = page(t, [paragraph(text('It are 2.')), block('x=2')])
  const before = editor.state.doc
  const good = { id: 0, before: 'are', after: 'is' }
  const correct = prepareCorrection(current)
  for (const bad of [
    'not JSON', output(good, good), output({ ...good, id: 99 }),
    output(good, { id: 1, before: 'x', after: 'y{' }),
    output(good, { id: 1, before: '2', after: '3' }),
    output(good, { id: 1, before: 'x', after: '\\href{https://example.org}{x}' }),
    output({ ...good, before: 'wrong' }), output({ ...good, after: 'is\nnew paragraph' }),
  ]) {
    await assert.rejects(correct(() => bad, signal), /Nothing changed/)
    assert.equal(editor.state.doc, before)
  }
  assert.equal(await correct(() => output(), signal), 0)
  assert.equal(editor.state.doc, before)
})

test('cancellation, note switches and edits made during a review cancel all writes', async t => {
  const { editor, current, note } = page(t, [paragraph(text('We is here.'))])
  const response = output({ id: 0, before: 'is', after: 'are' })
  const cancel = new AbortController()
  await assert.rejects(prepareCorrection(current)(() => {
    cancel.abort()
    return response
  }, cancel.signal), { name: 'AbortError' })
  let selected = current()
  await assert.rejects(prepareCorrection(() => selected)(() => {
    selected = { ...selected, note: { title: '' } }
    return response
  }, signal), /note changed/)
  await assert.rejects(prepareCorrection(current)(() => {
    note.title = 'New title'
    return response
  }, signal), /note changed/)
  await assert.rejects(prepareCorrection(current)(() => {
    editor.view.dispatch(editor.state.tr.insertText('Now ', 1))
    return response
  }, signal), /note changed/)
  assert.equal(editor.getText(), 'Now We is here.')
})

test('a failure on a later page section leaves all previous sections untouched', async t => {
  const { editor, current } = page(t, [paragraph(text('We is here.')), paragraph(text('a'.repeat(32000)))])
  const before = editor.state.doc
  let calls = 0
  await assert.rejects(prepareCorrection(current)(() => ++calls === 1
    ? output({ id: 0, before: 'is', after: 'are' }) : 'malformed', signal), /Nothing changed/)
  assert.equal(calls, 2)
  assert.equal(editor.state.doc, before)
})
