import { closeHistory } from '@tiptap/pm/history'
import { Step, StepResult } from '@tiptap/pm/transform'
import katex from 'katex'
import { displayLatex } from './latex.js'
import { macros } from './macros.js'

export const isCorrection = text => /^\/correct$/i.test(text.trim())

const invalid = 'Could not verify the corrections. Nothing changed. Run /Correct again.'
const stale = 'The note changed during review. Nothing was applied. Run /Correct again.'

// The title is a separate input. Include its change in the same undo event
// without storing a second copy of the title in the document schema.
class TitleStep extends Step {
  constructor(before, after) {
    super()
    this.before = before
    this.after = after
  }
  apply(doc) { return StepResult.ok(doc) }
  invert() { return new TitleStep(this.after, this.before) }
  map() { return this }
}

const titleListeners = new WeakSet()
function trackTitle({ editor, note, setTitle }) {
  if (titleListeners.has(editor)) return
  editor.on('transaction', ({ transaction }) => {
    for (const step of transaction.steps) {
      if (step instanceof TitleStep && note.title === step.before) setTitle(step.after)
    }
  })
  titleListeners.add(editor)
}

function checkReplacement(part, value) {
  const { type, text } = part
  if (!value.trim() || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(value) ||
      value.split('\t').length !== text.split('\t').length ||
      value.split('\n').length !== text.split('\n').length ||
      value.replace(/\D/g, '') !== text.replace(/\D/g, '') ||
      value.length > text.length * 2 + 80) throw new Error(invalid)
  if (type === 'inlineMath' || type === 'blockMath') {
    if (/\$|\\(?:href|html\w+|url|includegraphics|g?def|newcommand|renewcommand)\b/.test(value)) throw new Error(invalid)
    const displayMode = type === 'blockMath'
    try {
      katex.renderToString(displayMode ? displayLatex(value) : value, {
        macros: { ...macros }, displayMode, throwOnError: true, trust: false, maxSize: 20,
      })
    } catch { throw new Error('A suggested formula did not compile. Nothing changed.') }
  } else if ((value.includes('://') && !text.includes('://')) ||
      value.split('$').length !== text.split('$').length) throw new Error(invalid)
}

function parseEdits(output, batch, parts) {
  let result
  try { result = JSON.parse(output.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1')) }
  catch { throw new Error(invalid) }
  if (!Array.isArray(result?.edits)) throw new Error(invalid)
  const allowed = new Set(batch.flatMap(row => row.map(item => item.id)))
  const changes = new Map()
  for (const edit of result.edits) {
    const { id, before, after } = edit || {}
    if (!Number.isInteger(id) || !allowed.has(id) || typeof before !== 'string' || !before ||
        typeof after !== 'string') throw new Error(invalid)
    const { text } = parts[id]
    const start = text.indexOf(before)
    if (start < 0 || text.lastIndexOf(before) !== start) throw new Error(invalid)
    if (before === after) continue
    if (!changes.has(id)) changes.set(id, [])
    changes.get(id).push({ start, end: start + before.length, after })
  }
  const replacements = []
  for (const [id, edits] of changes) {
    const part = parts[id]
    let value = part.text, bound = value.length
    for (const { start, end, after } of edits.sort((a, b) => b.start - a.start)) {
      if (end > bound) throw new Error(invalid)
      value = value.slice(0, start) + after + value.slice(end)
      bound = start
    }
    if (value === part.text) continue
    checkReplacement(part, value)
    replacements.push({ ...part, value })
  }
  return replacements
}

// Only send editable strings grouped by their original block. Node positions,
// marks, image data, link destinations and code stay in the editor.
export function prepareCorrection(current, selectionOnly = false) {
  const { note, editor } = current()
  const { doc, selection } = editor.state
  const title = note.title
  const from = selectionOnly ? selection.from : 0
  const to = selectionOnly ? selection.to : doc.content.size
  const parts = [], batches = []
  let batch = [], size = 0
  function row(items) {
    if (!items.some(item => item.id !== undefined)) return
    const length = JSON.stringify(items).length
    if (size && size + length > 32000) {
      batches.push(batch)
      batch = []
      size = 0
    }
    batch.push(items)
    size += length
  }
  function part(type, text, node, pos) {
    const id = parts.push({ type, text, node, pos }) - 1
    return { id, type, text }
  }
  if (!selectionOnly && title?.trim()) row([part('title', title)])
  if (from < to) doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === 'blockMath') {
      row([part('blockMath', node.attrs.latex, node, pos)])
      return false
    }
    if (node.type.spec.code) return false
    if (!node.isTextblock) return
    const items = []
    node.forEach((child, offset) => {
      const start = pos + 1 + offset
      if (start >= to || start + child.nodeSize <= from) return
      if (child.type.name === 'inlineMath') items.push(part('inlineMath', child.attrs.latex, child, start))
      else if (child.isText && !child.marks.some(mark => mark.type.spec.code)) {
        const at = Math.max(start, from)
        const text = child.text.slice(at - start, to - start)
        items.push(text.trim() ? part('text', text, child, at) : { type: 'space' })
      } else items.push({ type: child.type.name === 'hardBreak' ? 'break' : 'locked' })
    })
    row(items)
    return false
  })
  if (batch.length) batches.push(batch)
  if (!parts.length) throw new Error('No text or formulas to correct.')

  function checkCurrent() {
    const now = current()
    if (now.note !== note || now.editor !== editor || note.title !== title ||
        editor.state.doc !== doc || !editor.isEditable || editor.view.composing) throw new Error(stale)
  }

  return async function correct(ask, signal) {
    const changes = []
    for (const group of batches) {
      signal.throwIfAborted()
      checkCurrent()
      const output = await ask(JSON.stringify(group))
      signal.throwIfAborted()
      checkCurrent()
      changes.push(...parseEdits(output, group, parts))
    }
    if (!changes.length) return 0
    const tr = closeHistory(editor.state.tr).setMeta('skipTrailingNode', true)
    for (const { type, node, pos, text, value } of changes.sort((a, b) => (b.pos ?? -1) - (a.pos ?? -1))) {
      if (type === 'title') {
        trackTitle(current())
        tr.step(new TitleStep(title, value))
      } else if (type === 'text') {
        tr.replaceWith(pos, pos + text.length, editor.schema.text(value, node.marks))
      } else {
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, latex: value }, node.marks)
      }
    }
    tr.doc.check()
    editor.view.dispatch(tr)
    editor.view.dispatch(closeHistory(editor.state.tr).setMeta('skipTrailingNode', true))
    return changes.length
  }
}
