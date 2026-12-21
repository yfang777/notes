import { InputRule } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { InlineMath, BlockMath } from '@tiptap/extension-mathematics'
import { createElement, Trash2 } from 'lucide'
import katex from 'katex'
import { macros } from './macros.js'
import { displayLatex } from './latex.js'

const source = new PluginKey('formulaSource')
const katexOptions = { macros, throwOnError: false, errorColor: '#555555' }

function render(latex, element, displayMode) {
  katex.render(displayMode ? displayLatex(latex) : latex, element,
    { ...katexOptions, displayMode, macros: { ...macros } })
}

// Double dollars only make a display equation if the paragraph has no other content.
function standalone($from, to) {
  return $from.parent.type.name === 'paragraph' &&
    $from.parentOffset === 0 && to === $from.end()
}

// A hard break and a newline both occupy one position. Never read through a
// different inline object or into an adjacent paragraph to find the closing $$.
function sourceText(node, from, to) {
  return node.textBetween(from, to, '\n', leaf => leaf.type.name === 'hardBreak' ? '\n' : '\uFFFC')
}

function sourceLines(schema, text) {
  const content = []
  for (const [i, line] of text.split(/\r\n?|\n/).entries()) {
    if (i) content.push(schema.nodes.hardBreak.create())
    if (line) content.push(schema.text(line))
  }
  return content
}

function displayDraft(node) {
  if (node.type.name !== 'paragraph' || !node.firstChild?.text?.startsWith('$$')) return
  if (node.children.some(child => child.marks.some(mark => mark.type.spec.code))) return
  const raw = sourceText(node, 0, node.content.size)
  const match = raw.match(/^\$\$((?:\\\$|[^$\uFFFC])*)(\${0,2})$/)
  if (match) return { latex: match[1], closed: match[2] === '$$' }
}

function currentDisplay(state) {
  const { $from, $to } = state.selection
  const range = source.getState(state)
  if (!$from.sameParent($to) || (range && !range.block)) return
  return displayDraft($from.parent)
}

export function previewDraft(editor, draft) {
  draft.hidden = true
  const { $from, empty } = editor.state.selection
  if (!editor.isFocused || !editor.isEditable || !empty || !$from.parent.isTextblock || $from.parent.type.spec.code) return
  const display = currentDisplay(editor.state)
  let latex = display?.latex
  if (!display && !source.getState(editor.state)) {
    const before = sourceText($from.parent, 0, $from.parentOffset)
    latex = before.match(/(?<![\\$])\${1,2}([^$\n\uFFFC]+)$/)?.[1]
  }
  if (!latex?.trim()) return
  render(latex, draft, !!display)
  const point = editor.view.coordsAtPos($from.pos)
  const block = display && editor.view.nodeDOM($from.before()).getBoundingClientRect()
  draft.hidden = false
  const left = block ? block.left + (block.width - draft.offsetWidth) / 2 : point.left
  draft.style.left = Math.max(12, Math.min(left, innerWidth - draft.offsetWidth - 12)) + 'px'
  const fitsBelow = rect => rect.bottom + draft.offsetHeight + 12 < innerHeight
  const anchor = block && (fitsBelow(block) || block.top > draft.offsetHeight + 12) ? block : point
  const top = fitsBelow(anchor) ? anchor.bottom + 8 : anchor.top - draft.offsetHeight - 8
  draft.style.top = Math.max(8, top) + 'px'
}

// A display formula is an atomic block. Don't leave it selected for replacement.
export function afterMath({ tr, commands }) {
  if (tr.selection.node?.type.name !== 'blockMath') return true
  const { to, $to } = tr.selection
  if (!$to.nodeAfter?.isTextblock) commands.insertContentAt(to, { type: 'paragraph' })
  return commands.setTextSelection(to + 1)
}

// Replace one source paragraph. When the user clicked elsewhere, leave the
// selection mapped to that destination instead of moving it back to the math.
function finishDisplay(tr, pos, latex, direction = 0) {
  const { nodes } = tr.doc.type.schema
  const end = pos + tr.doc.nodeAt(pos).nodeSize
  tr.setMeta(source, null)
  if (!latex.trim()) return tr.delete(pos + 1, end - 1)
  tr.replaceWith(pos, end, nodes.blockMath.create({ latex }))
  if (direction) {
    // The schema can add a required paragraph before a list item's first block.
    const after = tr.mapping.maps.at(-1).map(end)
    const cursor = direction > 0 ? after : after - 1
    const adjacent = tr.doc.resolve(cursor)
    if (direction > 0 ? !adjacent.nodeAfter?.isTextblock : !adjacent.nodeBefore?.isTextblock) {
      tr.insert(cursor, nodes.paragraph.create())
      tr.setSelection(TextSelection.create(tr.doc, cursor + 1))
    } else tr.setSelection(Selection.near(adjacent, direction))
  }
  return tr
}

