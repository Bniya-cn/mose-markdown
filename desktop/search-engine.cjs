const { RE2JS } = require('re2js')

const wordPart = /[\p{L}\p{M}\p{N}\p{Pc}]/u
const highSurrogate = /[\uD800-\uDBFF]/
const lowSurrogate = /[\uDC00-\uDFFF]/

function compileSearch(term, { caseSensitive = false, wholeWord = false, regex = false } = {}) {
  const validBoundary = (text, from, to) => !wholeWord || (from < to
    && !wordPart.test(text.slice(from - (lowSurrogate.test(text.charAt(from - 1)) ? 2 : 1), from))
    && !wordPart.test(text.slice(to, to + (highSurrogate.test(text.charAt(to)) ? 2 : 1))))
  if (regex && term.length > 240) return { error: '正则表达式最多 240 个字符。' }
  let pattern, literal
  if (term && regex) {
    try {
      pattern = RE2JS.compile(term, RE2JS.MULTILINE | (caseSensitive ? 0 : RE2JS.CASE_INSENSITIVE))
    } catch { return { error: '正则表达式无效或含有不支持的语法。' } }
  } else if (term) {
    literal = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'gu' : 'giu')
  }

  function* matches(text, captures = false) {
    if (literal) {
      for (const hit of text.matchAll(literal)) {
        const from = hit.index, to = from + hit[0].length
        if (validBoundary(text, from, to)) yield { from, to }
      }
    } else if (pattern) {
      const matcher = pattern.matcher(text)
      while (matcher.find()) {
        const from = matcher.start(), to = matcher.end()
        if (from === to && lowSurrogate.test(text.charAt(from)) && highSurrogate.test(text.charAt(from - 1))) continue
        if (!validBoundary(text, from, to)) continue
        const hit = { from, to }
        if (captures) hit.groups = Array.from({ length: pattern.groupCount() + 1 }, (_, i) => matcher.group(i))
        yield hit
      }
    }
  }

  function rows(text, limit) {
    const found = []
    const rows = text.split('\n')
    for (let index = 0; index < rows.length && found.length < limit; index++) {
      const row = rows[index]
      for (const { from, to } of matches(row)) {
        if (from === to) continue
        found.push({ line: index + 1, column: from, match: row.slice(from, to),
          before: row.slice(Math.max(0, from - 42), from), after: row.slice(to, to + 72) })
        break
      }
    }
    return found
  }

  return { matches, rows }
}

function expandReplacement(value, groups) {
  if (!groups) return value
  return value.replace(/\$(\$|&|\d{1,2})/g, (token, key) => {
    if (key === '$') return '$'
    if (key === '&') return groups[0]
    if (Number(key) < groups.length) return groups[Number(key)] ?? ''
    if (key.length === 2 && Number(key[0]) < groups.length) return (groups[Number(key[0])] ?? '') + key[1]
    return token
  })
}

module.exports = { compileSearch, expandReplacement }
