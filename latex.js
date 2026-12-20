// Only synthesize rows for plain, multiline display math. The editor, Markdown
// and sync always keep the author's source, including indentation and blank lines.
export function displayLatex(latex) {
  if (!latex.includes('\n') || /\\(?:begin|end)\s*\{/.test(latex)) return latex
  // Keep source wrapping between a command and its arguments as TeX whitespace.
  if (/\\(?:[cdt]?frac|binom|sqrt|text)[ \t]*\r?\n|[}_^][ \t]*\r?\n\s*\{/.test(latex)) return latex
  const lines = latex.replace(/\\\\[ \t]*\r?\n/g, '\n').split(/\r?\n/).filter(line => line.trim())
  if (lines.length < 2 || lines.some(line => line.includes('\\\\'))) return latex

  const equals = []
  for (const line of lines) {
    let depth = 0
    let first = -1
    for (const { 0: token, index } of line.matchAll(/\\(?:[a-zA-Z]+|.)|[{}=%&]/g)) {
      if (token === '%') break
      if (token === '{' || token === '\\left') depth++
      if (token === '}' || token === '\\right') depth--
      if (!depth && token === '=' && first < 0) first = index
      if (!depth && token === '&') return latex
    }
    // A line break inside an argument or delimiter pair is just TeX whitespace.
    if (depth) return latex
    equals.push(first)
  }

  const aligned = equals.some(index => index >= 0)
  const env = aligned ? 'aligned' : 'gathered'
  const rows = lines.map((line, i) => {
    if (!aligned) return /^\s*\[/.test(line) ? '{}' + line : line
    const at = Math.max(0, equals[i])
    return line.slice(0, at) + '&' + line.slice(at)
  })
  return '\\begin{' + env + '}\n' + rows.join('\n\\\\\n') + '\n\\end{' + env + '}'
}
