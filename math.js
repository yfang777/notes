import { InputRule } from '@tiptap/core'
import { Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { InlineMath, BlockMath } from '@tiptap/extension-mathematics'
import 'katex/dist/katex.min.css'
import katex from 'katex'

const macros = { '\\supp': '\\mathrm{Supp}' }
for (const name of 'rdeg ndeg AND OR PARITY nrk rrk srr rk PostR PostQ TIME NTIME SPACE NSPACE'.split(' ')) {
  macros['\\' + name] = '\\mathrm{' + name + '}'
}
for (const letter of 'APRCNFQ') {
  macros['\\' + letter + letter] = '\\mathbb{' + letter + '}'
}

const source = new PluginKey('formulaSource')
const draft = document.querySelector('#draft')
const katexOptions = { macros, throwOnError: false, errorColor: '#555555' }

// Double dollars only make a display equation if the paragraph has no other content.
function standalone($from, to) {
  return $from.parent.type.name === 'paragraph' &&
    $from.parentOffset === 0 && to === $from.end()
}

export function previewDraft(editor) {
  draft.hidden = true
  const { $from, empty } = editor.state.selection
  if (source.getState(editor.state) || !editor.isFocused || !editor.isEditable || !empty || !$from.parent.isTextblock) return
  const before = $from.parent.textBetween(0, $from.parentOffset, '', '\n')
  const match = before.match(/(?<![\\$])(\${1,2})([^$\n]+)$/)
  if (!match || !match[2].trim()) return
  katex.render(match[2], draft, {
    ...katexOptions, macros: { ...macros },
    displayMode: match[1] === '$$' && match.index === 0 && $from.pos === $from.end(),
  })
  const point = editor.view.coordsAtPos($from.pos)
  draft.hidden = false
  draft.style.left = Math.min(point.left, innerWidth - draft.offsetWidth - 12) + 'px'
  draft.style.top = (point.bottom + draft.offsetHeight + 12 < innerHeight
    ? point.bottom + 8 : point.top - draft.offsetHeight - 8) + 'px'
}

document.addEventListener('scroll', () => { draft.hidden = true }, true)

// A display formula is an atomic block. Don't leave it selected for replacement.
export function afterMath({ tr, commands }) {
  if (tr.selection.node?.type.name !== 'blockMath') return true
  const { to, $to } = tr.selection
  if (!$to.nodeAfter?.isTextblock) commands.insertContentAt(to, { type: 'paragraph' })
  return commands.setTextSelection(to + 1)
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
        return from < to ? { from, to } : null
      },
    },
    props: {
      decorations(state) {
        const range = source.getState(state)
        if (!range) return null
        const { from, to } = range
        const decorations = [Decoration.inline(from, to, { class: 'math-source' })]
        if (standalone(state.doc.resolve(from), to) && state.doc.textBetween(from, to).startsWith('$$')) {
          decorations.push(Decoration.node(from - 1, to + 1, { class: 'math-source-block' }))
        }
        return DecorationSet.create(state.doc, decorations)
      },
    },
    appendTransaction(transactions, oldState, state) {
      const range = source.getState(state)
      if (!range) return
      const { from, to } = range
      const { head } = state.selection
      if (head > from && head < to && !transactions.some(tr => tr.getMeta('blur'))) return
      const tr = state.tr.setMeta(source, null)
      const raw = state.doc.textBetween(from, to, '\n', '\uFFFC')
      const match = raw.match(/^(\${1,2})([^$\uFFFC]*)\1$/)
      if (!match || raw.length !== to - from) return tr
      const latex = match[2].trim()
      if (!latex) return tr.delete(from, to)
      const start = state.doc.resolve(from)
      if (match[1] === '$$' && standalone(start, to)) {
        tr.replaceWith(from - 1, to + 1, state.schema.nodes.blockMath.create({ latex }))
        if (head === to || head === from) {
          const next = head === to
          const pos = next ? from : from - 1
          if (next && !tr.doc.resolve(pos).nodeAfter?.isTextblock) tr.insert(pos, state.schema.nodes.paragraph.create())
          tr.setSelection(Selection.near(tr.doc.resolve(pos), next ? 1 : -1))
        }
      } else {
        tr.replaceWith(from, to, state.schema.nodes.inlineMath.create({ latex }, null, start.nodeAfter.marks))
      }
      return tr
    },
  })
}

