import katex from 'katex'
import { displayLatex } from './latex.js'
import { macros } from './macros.js'
import { slugify } from './blog.js'

const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')

const textOf = node => node.text ?? node.attrs?.latex ?? node.content?.map(textOf).join('') ?? ''
const tags = {
  paragraph: 'p', bulletList: 'ul', listItem: 'li', blockquote: 'blockquote',
  details: 'details', detailsSummary: 'summary',
}
const marks = { bold: 'strong', italic: 'em', strike: 's', underline: 'u', code: 'code' }

// Render only public document content. Editor attributes, account data and raw HTML are excluded.
export function renderArticle({ title, id, doc }) {
  const anchors = new Map()
  const used = new Set()
  const internal = href => /^https:\/\/(?:app\.|www\.)?notion\.com\//.test(href) && href.includes(id.replaceAll('-', ''))
  const labels = []
  function collect(node) {
    if (node.type === 'heading') anchors.set(node, null)
    if (node.marks?.some(mark => mark.type === 'link' && internal(mark.attrs.href))) {
      labels.push(slugify(textOf(node)))
    }
    node.content?.forEach(collect)
  }
  collect(doc)
  for (const node of anchors.keys()) {
    const heading = slugify(textOf(node).replace(/^Appendix \d+:\s*/i, ''))
    const name = labels.find(label => label && heading.startsWith(label)) || heading || 'section'
    let anchor = name
    for (let n = 2; used.has(anchor); n++) anchor = name + '-' + n
    anchors.set(node, anchor)
    used.add(anchor)
  }

  function markText(html, mark, node) {
    const tag = marks[mark.type]
    if (Object.hasOwn(marks, mark.type)) return '<' + tag + '>' + html + '</' + tag + '>'
    if (mark.type !== 'link') return html
    let href = mark.attrs.href.trim()
    if (internal(href)) {
      const label = slugify(textOf(node))
      if (!used.has(label)) return html
      href = '#' + label
    }
    if (!/^(https?:\/\/|mailto:|#)/i.test(href)) return html
    return '<a href="' + escape(href) + '" rel="noopener noreferrer">' + html + '</a>'
  }

  function render(node) {
    const { type, attrs = {}, content = [] } = node
    const inner = content.map(render).join('')
    let html
    if (type === 'text') html = escape(node.text)
    else if (type === 'inlineMath' || type === 'blockMath') {
      const displayMode = type === 'blockMath'
      const math = katex.renderToString(displayMode ? displayLatex(attrs.latex) : attrs.latex, {
        displayMode, macros: { ...macros }, throwOnError: false, errorColor: '#555555', trust: false,
      })
      html = displayMode ? '<div class="math">' + math + '</div>' : math
    } else if (type === 'heading') {
      const tag = attrs.level === 3 ? 'h3' : 'h2'
      html = '<' + tag + ' id="' + anchors.get(node) + '">' + inner + '</' + tag + '>'
    } else if (type === 'detailsContent') html = '<div>' + inner + '</div>'
    else if (type === 'orderedList') html = '<ol start="' + (Number(attrs.start) || 1) + '">' + inner + '</ol>'
    else if (type === 'codeBlock') html = '<pre><code>' + escape(textOf(node)) + '</code></pre>'
    else if (type === 'hardBreak') html = '<br>'
    else if (type === 'horizontalRule') html = '<hr>'
    else if (type === 'image') {
      if (!/^(https:\/\/|data:image\/(png|jpe?g|webp|gif);base64,)/i.test(attrs.src)) {
        throw new Error('Use HTTPS or an embedded image before publishing.')
      }
      html = '<img src="' + escape(attrs.src) + '" alt="' + escape(attrs.alt || '') + '" referrerpolicy="no-referrer">'
    } else if (Object.hasOwn(tags, type)) html = '<' + tags[type] + '>' + inner + '</' + tags[type] + '>'
    else throw new Error('This note contains unsupported formatting.')
    return (node.marks || []).reduce((out, mark) => markText(out, mark, node), html)
  }

  return '<h1>' + escape(title) + '</h1>\n' + doc.content.map(render).join('\n')
}

export function articlePage(title, body, style) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="author" content="Yuan Fang">
  <title>${escape(title)} | Yuan Fang</title>
  <link rel="icon" href="../assets/favicon.svg">
  <link rel="stylesheet" href="../assets/site.css">
  <link rel="stylesheet" href="../assets/katex/katex.min.css">
  <link rel="stylesheet" href="../assets/article.css">
  <style>${style}</style>
</head>
<body>
  <nav aria-label="Main navigation">
    <a href="../index.html">About</a>
    <a href="../publications.html">Publications</a>
    <a href="../blog.html" aria-current="location">Blog</a>
  </nav>
  <main><article class="post-body">
${body}
  </article></main>
</body>
</html>
`
}
