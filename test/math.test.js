import test from 'node:test'
import assert from 'node:assert/strict'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { Markdown } from '@tiptap/markdown'
import katex from 'katex'
import { deleteDisplay, deleteFormula, editFormula, formulas, mathInput, mathKey, pasteMath, rerenderMath } from '../math.js'
import { displayLatex } from '../latex.js'
import { renderArticle } from '../article.js'

const equation = String.raw`G(\mathbf{x}) = \frac{1}{2h^2} \left\| \mathbf{x} - \mathbf{y} \right\|_M^2 + E(\mathbf{x})
= `
const text = text => ({ type: 'text', text })
const br = { type: 'hardBreak' }
const paragraph = (...content) => ({ type: 'paragraph', content })
const block = latex => ({ type: 'blockMath', attrs: { latex } })

function notebook(...content) {
  const editor = new Editor({
    element: null,
    extensions: [StarterKit, Markdown, ...formulas()],
    content: { type: 'doc', content: content.length ? content : [paragraph()] },
  })
  // A headless Tiptap editor skips the view's plugin registration.
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }))
  return editor
}

function type(editor, value) {
  const { view } = editor
  const { from, to } = view.state.selection
  const insert = () => view.state.tr.insertText(value, from, to)
  if (!mathInput(view, from, to, value, insert)) view.dispatch(insert())
}

function openFormula(editor, pos) {
  const view = Object.assign(editor.view, { focus() {} })
  editFormula({ view, state: editor.state, isEditable: true }, editor.state.doc.nodeAt(pos), pos)
}

test('deleting an edited display only removes its block and undo restores a working formula', () => {
  const before = paragraph(text('Before'))
  const after = paragraph(text('After'))
  const editor = notebook(before, block(equation), after)
  openFormula(editor, editor.state.doc.firstChild.nodeSize)
  type(editor, '4')
  assert.ok(deleteDisplay(editor.view))
  assert.deepEqual(editor.getJSON().content, [before, after])
  assert.ok(editor.commands.undo())
  const restored = editor.state.doc
  assert.equal(restored.child(1).type.name, 'blockMath')
  assert.equal(restored.child(1).attrs.latex, equation + '4')
  assert.ok(editor.commands.redo())
  assert.deepEqual(editor.getJSON().content, [before, after])
  assert.ok(editor.commands.undo())
  assert.ok(editor.state.doc.eq(restored))
})

test('deleting the only formula leaves an editable paragraph', () => {
  const editor = notebook(block('x'))
  openFormula(editor, 0)
  assert.ok(deleteDisplay(editor.view))
  assert.ok(editor.isEmpty)
  type(editor, 'Continue')
  assert.deepEqual(editor.getJSON().content, [paragraph(text('Continue'))])
})

test('deleting an edited inline formula preserves text, adjacent math and marks through undo and redo', () => {
  const next = { type: 'inlineMath', attrs: { latex: 'y' } }
  const inline = { type: 'inlineMath', attrs: { latex: 'x' }, marks: [{ type: 'bold' }] }
  const editor = notebook(paragraph(text('A'), inline, next, text('B')))
  openFormula(editor, 2)
  type(editor, '^2')
  assert.ok(deleteFormula(editor.view))
  const doc = (...content) => editor.schema.nodeFromJSON({ type: 'doc', content: [paragraph(...content)] })
  const deleted = doc(text('A'), next, text('B'))
  assert.ok(editor.state.doc.eq(deleted))
  assert.equal(editor.state.selection.from, 2)
  assert.ok(editor.commands.undo())
  const restored = { ...inline, attrs: { latex: 'x^2' } }
  assert.ok(editor.state.doc.eq(doc(text('A'), restored, next, text('B'))))
  assert.ok(editor.commands.redo())
  assert.ok(editor.state.doc.eq(deleted))
})

test('deleting an inline formula alone leaves the caret ready for text', () => {
  const editor = notebook(paragraph({ type: 'inlineMath', attrs: { latex: 'y' } }))
  openFormula(editor, 1)
  assert.ok(deleteFormula(editor.view))
  type(editor, 'Continue')
  assert.deepEqual(editor.getJSON().content, [paragraph(text('Continue'))])
  assert.ok(editor.commands.undo())
  assert.ok(editor.isEmpty)
})

