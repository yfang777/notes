import { Image } from '@tiptap/extension-image'
import { closeHistory } from '@tiptap/pm/history'
import { DOMSerializer } from '@tiptap/pm/model'
import { Selection } from '@tiptap/pm/state'
import { createElement, Trash2 } from 'lucide'

export function deleteImage(view, pos) {
  if (!view.editable || pos == null) return false
  const { state } = view
  const image = state.doc.nodeAt(pos)
  if (image?.type.name !== 'image') return false

  const tr = state.tr.delete(pos, pos + image.nodeSize)
  // A hover click can leave the old selection far away from the figure.
  const gap = tr.doc.resolve(tr.mapping.map(pos, -1))
  const cursor = Selection.findFrom(gap, 1, true) || Selection.findFrom(gap, -1, true)
  if (cursor) tr.setSelection(cursor)
  view.dispatch(closeHistory(tr).scrollIntoView())
  view.dispatch(closeHistory(view.state.tr))
  return true
}

// Only the editor gets the overlay. The schema still serializes a plain image.
export const NoteImage = Image.extend({
  addNodeView() {
    return ({ editor, node, getPos }) => {
      const dom = document.createElement('div')
      dom.className = 'note-image'
      const image = DOMSerializer.fromSchema(editor.schema).serializeNode(node)
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'image-delete'
      button.title = 'Delete image'
      button.setAttribute('aria-label', button.title)
      button.append(createElement(Trash2))
      button.addEventListener('pointerdown', event => event.preventDefault())
      button.onclick = () => {
        if (!editor.isDestroyed && deleteImage(editor.view, getPos())) editor.view.focus()
      }
      dom.append(image, button)
      return { dom, stopEvent: event => button.contains(event.target) }
    }
  },
}).configure({ allowBase64: true })
