import test from 'node:test'
import assert from 'node:assert/strict'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { Markdown } from '@tiptap/markdown'
import { NoteImage, deleteImage } from '../image.js'
import { renderArticle } from '../article.js'

const picture = { type: 'image', attrs: { src: 'data:image/png;base64,AA==', alt: 'Friction cones', title: 'Experiment', width: 704, height: 515 } }
const other = { type: 'image', attrs: { src: 'https://example.org/chart.png', alt: 'Chart' } }
const paragraph = text => ({ type: 'paragraph', content: [{ type: 'text', text }] })

function notebook(...content) {
  const editor = new Editor({
    element: null, extensions: [StarterKit, Markdown, NoteImage], content: { type: 'doc', content },
  })
  editor.view.updateState(editor.state.reconfigure({ plugins: editor.extensionManager.plugins }))
  return editor
}

test('deleting an unselected image preserves adjacent content and undo restores the full image', () => {
  const editor = notebook(paragraph('Before'), other, picture, paragraph('After'))
  const original = editor.state.doc
  const pos = original.firstChild.nodeSize + original.child(1).nodeSize
  assert.ok(deleteImage(editor.view, pos))
  const deleted = editor.state.doc
  assert.equal(deleted.childCount, 3)
  assert.ok(deleted.child(1).eq(original.child(1)))
  assert.equal(deleted.textContent, 'BeforeAfter')
  assert.equal(editor.state.selection.from, pos + 1)
  assert.ok(editor.commands.undo())
  assert.ok(editor.state.doc.eq(original))
  assert.ok(editor.commands.redo())
  assert.ok(editor.state.doc.eq(deleted))
})

test('deleting the only image leaves an editable paragraph and a separate undo step', () => {
  const editor = notebook(picture)
  editor.commands.setNodeSelection(0)
  assert.ok(deleteImage(editor.view, 0))
  assert.ok(editor.isEmpty)
  editor.view.dispatch(editor.state.tr.insertText('Continue'))
  assert.ok(editor.commands.undo())
  assert.ok(editor.isEmpty)
  assert.ok(editor.commands.undo())
  assert.equal(editor.state.doc.firstChild.attrs.src, picture.attrs.src)
})

test('read-only, detached and text targets cannot delete an image', () => {
  const editor = notebook(picture, paragraph('Caption'))
  const original = editor.state.doc
  assert.equal(deleteImage({ editable: false, state: editor.state }, 0), false)
  assert.equal(deleteImage(editor.view, undefined), false)
  assert.equal(deleteImage(editor.view, 1), false)
  assert.ok(editor.state.doc.eq(original))
})

test('editor controls stay out of Markdown and published images', () => {
  const editor = notebook(other)
  assert.equal(editor.getMarkdown().trim(), '![Chart](https://example.org/chart.png)')
  const html = renderArticle({ title: 'Diagram', doc: editor.getJSON() })
  assert.match(html, /<img src="https:\/\/example.org\/chart.png" alt="Chart"/)
  assert.doesNotMatch(html, /button|image-delete|Delete image/)
})