test('an inline formula containing an escaped dollar can be deleted and restored', () => {
  const editor = notebook(paragraph({ type: 'inlineMath', attrs: { latex: String.raw`\$5` } }))
  const original = editor.state.doc
  openFormula(editor, 1)
  assert.equal(deleteDisplay(editor.view), false)
  assert.ok(deleteFormula(editor.view))
  assert.ok(editor.isEmpty)
  assert.ok(editor.commands.undo())
  assert.ok(editor.state.doc.eq(original))
})

test('formula deletion ignores ordinary text, unfinished drafts and read-only views', () => {
  for (const value of ['plain text', '$$unfinished', '$$$$', 'before $$x$$']) {
    const editor = notebook(paragraph(text(value)))
    assert.equal(deleteFormula(editor.view), false)
    assert.equal(editor.state.doc.textContent, value)
  }
  const editor = notebook(paragraph({ type: 'inlineMath', attrs: { latex: 'y' } }))
  openFormula(editor, 1)
  assert.equal(deleteFormula({ state: editor.state, editable: false }), false)
  assert.equal(editor.state.doc.textContent, '$y$')
  type(editor, '$z')
  assert.equal(deleteFormula(editor.view), false)
  assert.equal(editor.state.doc.textContent, '$y$z$')
  const display = notebook(block('z'))
  openFormula(display, 0)
  assert.equal(deleteFormula({ state: display.state, editable: false }), false)
})

test('typing the closing dollars compiles a single paragraph and undo restores its lines', () => {
  const editor = notebook()
  const [first, second] = equation.split('\n')
  type(editor, '$$' + first)
  assert.ok(mathKey(editor, { key: 'Enter' }))
  type(editor, second)
  type(editor, '$')
  type(editor, '$')
  assert.equal(editor.state.doc.firstChild.attrs.latex, equation)
  assert.equal(editor.state.selection.$head.parent.type.name, 'paragraph')
  assert.ok(editor.commands.undo())
  assert.deepEqual(editor.getJSON().content, [paragraph(text('$$' + first), br, text(second + '$$'))])
  assert.ok(editor.commands.redo())
  assert.equal(editor.state.doc.firstChild.attrs.latex, equation)
})

test('four dollars put the caret in the middle and Escape renders a multiline draft', () => {
  const editor = notebook()
  for (const ch of '$$$$') type(editor, ch)
  assert.equal(editor.state.selection.$head.parentOffset, 2)
  type(editor, 'f=x')
  assert.ok(mathKey(editor, { key: 'Enter', shiftKey: true }))
  assert.ok(pasteMath(editor, '= y\r\n  = z'))
  assert.equal(editor.state.doc.childCount, 1)
  assert.ok(mathKey(editor, { key: 'Escape' }))
  assert.equal(editor.state.doc.firstChild.attrs.latex, 'f=x\n= y\n  = z')
  assert.equal(editor.state.selection.from, 2)
})

test('display input supports long formulas and pasting the closing delimiter', () => {
  const editor = notebook()
  const first = 'x=' + 'a+'.repeat(300) + 'b'
  type(editor, '$$')
  type(editor, first)
  assert.ok(pasteMath(editor, '\n= 4$$'))
  assert.equal(editor.state.doc.firstChild.attrs.latex, first + '\n= 4')
})

test('pasting a complete equation into an empty display keeps just one pair of delimiters', () => {
  const editor = notebook()
  assert.ok(pasteMath(editor, '$$$$'))
  assert.ok(pasteMath(editor, '$$' + equation + '$$'))
  assert.equal(editor.state.doc.firstChild.childCount, 3)
  rerenderMath(editor, false)
  assert.equal(editor.state.doc.firstChild.attrs.latex, equation)
})

test('an unfinished display can be compiled explicitly or dismissed while empty', () => {
  const editor = notebook()
  type(editor, '$$$$')
  assert.ok(mathKey(editor, { key: 'Escape' }))
  assert.equal(editor.state.doc.firstChild.content.size, 0)
  type(editor, '$$x=y')
  assert.ok(mathKey(editor, { key: 'Enter' }))
  type(editor, '=z')
  rerenderMath(editor, false)
  assert.equal(editor.state.doc.firstChild.attrs.latex, 'x=y\n=z')
})

