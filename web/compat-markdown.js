import { Mark, Node } from '@tiptap/core'
import { Tokenizer } from 'marked'

const kinds = { note: '说明', tip: '提示', important: '重要', warning: '警告', caution: '谨慎' }
const alertHeader = /^ {0,3}>[ \t]*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?=\n|$)/i

export function tokenizeAlert(source) {
  const header = alertHeader.exec(source)
  const quote = Tokenizer.prototype.blockquote.call(this, source)
  if (!header || !quote) return quote
  const body = quote.text.split('\n').slice(1).join('\n')
  if (!body.trim()) return quote
  return { ...quote, type: 'moseAlert', header: header[0], kind: header[1].toLowerCase(),
    tokens: this.lexer.blockTokens(body, []) }
}

export const AlertBlock = Node.create({
  name: 'moseAlert',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes() {
    return { header: { default: '> [!NOTE]' }, kind: { default: 'note' } }
  },
  parseHTML() {
    return [{
      tag: 'aside[data-mose-alert]',
      contentElement: '.mose-alert-body',
      getAttrs(element) {
        const kind = element.dataset.moseAlert
        return Object.hasOwn(kinds, kind) ? { kind, header: '> [!' + kind.toUpperCase() + ']' } : false
      },
    }]
  },
  renderHTML({ node }) {
    const kind = node.attrs.kind
    return ['aside', { class: 'mose-alert', 'data-mose-alert': kind },
      ['p', { class: 'mose-alert-title', contenteditable: 'false' }, ['strong', kinds[kind]]],
      ['div', { class: 'mose-alert-body' }, 0]]
  },
  parseMarkdown(token, helpers) {
    const content = (helpers.parseBlockChildren ?? helpers.parseChildren)(token.tokens)
    return helpers.createNode('moseAlert', { header: token.header, kind: token.kind }, content)
  },
  renderMarkdown(node, helpers) {
    const body = (node.content || []).map((child, index) => helpers.renderChild(child, index)).join('\n\n')
    return node.attrs.header + '\n' + body.split('\n').map(line => line ? '> ' + line : '>').join('\n')
  },
})

const highlight = /^==(?!=|\s)((?:\\[^\n]|[^=\\\n]|=(?!=))+?)==(?![=])/
export const Highlight = Mark.create({
  name: 'moseHighlight',
  parseHTML() { return [{ tag: 'mark' }] },
  renderHTML() { return ['mark', 0] },
  markdownTokenizer: {
    name: 'moseHighlight',
    level: 'inline',
    start: src => src.search(/==(?=[^=\s])/),
    tokenize(src, _tokens, lexer) {
      const match = highlight.exec(src)
      if (!match || /\s$/.test(match[1])) return
      return { type: 'moseHighlight', raw: match[0], tokens: lexer.inlineTokens(match[1]) }
    },
  },
  parseMarkdown: (token, helpers) => helpers.applyMark('moseHighlight', helpers.parseInline(token.tokens)),
  renderMarkdown: (node, helpers) => '==' + helpers.renderChildren(node) + '==',
})
