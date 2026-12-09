import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate'
import mammoth from 'mammoth'
import Turndown from 'turndown'
import { richHeadings } from './document-links.js'

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const M = 'http://schemas.openxmlformats.org/officeDocument/2006/math'
const MiB = 1024 * 1024
const imageTypes = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
  'image/avif': 'avif', 'image/heic': 'heic' }
class WordProblem extends Error {}

function latex(node) {
  const value = name => {
    const part = Array.from(node.children).find(child => child.localName === name)
    return part ? latex(part) : ''
  }
  switch (node.localName) {
    case 'oMath': case 'oMathPara': case 'e': case 'num': case 'den': case 'sub': case 'sup': case 'deg':
      return Array.from(node.children).map(latex).join('')
    case 'r':
      return Array.from(node.getElementsByTagNameNS(M, 't')).map(t => t.textContent
        .replace(/[\\{}_%$&#^~]/g, c => ({ '\\': '\\backslash ', '^': '\\wedge ', '~': '\\sim ' }[c] || '\\' + c))).join('')
    case 'f': return '\\frac{' + value('num') + '}{' + value('den') + '}'
    case 'rad': {
      const degree = value('deg')
      return '\\sqrt' + (degree ? '[' + degree + ']' : '') + '{' + value('e') + '}'
    }
    case 'sSub': return '{' + value('e') + '}_{' + value('sub') + '}'
    case 'sSup': return '{' + value('e') + '}^{' + value('sup') + '}'
    case 'sSubSup': return '{' + value('e') + '}_{' + value('sub') + '}^{' + value('sup') + '}'
    default:
      throw new Error('Unsupported Office Math')
  }
}

function preserveMath(document, replacements, prefix, warnings) {
  const formulas = Array.from(document.getElementsByTagNameNS(M, 'oMath'))
  for (const formula of formulas) {
    const wrapper = formula.parentElement.localName === 'oMathPara' ? formula.parentElement : formula
    if (!wrapper.isConnected) continue
    const display = wrapper !== formula || (wrapper.parentElement.localName === 'p'
      && Array.from(wrapper.parentElement.children).every(el => el === wrapper || el.localName === 'pPr'))
    const key = prefix + replacements.size + 'X'
    try {
      const tex = latex(wrapper)
      replacements.set(key, display ? '\n\n$$\n' + tex + '\n$$\n\n' : '$' + tex + '$')
    } catch {
      warnings.formulas++
      replacements.set(key, '［Word 公式：' + (wrapper.textContent.trim().replace(/[\r\n]+/g, ' ') || '未能转换') + '］')
    }
    const run = document.createElementNS(W, 'w:r')
    const text = document.createElementNS(W, 'w:t')
    text.textContent = key
    run.append(text)
    const parent = wrapper.parentElement
    if (parent.localName === 'p' || parent.localName === 'hyperlink') wrapper.replaceWith(run)
    else {
      const paragraph = document.createElementNS(W, 'w:p')
      paragraph.append(run)
      wrapper.replaceWith(paragraph)
    }
  }
}

export async function convertWord(base64) {
  try { return await convertDocument(base64) }
  catch (error) {
    if (error instanceof WordProblem) throw error
    throw new WordProblem('无法读取此 Word 文件。请确认它没有损坏，并且确实是 .docx 文档。')
  }
}

async function convertDocument(base64) {
  if (base64.length > 32 * MiB) throw new WordProblem('Word 文件大于 24 MiB。')
  let declared = 0
  let count = 0
  const seen = new Set()
  const files = unzipSync(Uint8Array.from(atob(base64), char => char.charCodeAt(0)), {
    filter({ name, originalSize }) {
      if (++count > 2048 || (declared += originalSize) > 72 * MiB) throw new WordProblem('Word 文件解压后的内容过大。')
      if (/^[\\/]|\\|(?:^|\/)(?:\.\.|__proto__|constructor)(?:\/|$)/.test(name) || seen.has(name)) {
        throw new WordProblem('Word 文件包结构无效。')
      }
      seen.add(name)
      return !name.endsWith('/')
    },
  })
  if (!files['[Content_Types].xml'] || !files['word/document.xml']) throw new WordProblem('不是可读取的 .docx 文件。')

  const parser = new DOMParser()
  const serializer = new XMLSerializer()
  const warnings = { formulas: 0, images: 0, tables: 0, other: 0 }
  const prefix = 'MOSEMATH' + crypto.getRandomValues(new Uint32Array(1))[0].toString(16) + 'X'
  const replacements = new Map()
  for (const name of ['word/document.xml', 'word/footnotes.xml', 'word/endnotes.xml']) {
    if (!files[name]) continue
    const doc = parser.parseFromString(strFromU8(files[name]), 'application/xml')
    if (doc.querySelector('parsererror')) throw new WordProblem('Word 正文格式无效。')
    preserveMath(doc, replacements, prefix, warnings)
    files[name] = strToU8(serializer.serializeToString(doc))
  }
  const images = []
  let imageBudget = 32 * MiB
  const archive = zipSync(files, { level: 0 })
  const converted = await mammoth.convertToHtml({ arrayBuffer: archive.buffer }, {
    externalFileAccess: false,
    includeEmbeddedStyleMap: false,
    convertImage: mammoth.images.imgElement(async image => {
      const extension = imageTypes[image.contentType]
      if (!extension || !imageBudget || images.length >= 200) {
        warnings.images++
        return { src: '' }
      }
      const data = await image.readAsBase64String()
      const bytes = data.length * 3 / 4
      if (bytes > 16 * MiB || bytes > imageBudget) {
        warnings.images++
        return { src: '' }
      }
      imageBudget -= bytes
      images.push({ extension, data })
      return { src: 'assets/image-' + images.length + '.' + extension }
    }),
  })
  warnings.other += converted.messages.length
  const html = document.createElement('template')
  html.innerHTML = converted.value
  const root = html.content
  const headings = new Map()
  for (const { node, id } of richHeadings(root)) {
    for (const anchor of node.querySelectorAll('a[id]')) headings.set('#' + anchor.id, '#' + encodeURIComponent(id))
    if (node.id) headings.set('#' + node.id, '#' + encodeURIComponent(id))
  }
  const notes = new Map()
  for (const note of root.querySelectorAll('li[id^="footnote-"],li[id^="endnote-"]')) {
    for (const backlink of note.querySelectorAll('a[href^="#footnote-ref-"],a[href^="#endnote-ref-"]')) backlink.remove()
    const list = note.parentElement
    notes.set('#' + note.id, { label: 'word-' + (notes.size + 1), node: note })
    note.remove()
    if (!list.querySelector('li')) list.remove()
  }
  for (const link of root.querySelectorAll('a[href]')) {
    const href = link.getAttribute('href')
    if (headings.has(href)) link.setAttribute('href', headings.get(href))
    else if (!notes.has(href) && !/^(?:https?:\/\/|mailto:)/i.test(href)) link.removeAttribute('href')
  }

  const markdown = new Turndown({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-', emDelimiter: '*' })
  markdown.addRule('wordListItem', {
    filter: 'li',
    replacement: (content, node) => {
      const list = node.parentElement
      const prefix = list.nodeName === 'OL'
        ? ((Number(list.getAttribute('start')) || 1) + Array.from(list.children).indexOf(node)) + '. ' : '- '
      const lines = content.replace(/^\n+|\n+$/g, '').replace(/\n/g, '\n' + ' '.repeat(prefix.length))
      return prefix + lines + (node.nextElementSibling ? '\n' : '')
    },
  })
  markdown.addRule('wordNote', {
    filter: node => node.nodeName === 'A' && notes.has(node.getAttribute('href')),
    replacement: (_, node) => '[^' + notes.get(node.getAttribute('href')).label + ']',
  })
  markdown.addRule('wordTask', {
    filter: node => node.nodeName === 'P' && /^(?:☒|☑|☐|□)\s+/.test(node.textContent),
    replacement: content => '\n\n' + content.replace(/^(☒|☑|☐|□)\s+/, (_, mark) => mark === '☒' || mark === '☑' ? '- [x] ' : '- [ ] ') + '\n\n',
  })
  markdown.addRule('wordImage', {
    filter: 'img',
    replacement: (_, node) => {
      const label = (node.getAttribute('alt') || '').replace(/[\r\n]+/g, ' ').replace(/[\[\]\\]/g, '\\$&')
      const src = node.getAttribute('src')
      return /^assets\/image-\d+\.[a-z]+$/.test(src || '') ? '![' + label + '](' + src + ')' : '［图片未导入：' + (label || '未命名') + '］'
    },
  })
  markdown.addRule('wordStrike', { filter: ['s', 'del', 'strike'], replacement: content => '~~' + content + '~~' })
  markdown.addRule('wordTable', {
    filter: 'table',
    replacement: (_, node) => {
      const rows = Array.from(node.rows)
      const width = rows[0]?.cells.length
      if (!width) return ''
      if (node.querySelector('[rowspan],[colspan],table') || rows.some(row => row.cells.length !== width)) {
        warnings.tables++
        return '\n\n' + node.outerHTML + '\n\n'
      }
      const values = rows.map(row => Array.from(row.cells).map(cell => markdown.turndown(cell).trim()
        .replace(/\s*\n+\s*/g, ' ').replace(/(?<!\\)\|/g, '\\|')))
      values.splice(1, 0, Array(width).fill('---'))
      return '\n\n' + values.map(row => '| ' + row.join(' | ') + ' |').join('\n') + '\n\n'
    },
  })
  let text = markdown.turndown(root).replace(/(^- \[[x ]\] .+)\n\n(?=- \[[x ]\] )/gm, '$1\n')
  for (const { label, node } of notes.values()) {
    text += '\n\n[^' + label + ']: ' + markdown.turndown(node).trim().replace(/\n/g, '\n    ')
  }
  text = text.replace(new RegExp(prefix + '\\d+X', 'g'), key => replacements.get(key) ?? key)
  return { text: text.replace(/\n{3,}/g, '\n\n').trim() + '\n', images, warnings }
}
