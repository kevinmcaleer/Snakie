/**
 * A small Python highlighter for the course builder's code cards (#1561): the
 * editor's colours (`--kw`, `--str`, `--num`, `--com`) without loading Monaco
 * into the page. Returns escaped HTML with `<span class="py-…">` tokens.
 */
const KEYWORDS = new Set(
  'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(
    ' '
  )
)

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const TOKEN =
  /(#[^\n]*)|("""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|[rbfuRBFU]{0,2}"(?:\\.|[^"\\\n])*"?|[rbfuRBFU]{0,2}'(?:\\.|[^'\\\n])*'?)|(\b(?:0[xob][\da-f_]+|\d[\d_]*\.?\d*(?:e[+-]?\d+)?)\b)|([A-Za-z_]\w*)/gi

export function highlightPython(code: string): string {
  let out = ''
  let last = 0
  for (const m of code.matchAll(TOKEN)) {
    const at = m.index ?? 0
    out += esc(code.slice(last, at))
    const [text, com, str, num, word] = m
    if (com) out += `<span class="py-com">${esc(text)}</span>`
    else if (str) out += `<span class="py-str">${esc(text)}</span>`
    else if (num) out += `<span class="py-num">${esc(text)}</span>`
    else if (word && KEYWORDS.has(word)) out += `<span class="py-kw">${esc(text)}</span>`
    else out += esc(text)
    last = at + text.length
  }
  return out + esc(code.slice(last))
}
