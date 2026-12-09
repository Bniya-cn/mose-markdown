import { lexDocument } from './mixed-markdown.js'
import { Node } from '@tiptap/core'

export const DocumentTOC = Node.create({
  name: 'moseToc',
  group: 'block',
  atom: true,
  addAttributes() { return { raw: { default: '[TOC]' } } },
  renderHTML() { return ['nav', { class: 'mose-toc', 'aria-label': '文内目录' }] },
  markdownTokenizer: {
    name: 'moseToc',
    level: 'block',
    start: () => -1,
    tokenize(src) {
      const raw = /^ {0,3}\[toc\][ \t]*(?=\n|$)(?!\n[ \t]*(?:=+|-+)[ \t]*(?:\n|$))/i.exec(src)?.[0]
      if (raw) return { type: 'moseToc', raw }
    },
  },
  parseMarkdown: token => ({ type: 'moseToc', attrs: { raw: token.raw } }),
  renderMarkdown: node => node.attrs.raw,
  addNodeView() {
    return () => {
      const dom = document.createElement('nav')
      dom.className = 'mose-toc'
      dom.setAttribute('aria-label', '文内目录')
      dom.contentEditable = 'false'
      return { dom, ignoreMutation: () => true }
    }
  },
})

const renderedTOCs = new WeakMap()

export function renderDocumentTOCs(root, headings) {
  const blocks = root.querySelectorAll('nav.mose-toc')
  if (!blocks.length) return
  const signature = JSON.stringify(headings.map(({ id, level, text }) => [id, level, text]))
  const shallowest = Math.min(...headings.map(heading => heading.level))
  for (const block of blocks) {
    if (renderedTOCs.get(block) === signature) continue
    renderedTOCs.set(block, signature)
    const title = document.createElement('strong')
    title.className = 'mose-toc-title'
    title.textContent = '目录'
    const list = document.createElement(headings.length ? 'ul' : 'p')
    if (!headings.length) list.textContent = '添加标题后，目录会自动更新。'
    for (const { id, level, text } of headings) {
      const row = document.createElement('li')
      row.style.setProperty('--toc-indent', level - shallowest)
      const link = document.createElement('a')
      link.setAttribute('href', '#' + encodeURIComponent(id))
      link.textContent = text || '未命名标题'
      row.append(link)
      list.append(row)
    }
    block.replaceChildren(title, list)
  }
}

function headingSlug(text) {
  return text.normalize('NFC').trim().toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\p{Pc}\s-]/gu, '').trim().replace(/\s+/g, '-')
}

function numberHeadings(headings, reserved = []) {
  const used = new Set(reserved)
  return headings.map(heading => {
    const base = headingSlug(heading.text) || 'heading'
    let id = base
    for (let suffix = 2; used.has(id); suffix++) id = base + '-' + suffix
    used.add(id)
    return { ...heading, id }
  })
}

export function richHeadings(root) {
  const headings = [...root.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(node => !node.closest('.rendered-fence'))
  return numberHeadings(headings.map(node => {
    let text = node.textContent
    if (node.querySelector('sup[data-footnote]')) {
      const copy = node.cloneNode(true)
      for (const note of copy.querySelectorAll('sup[data-footnote]')) note.remove()
      text = copy.textContent
    }
    return { level: Number(node.tagName[1]), text, node }
  }), [...root.querySelectorAll('[id^="mose-note-"]')].map(node => node.id))
}

export function sourceHeadings(manager, text) {
  const title = list => list.map(token => {
    if (token.note || token.type === 'html') return ''
    if (token.tokens?.length) return title(token.tokens)
    return token.text ?? token.raw ?? ''
  }).join('')
  let offset = 0
  const headings = []
  for (const token of lexDocument(manager, text)) {
    if (!text.startsWith(token.raw, offset)) break
    if (token.type === 'heading') {
      headings.push({ level: token.depth, text: title(token.tokens), start: offset,
        end: offset + token.raw.trimEnd().length })
    }
    offset += token.raw.length
  }
  return numberHeadings(headings)
}

export function findHeading(headings, fragment) {
  const id = fragment.normalize('NFC').trim().toLowerCase()
  return headings.find(heading => heading.id === id)
    || headings.find(heading => heading.id === headingSlug(id))
    || (id.endsWith('-1') && headings.find(heading => heading.id === id.slice(0, -1) + '2'))
}
