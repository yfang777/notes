export const maxImages = 4
export const maxImageBytes = 3 * 1024 * 1024

// Keep the note attachment exactly as previewed. Do not include image data, link
// destinations, editor metadata or any unselected portion of the document.
export function attachment({ note, editor }, kind) {
  const { selection, doc } = editor.state
  const selected = kind === 'selection'
  if (selected && selection.empty) return ''
  const from = selected ? selection.from : 0
  const to = selected ? selection.to : doc.content.size
  const body = doc.textBetween(from, to, '\n', node => {
    if (node.type.name === 'hardBreak') return '\n'
    if (node.type.name === 'inlineMath') return '$' + node.attrs.latex + '$'
    if (node.type.name === 'blockMath') return '$$' + node.attrs.latex + '$$'
    return ''
  })
  return selected ? body : [note.title, body].filter(Boolean).join('\n\n')
}

// Parse only math, text and literal code. Preview and insertion share this tree, so
// an answer cannot add HTML, tracking pixels or active links to the editor.
export function replyBlocks(answer) {
  const blocks = []
  let start = 0
  for (const match of answer.matchAll(/^```[^\n]*\n([\s\S]*?)^```[ \t]*$/gm)) {
    blocks.push(...proseBlocks(answer.slice(start, match.index)))
    const text = match[1].replace(/\r?\n$/, '')
    if (text) blocks.push({ type: 'codeBlock', content: [{ type: 'text', text }] })
    start = match.index + match[0].length
  }
  return blocks.concat(proseBlocks(answer.slice(start)))
}

function proseBlocks(answer) {
  const blocks = []
  let line = []
  const flush = () => {
    if (line.length) blocks.push({ type: 'paragraph', content: line })
    line = []
  }
  function prose(value) {
    for (const piece of value.split(/(\n+)/)) {
      if (!piece) continue
      if (piece.length > 1 && piece.startsWith('\n')) flush()
      else if (piece === '\n') {
        if (line.length) line.push({ type: 'hardBreak' })
      } else line.push({ type: 'text', text: piece })
    }
  }
  answer = answer.replace(/\r\n?/g, '\n')
  const math = /(?<!\\)(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\$([^$\n]+?)\$|\\\((.+?)\\\))/g
  let start = 0
  for (const match of answer.matchAll(math)) {
    const display = !!(match[1] || match[2])
    const latex = (match[1] || match[2] || match[3] || match[4]).trim()
    if (!latex) continue
    let before = answer.slice(start, match.index)
    if (display) before = before.trimEnd()
    prose(before)
    const formula = { type: display ? 'blockMath' : 'inlineMath', attrs: { latex } }
    if (display) {
      flush()
      blocks.push(formula)
    } else line.push(formula)
    start = match.index + match[0].length
  }
  prose(answer.slice(start).trimEnd())
  flush()
  return blocks
}