// Tiptap input rules only see a suffix of the current text. Check the actual
// paragraph so that even long formulas and hard breaks work on the last dollar.
export function mathInput(view, from, to, text, insertDefault) {
  if (!view.editable || view.composing) return false
  const { state } = view
  const $from = state.doc.resolve(from)
  if ($from.parent.type.name !== 'paragraph' || to > $from.end()) return false
  const startsBlock = from === $from.start() && text.startsWith('$$')
  if (!startsBlock && !currentDisplay(state)) return false
  return insertDisplay(view, insertDefault(), text)
}

function insertDisplay(view, tr, text) {
  const { $head } = tr.selection
  const display = displayDraft($head.parent)
  if (!display) return false
  const closing = text.endsWith('$') && display.closed && $head.pos === $head.end()
  if (closing && !display.latex.trim()) {
    const start = $head.start()
    tr.setSelection(TextSelection.create(tr.doc, start + 2))
    tr.setMeta(source, { from: start, to: $head.end(), block: true })
  }
  view.dispatch(tr)
  if (closing && display.latex.trim() && view.state.doc.eq(tr.doc)) {
    const commit = finishDisplay(view.state.tr, $head.before(), display.latex, 1)
    view.dispatch(closeHistory(commit).scrollIntoView())
  }
  return true
}

function inlineLatex(doc, { from, to }) {
  const raw = sourceText(doc, from, to)
  if (raw.length !== to - from) return
  return raw.match(/^\$((?:\\\$|[^$\n\uFFFC])*)\$$/)?.[1].trim()
}

function finishInline(tr, { from, to }, latex) {
  tr.setMeta(source, null)
  if (latex === undefined) return tr
  if (!latex) return tr.delete(from, to)
  const marks = tr.doc.resolve(from).nodeAfter.marks
  return tr.replaceWith(from, to, tr.doc.type.schema.nodes.inlineMath.create({ latex }, null, marks))
}

export function deleteFormula(view) {
  const { state } = view
  const range = source.getState(state)
  if (!range || range.block) return deleteDisplay(view)
  if (!view.editable) return false
  const latex = inlineLatex(state.doc, range)
  if (!latex) return false
  return removeMath(view, finishInline(state.tr, range, latex), range.from + 1)
}

export function deleteDisplay(view) {
  const { state } = view
  const display = currentDisplay(state)
  if (!view.editable || !display?.closed || !display.latex.trim()) return false
  const { $from } = state.selection
  const commit = finishDisplay(state.tr, $from.before(), display.latex)
  return removeMath(view, commit, commit.mapping.map($from.after()))
}

// Commit edits first so one undo restores the rendered equation, even after a redo.
function removeMath(view, commit, end) {
  view.dispatch(commit)
  view.dispatch(closeHistory(view.state.tr.delete(end - 1, end)).scrollIntoView())
  // Keep the next keystroke out of the deletion's undo step.
  view.dispatch(closeHistory(view.state.tr))
  return true
}

function deleteButton(view) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'math-delete'
  button.title = 'Delete formula'
  button.setAttribute('aria-label', button.title)
  button.append(createElement(Trash2))
  // Keep the source open until the click. Blurring the editor normally renders it.
  button.addEventListener('pointerdown', event => event.preventDefault())
  button.onclick = () => {
    if (deleteFormula(view)) view.focus()
  }
  button.onblur = event => {
    if (event.relatedTarget !== view.dom && !view.isDestroyed && source.getState(view.state)) {
      view.dispatch(view.state.tr.setMeta('blur', { event }))
    }
  }
  return button
}

