import { Extension, Node } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import { Marked, Tokenizer } from 'marked'
import { tokenizeAlert } from './compat-markdown.js'

const retainedType = 'moseRetained'
const labels = { frontmatter: 'YAML 文档头', footnote: '脚注定义', definition: '链接引用定义', html: 'HTML 原文', table: '特殊表格', unknown: '原始 Markdown' }
const blockTypes = ['paragraph', 'heading', 'blockquote', 'bulletList', 'orderedList', 'taskList', 'codeBlock',
  'table', 'horizontalRule', 'image', 'moseMathBlock', 'moseAlert', 'moseToc', retainedType]
const footnoteDefinition = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*([^\n]*(?:(?:\n[ \t]*(?=\n))*\n(?: {4}|\t)[^\n]*)*)/
const inlineNote = /\[\^([^\]\s]+)\]/
const wikiLink = /!?\[\[([^\[\]\n|]+)(?:\|([^\]\n]+))?\]\]/
const frontmatter = /^---[ \t]*\n(?:[ \t]*(?:#[^\n]*)?\n)*[ \t]*[\w\p{L}"'_-][^:\n]*:[^\n]*(?:\n[\s\S]*?)?\n(?:---|\.\.\.)[ \t]*(?=\n|$)/u
const referenceContext = new WeakMap()

function appendInline(parent, tokens) {
  const tags = { strong: 'strong', em: 'em', del: 'del', codespan: 'code', br: 'br',
    moseSubscript: 'sub', moseSuperscript: 'sup', moseHighlight: 'mark' }
  for (const token of tokens) {
    const tag = tags[token.type]
    if (typeof tag === 'string') {
      const element = document.createElement(tag)
      if (token.tokens) appendInline(element, token.tokens)
      else if (tag !== 'br') element.textContent = token.text
      parent.append(element)
    } else if (token.type === 'text' && token.tokens) {
      appendInline(parent, token.tokens)
    } else {
      parent.append(token.type === 'link' || token.type === 'image' ? token.text : token.text ?? token.raw)
    }
  }
}

export function markdownLexer() {
  const marked = new Marked()
  return marked.use({
    tokenizer: {
      blockquote: tokenizeAlert,
      reflink(src, links) {
        const token = Tokenizer.prototype.reflink.call(this, src, referenceContext.get(marked) || links)
        if (token?.type !== 'link') return token
        return { ...token, type: 'moseInlineReference' }
      },
    },
  })
}

export const RetainedBlock = Node.create({
  name: retainedType,
  group: 'block',
  atom: true,
  selectable: false,
  addAttributes() { return { raw: { default: '' }, kind: { default: 'unknown' } } },
  renderHTML({ node }) { return ['pre', { 'data-retained-markdown': '' }, node.attrs.raw] },
  markdownTokenizer: {
    name: retainedType,
    level: 'block',
    start: src => src.search(/(?:^|\n) {0,3}\[\^[^\]\n]+\]:/),
    tokenize(src) {
      const raw = footnoteDefinition.exec(src)?.[0]
      if (raw) return { type: retainedType, raw }
    },
  },
  parseMarkdown: token => ({ type: retainedType, attrs: { raw: token.raw, kind: 'footnote' } }),
  renderMarkdown: node => node.attrs.raw,
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('details')
      const head = document.createElement('summary')
      const source = document.createElement('pre')
      dom.contentEditable = 'false'
      dom.className = 'retained-markdown'
      head.textContent = labels[node.attrs.kind] + ' · 保留原文'
      source.textContent = node.attrs.raw
      const edit = document.createElement('button')
      edit.type = 'button'
      edit.className = 'retained-edit'
      edit.textContent = '在源码中编辑'
      edit.onclick = () => {
        const position = getPos()
        if (position !== undefined) editor.view.dom.dispatchEvent(new CustomEvent('mose:retained-source', { detail: position }))
      }
      dom.append(head, source, edit)
      if (node.attrs.kind === 'footnote') {
        const note = footnoteDefinition.exec(node.attrs.raw)
        if (note) {
          dom.dataset.footnote = note[1].toLowerCase()
          const body = document.createElement('p')
          body.className = 'footnote-body'
          appendInline(body, editor.markdown.instance.Lexer.lexInline(note[2].replace(/\n(?: {4}|\t)/g, '\n'), { gfm: true }))
          const back = document.createElement('a')
          back.className = 'footnote-back'
          back.textContent = '返回正文'
          back.hidden = true
          source.replaceWith(body, back)
        }
      }
      return { dom, stopEvent: event => dom.contains(event.target), ignoreMutation: () => true }
    }
  },
})