test('compiling the current block leaves adjacent paragraphs alone', () => {
  const editor = notebook(
    paragraph(text('$$a=1'), br, text('=2$$')),
    paragraph(text('$$c=3'), br, text('=4$$')),
  )
  rerenderMath(editor, false)
  assert.equal(editor.state.doc.firstChild.attrs.latex, 'a=1\n=2')
  assert.equal(editor.state.doc.lastChild.type.name, 'paragraph')
  assert.equal(editor.state.doc.lastChild.childCount, 3)
})

test('whole-note compilation respects code and never pairs delimiters across blocks', () => {
  const editor = notebook(
    paragraph(text('ordinary text')),
    paragraph(text('$$x=1')),
    paragraph(text('=2$$')),
    paragraph(text('$$a=1'), br, text('=2$$')),
    paragraph(text('$$c=3'), br, text('=4$$')),
    paragraph({ ...text('$$x$$'), marks: [{ type: 'code' }] }),
    { type: 'codeBlock', content: [text('$$f=3\n=4$$')] },
    paragraph(text('hello $x$')),
  )
  rerenderMath(editor, true)
  const nodes = editor.getJSON().content
  assert.deepEqual(nodes.map(node => node.type), [
    'paragraph', 'paragraph', 'paragraph', 'blockMath', 'blockMath', 'paragraph', 'codeBlock', 'paragraph',
  ])
  assert.equal(nodes[3].attrs.latex, 'a=1\n=2')
  assert.equal(nodes[4].attrs.latex, 'c=3\n=4')
  assert.equal(nodes[7].content[1].type, 'inlineMath')
})

test('Markdown import, paste and export preserve the source, including whitespace', () => {
  const editor = notebook()
  assert.ok(pasteMath(editor, '$$' + equation + '$$'))
  assert.equal(editor.state.doc.firstChild.attrs.latex, equation)
  const markdown = editor.getMarkdown()
  assert.doesNotMatch(markdown, /aligned|&=/)
  assert.equal(editor.markdown.parse(markdown).content[0].attrs.latex, equation)
  const parsed = editor.markdown.parse('Before $x$\n$$\n a=b\n  =c \n$$\nAfter')
  assert.equal(parsed.content[0].content[1].type, 'inlineMath')
  assert.deepEqual(parsed.content[1], block(' a=b\n  =c '))
  assert.equal(parsed.content[2].content[0].text, 'After')
})

test('plain display rows align only at the first top-level equals sign', () => {
  const result = displayLatex('x_{i=1}=a=b\n=2')
  assert.match(result, /x_\{i=1\}&=a=b/)
  assert.match(result, /\n&=2/)
  for (const latex of [equation, 'a+b\nc+d', 'x_{i=1}=a=b\n=2', 'x=y\\\\\n=3', 'a\n[1]+b']) {
    const math = katex.renderToString(displayLatex(latex), { displayMode: true, throwOnError: true })
    assert.equal(math.match(/<mtr>/g).length, 2)
  }
})

test('single lines, explicit environments and breaks inside TeX arguments keep their layout', () => {
  for (const latex of [
    'x=y', '\\frac{a+\nb}{c}', '\\frac\n{a}{b}', '\\frac{a}\n{b}', '\\left(x+\ny\\right)',
    '\\begin{aligned}\nx&=1\\\\\n&=y\n\\end{aligned}',
    '\\begin{cases}\nx & a\\\\\ny & b\n\\end{cases}',
    '\\begin{matrix}\n1 & 2\\\\\n3 & 4\n\\end{matrix}',
  ]) assert.equal(displayLatex(latex), latex)
})

test('article output renders the same two rows without rewriting the saved equation', () => {
  const doc = { type: 'doc', content: [block(equation)] }
  const html = renderArticle({ title: 'Derivation', doc })
  assert.doesNotMatch(html, /katex-error/)
  assert.equal(html.match(/<mtr>/g).length, 2)
  assert.equal(doc.content[0].attrs.latex, equation)
})