// The source is ordinary editor text. Track its range as the user edits it.
function sourcePlugin() {
  return new Plugin({
    key: source,
    state: {
      init: () => null,
      apply(tr, range) {
        if (tr.getMeta(source) !== undefined) return tr.getMeta(source)
        if (!range || !tr.docChanged) return range
        const from = tr.mapping.map(range.from, 1)
        const to = tr.mapping.map(range.to, -1)
        return from < to ? { ...range, from, to } : null
      },
    },
    props: {
      decorations(state) {
        const { $from } = state.selection
        const range = source.getState(state) ?? (currentDisplay(state) && {
          from: $from.start(), to: $from.end(), block: true,
        })
        if (!range) return null
        const { from, to } = range
        const decorations = [Decoration.inline(from, to, { class: 'math-source', spellcheck: 'false' })]
        let buttonPos
        if (range.block && standalone(state.doc.resolve(from), to)) {
          decorations.push(Decoration.node(from - 1, to + 1, { class: 'math-source-block', spellcheck: 'false' }))
          const display = currentDisplay(state)
          if (display?.closed && display.latex.trim()) buttonPos = from
        } else if (!range.block && inlineLatex(state.doc, range)) {
          buttonPos = to
        }
        if (buttonPos !== undefined) {
          decorations.push(Decoration.widget(buttonPos, deleteButton, {
            key: 'math-delete', marks: [], side: -1, stopEvent: () => true,
          }))
        }
        return DecorationSet.create(state.doc, decorations)
      },
    },
    appendTransaction(transactions, oldState, state) {
      const range = source.getState(state)
      if (!range) return
      const { from, to } = range
      const { head } = state.selection
      const blurred = transactions.some(tr => {
        const blur = tr.getMeta('blur')
        return blur && !blur.event?.relatedTarget?.classList?.contains('math-delete')
      })
      if (head > from && head < to && !blurred) return
      const tr = state.tr.setMeta(source, null)
      const start = state.doc.resolve(from)
      if (range.block && standalone(start, to)) {
        const display = displayDraft(start.parent)
        if (!display?.closed) return tr
        const direction = head === from ? -1 : head > from && head <= to ? 1 : 0
        return finishDisplay(tr, from - 1, display.latex, direction)
      }
      return finishInline(tr, range, inlineLatex(state.doc, range))
    },
  })
}

export function editFormula(editor, node, pos, atStart = false) {
  if (!editor.isEditable) return
  const { tr, schema, selection, doc } = editor.state
  if (!node && !selection.$from.sameParent(selection.$to)) return
  const latex = node?.attrs.latex?.replace(/\r\n?/g, '\n') ?? sourceText(doc, selection.from, selection.to)
  const block = node ? node.type.name === 'blockMath' : latex.includes('\n') && standalone(selection.$from, selection.to)
  if (!node && (latex.includes('\uFFFC') || (!block && latex.includes('\n')))) return
  const mark = block ? '$$' : '$'
  const text = mark + latex + mark
  const from = node ? pos + Number(block) : selection.from
  const to = from + text.length
  const cursor = atStart ? from + mark.length : to - mark.length
  const replacement = block ? sourceLines(schema, text) : schema.text(text, node?.marks)
  if (node && block) tr.replaceWith(pos, pos + node.nodeSize, schema.nodes.paragraph.create(null, replacement))
  else tr.replaceWith(pos ?? selection.from, node ? pos + node.nodeSize : selection.to, replacement)
  tr.setSelection(TextSelection.create(tr.doc, cursor))
  editor.view.dispatch(closeHistory(tr).setMeta(source, { from, to, block }).scrollIntoView())
  editor.view.focus()
}

export function mathKey(editor, event) {
  if (event.altKey || event.metaKey || event.ctrlKey || event.isComposing) return false
  const { selection, doc } = editor.state
  if ((event.key === 'Enter' || event.key === 'Escape') && currentDisplay(editor.state)) {
    if (event.key === 'Enter') return editor.commands.setHardBreak()
    rerenderMath(editor, false)
    return true
  }
  if (event.shiftKey) return false
  const range = source.getState(editor.state)
  const left = event.key === 'ArrowLeft'
  const right = event.key === 'ArrowRight'
  if (range) {
    if (event.key !== 'Enter' && event.key !== 'Escape') return false
    editor.commands.setTextSelection(range.to)
    return true
  }
  if (!selection.empty || (!left && !right)) return false
  const { $head } = selection
  const adjacent = left ? $head.nodeBefore : $head.nodeAfter
  let pos = $head.pos - Number(left)
  if (!adjacent && $head.depth) pos = left ? $head.before() - 1 : $head.after()
  const node = pos >= 0 && pos < doc.content.size ? doc.nodeAt(pos) : null
  if (node?.type.name !== 'inlineMath' && node?.type.name !== 'blockMath') return false
  editFormula(editor, node, pos, right)
  return true
}

const delimited = /(?<![\\$])(\${1,2})([^$\n]+)\1(?!\$)/
const atCursor = new RegExp(delimited.source + '$')
const atStart = new RegExp('^' + delimited.source)
const displayBlock = /^\$\$((?:\\\$|[^$])+)\$\$[ \t]*(?=\n|$)/

// BlockMath's default view feeds attrs.latex straight to KaTeX. Keep the
// original node for editing and copying, and lay out rows only for display.
const DisplayMath = BlockMath.extend({
  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div')
      const inner = document.createElement('div')
      dom.className = 'tiptap-mathematics-render'
      dom.dataset.type = 'block-math'
      dom.dataset.latex = node.attrs.latex
      inner.className = 'block-math-inner'
      dom.append(inner)
      render(node.attrs.latex, inner, true)
      dom.onclick = event => {
        const pos = getPos()
        if (!editor.isEditable || pos == null) return
        event.preventDefault()
        event.stopPropagation()
        this.options.onClick(node, pos)
      }
      return { dom }
    }
  },
})