export const InlineReference = Node.create({
  name: 'moseInlineReference',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes() { return { raw: { default: '' }, note: { default: null }, href: { default: null }, title: { default: null }, label: { default: null } } },
  renderHTML({ node }) { return ['span', { class: 'source-reference' }, node.attrs.raw] },
  markdownTokenizer: {
    name: 'moseInlineReference',
    level: 'inline',
    start: src => {
      const note = src.search(inlineNote)
      const wiki = src.search(wikiLink)
      return note < 0 ? wiki : wiki < 0 ? note : Math.min(note, wiki)
    },
    tokenize(src) {
      const match = inlineNote.exec(src)
      if (match?.index === 0) return { type: 'moseInlineReference', raw: match[0], note: match[1].toLowerCase() }
      const wiki = wikiLink.exec(src)
      if (wiki?.index !== 0) return
      if (wiki[0].startsWith('!')) return { type: 'moseInlineReference', raw: wiki[0] }
      const destination = wiki[1].trim()
      const hash = destination.indexOf('#')
      let file = hash < 0 ? destination : destination.slice(0, hash)
      const fragment = hash < 0 ? '' : destination.slice(hash)
      if (!destination || /^(?:[a-z][a-z\d+.-]*:|[/\\])/i.test(file)) {
        return { type: 'moseInlineReference', raw: wiki[0] }
      }
      if (file && !/\.[^/]+$/.test(file)) file += '.md'
      return { type: 'moseInlineReference', raw: wiki[0], href: encodeURI(file + fragment).replace(/%25([0-9a-f]{2})/gi, '%$1'),
        tokens: [{ type: 'text', text: wiki[2]?.trim() || destination }] }
    },
  },
  parseMarkdown: token => ({ type: 'moseInlineReference', attrs: {
    raw: token.raw, note: token.note, href: token.href, title: token.title, label: token.note ? null : token.tokens,
  } }),
  renderMarkdown: node => node.attrs.raw,
  addNodeView() {
    return ({ node }) => {
      const { raw, note, href, title, label } = node.attrs
      const dom = document.createElement(note ? 'sup' : 'span')
      dom.className = 'source-reference'
      dom.contentEditable = 'false'
      const anchor = document.createElement('a')
      if (!note && label?.length) appendInline(anchor, label)
      else anchor.textContent = raw
      if (note) {
        dom.dataset.footnote = note
        dom.dataset.raw = raw
      } else if (href && !/^\s*(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) {
        anchor.setAttribute('href', href)
      } else if (href && /^(?:https?:\/\/|mailto:)/i.test(href)) {
        anchor.setAttribute('href', href)
        anchor.dataset.externalReference = ''
      }
      anchor.title = title || (!note && href ? href : raw)
      dom.append(anchor)
      return { dom, ignoreMutation: () => true }
    }
  },
})

export function syncFootnotes(root) {
  const definitions = new Map()
  for (const block of root.querySelectorAll('details[data-footnote]')) {
    const summary = block.querySelector('summary')
    summary.textContent = '脚注定义 · ' + block.dataset.footnote
    delete block.dataset.noteNumber
    block.removeAttribute('id')
    const back = block.querySelector('.footnote-back')
    back.hidden = true
    back.removeAttribute('href')
    if (!definitions.has(block.dataset.footnote)) definitions.set(block.dataset.footnote, { block, back, summary, number: 0, count: 0 })
  }
  let next = 1
  for (const ref of root.querySelectorAll('sup[data-footnote]')) {
    const note = definitions.get(ref.dataset.footnote)
    const anchor = ref.firstElementChild
    if (!note) {
      anchor.removeAttribute('href')
      anchor.removeAttribute('id')
      anchor.removeAttribute('aria-label')
      anchor.textContent = ref.dataset.raw
      continue
    }
    if (!note.number) {
      note.number = next++
      note.block.dataset.noteNumber = note.number
      note.block.id = 'mose-note-' + note.number
      note.back.hidden = false
      note.back.setAttribute('href', '#mose-note-ref-' + note.number + '-1')
      note.summary.textContent = '脚注 ' + note.number
    }
    anchor.id = 'mose-note-ref-' + note.number + '-' + ++note.count
    anchor.setAttribute('href', '#' + note.block.id)
    anchor.setAttribute('aria-label', '查看脚注 ' + note.number)
    anchor.textContent = note.number
  }
}

function structuralProtection(doc) {
  const retained = []
  doc.descendants((node, position, parent) => {
    if (node.type.name === retainedType) {
      retained.push([node.attrs.moseSourceSlot, node.attrs.raw, parent === doc, node.attrs.kind !== 'frontmatter' || position === 0])
      return false
    }
  })
  return JSON.stringify(retained)
}

export const MixedSource = Extension.create({
  name: 'moseMixedSource',
  addOptions() { return { onBlocked: () => {} } },
  addGlobalAttributes() {
    return [{ types: blockTypes, attributes: { moseSourceSlot: { default: null, rendered: false } } }]
  },
  addProseMirrorPlugins() {
    const onBlocked = this.options.onBlocked
    return [new Plugin({
      filterTransaction(transaction, state) {
        if (!transaction.docChanged || transaction.getMeta('mose-load')) return true
        if (structuralProtection(state.doc) === structuralProtection(transaction.doc)) return true
        onBlocked()
        return false
      },
    })]
  },
})

export function lexDocument(manager, text) {
  // Front matter is document metadata only when it starts the file.
  const metadata = frontmatter.exec(text)?.[0] || ''
  const tokens = manager.instance.lexer(text.slice(metadata.length))
  if (metadata) tokens.unshift({ type: 'frontmatter', raw: metadata })
  return tokens
}

export function projectMixed(editor, text, comparable) {
  const manager = editor.markdown
  const tokens = lexDocument(manager, text)
  if (tokens.map(token => token.raw).join('') !== text) return null

  const entries = []
  let gap = ''
  let retained = 0
  for (const token of tokens) {
    if (token.type === 'space') { gap += token.raw; continue }
    // A task-list token can include the preceding blank line after an adjacent list.
    const leading = token.raw.match(/^(?:[ \t]*\n)+/)?.[0] || ''
    const body = token.raw.slice(leading.length)
    const trailing = body.match(/(?:\n[ \t]*)+$/)?.[0] || ''
    const raw = trailing ? body.slice(0, -trailing.length) : body
    gap += leading
    let kind = { frontmatter: 'frontmatter', [retainedType]: 'footnote', def: 'definition', html: 'html' }[token.type]
    let parsed
    if (!kind) {
      referenceContext.set(manager.instance, tokens.links)
      try {
        parsed = manager.parse(raw).content || []
      } finally {
        referenceContext.delete(manager.instance)
      }
      const canEdit = parsed.length === 1 && blockTypes.includes(parsed[0].type) && parsed[0].type !== retainedType
        && comparable(manager.serialize({ type: 'doc', content: parsed })) === comparable(raw)
      if (!canEdit) kind = token.type === 'table' ? 'table' : 'unknown'
    }
    const index = entries.length
    const json = kind
      ? { type: retainedType, attrs: { raw, kind, moseSourceSlot: index } }
      : { ...parsed[0], attrs: { ...parsed[0].attrs, moseSourceSlot: index } }
    const node = editor.schema.nodeFromJSON(json)
    entries.push({ index, before: gap, raw, node })
    if (kind) retained++
    gap = trailing
  }
  if (!entries.length || retained === entries.length) return null
  return { entries, trailing: gap, retained, content: { type: 'doc', content: entries.map(entry => entry.node.toJSON()) } }
}

export function writeMixed(editor, projection, range) {
  let text = ''
  let previousEntry = null
  const seen = new Set()
  editor.state.doc.forEach((node, position, index) => {
    const slot = node.attrs.moseSourceSlot
    const entry = seen.has(slot) || slot === null ? null : projection.entries[slot]
    // The editor appends an empty paragraph after a final block so the caret can continue.
    if (!entry && index === editor.state.doc.childCount - 1 && node.type.name === 'paragraph' && node.content.size === 0) return
    if (entry) seen.add(slot)
    const body = entry && node.eq(entry.node) ? entry.raw
      : node.type.name === retainedType ? node.attrs.raw
      : editor.markdown.serialize({ type: 'doc', content: [node.toJSON()] }).replace(/\n+$/, '')
    if (index === 0) text += entry?.index === 0 ? entry.before : ''
    else if (entry && previousEntry && entry.index === previousEntry.index + 1) text += entry.before
    else text += '\n\n'
    if (range?.position === position) {
      range.start = text.length
      range.end = text.length + body.length
    }
    text += body
    previousEntry = entry
  })
  return text + projection.trailing
}