export function editFormula(editor, node, pos, atStart = false) {
  if (!editor.isEditable) return
  const { tr, schema, selection, doc } = editor.state
  if (!node && !selection.$from.sameParent(selection.$to)) return
  const block = node?.type.name === 'blockMath'
  const mark = block ? '$$' : '$'
  const latex = node?.attrs.latex ?? doc.textBetween(selection.from, selection.to)
  const text = schema.text(mark + latex + mark, node?.marks)
  const from = node ? pos + Number(block) : selection.from
  const to = from + text.nodeSize
  const cursor = atStart ? from + mark.length : to - mark.length
  const replacement = block ? schema.nodes.paragraph.create(null, text) : text
  tr.replaceWith(pos ?? selection.from, node ? pos + node.nodeSize : selection.to, replacement)
  tr.setSelection(TextSelection.create(tr.doc, cursor))
  editor.view.dispatch(tr.setMeta(source, { from, to }).scrollIntoView())
  editor.view.focus()
}

export function mathKey(editor, event) {
  if (event.altKey || event.shiftKey || event.metaKey || event.ctrlKey || event.isComposing) return false
  const { selection, doc } = editor.state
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
const displayLine = /^\$\$([^$]+)\$\$[ \t]*(?=\n|$)/

function formula(extension, displayMode, onClick) {
  return extension.extend({
    markdownTokenizer: {
      name: extension.name,
      level: displayMode ? 'block' : 'inline',
      start: src => displayMode ? src.search(/(?<=\n)\$\$/) : src.indexOf('$'),
      tokenize(src) {
        const match = src.match(displayMode ? displayLine : atStart)
        const latex = match?.[displayMode ? 1 : 2].trim()
        if (latex) return { type: extension.name, raw: match[0], latex }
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
  formula(BlockMath, true, onClick),
]

export function pasteMath(editor, text) {
  const { $from, to } = editor.state.selection
  if ($from.parent.type.spec.code || !/\$[^$]+\$/.test(text)) return false
  const { content } = editor.markdown.parse(text)
  if (!content?.length) return false
  const [first] = content
  // A formula pasted between words has no knowledge of its surrounding text.
  if (content.length === 1 && !standalone($from, to)) {
    if (first.type === 'blockMath') first.type = 'inlineMath'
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
    if (child.type.name === 'inlineMath' || child.type.name === 'blockMath') {
      const element = editor.view.nodeDOM(pos)
      const block = child.type.name === 'blockMath'
      katex.render(child.attrs.latex, block ? element.querySelector('.block-math-inner') : element,
        { ...katexOptions, displayMode: block, macros: { ...macros } })
    }
    if (!child.isText || child.marks.some(mark => mark.type.spec.code)) return
    for (const match of child.text.matchAll(new RegExp(delimited, 'g'))) {
      const latex = match[2].trim()
      if (!latex) continue
      const start = pos + match.index
      const end = start + match[0].length
      if (match[1] === '$$' && standalone(doc.resolve(start), end)) {
        edits.push([start - 1, end + 1, schema.nodes.blockMath.create({ latex })])
      } else if (parent.type.contentMatch.matchType(schema.nodes.inlineMath)) {
        edits.push([start, end, schema.nodes.inlineMath.create({ latex }, null, child.marks)])
      }
    }
  })
  if (!edits.length) return
  editor.chain().command(({ tr }) => {
    // Work backwards so each range still refers to its original document position.
    for (const edit of edits.reverse()) tr.replaceWith(...edit)
    return true
  }).command(afterMath).run()
}