function formula(extension, displayMode, onClick) {
  return extension.extend({
    markdownTokenizer: {
      name: extension.name,
      level: displayMode ? 'block' : 'inline',
      start: src => displayMode ? src.search(/(?<=\n)\$\$/) : src.indexOf('$'),
      tokenize(src) {
        const match = src.match(displayMode ? displayBlock : atStart)
        if (!match) return
        // Markdown export adds one newline on each side of the source.
        const latex = displayMode ? match[1].replace(/^\n([\s\S]*)\n$/, '$1') : match[2].trim()
        if (latex.trim()) return { type: extension.name, raw: match[0], latex }
      },
    },
    addProseMirrorPlugins() { return displayMode ? [] : [sourcePlugin()] },
    addInputRules() {
      if (displayMode) return []
      return [new InputRule({
        find: atCursor,
        handler: ({ state, range, match, chain }) => {
          const latex = match[2].trim()
          if (!latex) return null
          const block = match[1] === '$$' && standalone(state.doc.resolve(range.from), range.to)
          chain().insertContentAt(range, { type: block ? 'blockMath' : 'inlineMath', attrs: { latex } })
            .command(afterMath).run()
        },
      })]
    },
    addOptions() {
      return {
        katexOptions: { ...katexOptions, displayMode },
        onClick,
      }
    },
  })
}

export const formulas = onClick => [
  formula(InlineMath, false, onClick),
  formula(DisplayMath, true, onClick),
]

export function pasteMath(editor, text) {
  const { selection, schema } = editor.state
  const { $from, to } = selection
  if (!text || $from.parent.type.spec.code || $from.marks().some(mark => mark.type.spec.code)) return false
  text = text.replace(/\r\n?/g, '\n')
  const draft = currentDisplay(editor.state)
  if (draft || (standalone($from, to) && /^\$\$(?:[^$]*|\$\$)$/.test(text))) {
    // Pasting a complete equation into the middle of $$$$ needs only one pair of fences.
    if (draft?.closed && !draft.latex && selection.empty && $from.parentOffset === 2) {
      const match = text.match(displayBlock)
      if (match && match[0].length === text.length) text = match[1]
    }
    const tr = editor.state.tr.replaceWith(selection.from, to, sourceLines(schema, text))
    tr.setSelection(TextSelection.create(tr.doc, selection.from + text.length))
    if (!insertDisplay(editor.view, tr, text)) editor.view.dispatch(tr.scrollIntoView())
    return true
  }
  if (!/\$[^$]+\$/.test(text)) return false
  const { content } = editor.markdown.parse(text)
  if (!content?.length) return false
  const [first] = content
  // A formula pasted between words has no knowledge of its surrounding text.
  if (content.length === 1 && !standalone($from, to)) {
    if (first.type === 'blockMath' && !first.attrs.latex.includes('\n')) first.type = 'inlineMath'
    if (first.type === 'paragraph') return editor.commands.insertContent(first.content)
  }
  return editor.chain().insertContent(content).command(afterMath).run()
}

export function rerenderMath(editor, wholeNote) {
  const { doc, selection, schema } = editor.state
  const { $head, node } = selection
  const from = wholeNote ? 0 : node ? selection.from : $head.start()
  const to = wholeNote ? doc.content.size : node ? selection.to : $head.end()
  const edits = []
  doc.nodesBetween(from, to, (child, pos, parent) => {
    if (child.type.spec.code) return false
    if (child.type.name === 'paragraph') {
      const active = $head.parent === child
      const display = active ? currentDisplay(editor.state) : displayDraft(child)
      if (display && (display.closed || active)) {
        edits.push(tr => finishDisplay(tr, pos, display.latex, active ? 1 : 0))
        return false
      }
    }
    if (child.type.name === 'inlineMath' || child.type.name === 'blockMath') {
      const element = editor.view.nodeDOM(pos)
      const block = child.type.name === 'blockMath'
      render(child.attrs.latex, block ? element.querySelector('.block-math-inner') : element, block)
    }
    if (!child.isText || child.marks.some(mark => mark.type.spec.code)) return
    for (const match of child.text.matchAll(new RegExp(delimited, 'g'))) {
      const latex = match[2].trim()
      if (!latex) continue
      const start = pos + match.index
      const end = start + match[0].length
      if (parent.type.contentMatch.matchType(schema.nodes.inlineMath)) {
        edits.push(tr => tr.replaceWith(start, end, schema.nodes.inlineMath.create({ latex }, null, child.marks)))
      }
    }
  })
  if (!edits.length) return
  editor.chain().command(({ tr }) => {
    // Work backwards so each range still refers to its original document position.
    closeHistory(tr)
    for (const edit of edits.reverse()) edit(tr)
    return true
  }).command(afterMath).run()
}
