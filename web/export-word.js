import {
  AlignmentType, Bookmark, BorderStyle, Document, ExternalHyperlink, FootnoteReferenceRun, HeadingLevel,
  ImageRun, InternalHyperlink, LevelFormat, Math as WordMath, MathFraction, MathRadical, MathRun,
  MathSubScript, MathSubSuperScript, MathSuperScript, Packer, Paragraph, Table, TableCell, TableRow, TextRun,
  WidthType,
} from 'docx'

const green = '315D50'
const bodyFont = { ascii: 'Calibri', hAnsi: 'Calibri', eastAsia: 'Microsoft YaHei' }
const codeFont = { ascii: 'Consolas', hAnsi: 'Consolas', eastAsia: 'Microsoft YaHei' }

function mathComponents(node) {
  const child = i => mathComponents(node.children[i])
  switch (node.localName) {
    case 'math': case 'semantics': case 'mrow': case 'mstyle': case 'mpadded':
      return Array.from(node.children).flatMap(mathComponents)
    case 'annotation': case 'mphantom':
      return []
    case 'mi': case 'mn': case 'mo': case 'mtext': case 'ms':
      return [new MathRun(node.textContent)]
    case 'mspace':
      return [new MathRun(' ')]
    case 'mfrac':
      return [new MathFraction({ numerator: child(0), denominator: child(1) })]
    case 'msqrt':
      return [new MathRadical({ children: Array.from(node.children).flatMap(mathComponents) })]
    case 'mroot':
      return [new MathRadical({ children: child(0), degree: child(1) })]
    case 'msub':
      return [new MathSubScript({ children: child(0), subScript: child(1) })]
    case 'msup':
      return [new MathSuperScript({ children: child(0), superScript: child(1) })]
    case 'msubsup':
      return [new MathSubSuperScript({ children: child(0), subScript: child(1), superScript: child(2) })]
    default:
      throw new Error('Unsupported Office Math element: ' + node.localName)
  }
}

function wordMath(math) {
  try {
    return new WordMath({ children: mathComponents(math) })
  } catch {
    const original = math.querySelector('annotation[encoding="application/x-tex"]')?.textContent
    return new TextRun({ text: original || math.textContent, font: codeFont })
  }
}

async function picture(source, label, svg = false) {
  if (!source) return new TextRun('［' + label + '未嵌入］')
  try {
    const image = new Image()
    image.src = source
    await image.decode()
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('Missing image dimensions')
    const fit = Math.min(1, 610 / image.naturalWidth, 690 / image.naturalHeight)
    const width = Math.max(1, Math.round(image.naturalWidth * fit))
    const height = Math.max(1, Math.round(image.naturalHeight * fit))
    const density = svg ? 2 : Math.min(2, image.naturalWidth / width)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * density))
    canvas.height = Math.max(1, Math.round(height * density))
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
    if (!png) throw new Error('Cannot encode image')
    return new ImageRun({ type: 'png', data: new Uint8Array(await png.arrayBuffer()),
      transformation: { width, height }, altText: { name: label, title: label, description: label } })
  } catch {
    return new TextRun('［' + label + '未嵌入］')
  }
}

export async function packWord(snapshot, assets) {
  const parser = new DOMParser()
  const content = parser.parseFromString(snapshot.body, 'text/html').body
  const title = parser.parseFromString(snapshot.title, 'text/html').body.textContent
  const anchors = new Map(Array.from(content.querySelectorAll('h1[id],h2[id],h3[id],h4[id],h5[id],h6[id]'),
    (heading, i) => [heading.id, 'MoseHeading' + (i + 1)]))
  const notes = new Map()
  for (const note of content.querySelectorAll('details[data-footnote][id^="mose-note-"]')) {
    const id = Number(note.id.slice('mose-note-'.length))
    const body = note.querySelector('.footnote-body')
    if (Number.isInteger(id) && id > 0 && body) notes.set(note.id, { id, body })
  }
  const numbering = []

  async function inline(nodes, options = {}) {
    const out = []
    for (const node of nodes) {
      if (node.nodeType === 3) {
        out.push(new TextRun({ text: node.textContent.replace(/[\r\n\t]+/g, ' '), ...options }))
        continue
      }
      if (node.nodeType !== 1) continue
      if (node.matches('.ProseMirror-separator,.ProseMirror-trailingBreak')) continue
      const tag = node.localName
      if (tag === 'br') { out.push(new TextRun({ break: 1 })); continue }
      if (tag === 'input') continue
      if (node.classList.contains('katex')) {
        const math = node.querySelector('math')
        if (math) out.push(wordMath(math))
        continue
      }
      if (node.matches('sup[data-footnote]')) {
        const note = notes.get(node.querySelector('a')?.getAttribute('href')?.slice(1))
        if (note) { out.push(new FootnoteReferenceRun(note.id)); continue }
      }
      if (tag === 'img') {
        const src = /^mose-asset:(\d+)$/.exec(node.getAttribute('src') || '')
        out.push(await picture(src && assets[Number(src[1])], node.getAttribute('alt') || '图片'))
        continue
      }
      if (tag === 'a') {
        const href = node.getAttribute('href') || ''
        let bookmark
        if (href.startsWith('#')) {
          try { bookmark = anchors.get(decodeURIComponent(href.slice(1))) } catch { /* Keep the link label. */ }
        }
        if (bookmark || /^(https?:\/\/|mailto:)/i.test(href)) {
          const children = await inline(node.childNodes, { ...options, underline: {}, color: green })
          out.push(bookmark ? new InternalHyperlink({ anchor: bookmark, children }) : new ExternalHyperlink({ link: href, children }))
          continue
        }
      }
      const style = tag === 'strong' || tag === 'b' ? { bold: true }
        : tag === 'em' || tag === 'i' ? { italics: true }
        : tag === 'del' || tag === 's' ? { strike: true }
        : tag === 'code' ? { font: codeFont, color: green }
        : tag === 'mark' ? { highlight: 'yellow' }
        : tag === 'sup' ? { superScript: true }
        : tag === 'sub' ? { subScript: true } : {}
      out.push(...await inline(node.childNodes, { ...options, ...style }))
    }
    return out
  }

  async function blocks(nodes, depth = 0) {
    const out = []
    for (const node of nodes) {
      if (node.nodeType !== 1) {
        if (node.nodeType === 3 && node.textContent.trim()) out.push(new Paragraph(node.textContent.trim()))
        continue
      }
      const tag = node.localName
      const svg = node.classList.contains('rendered-fence') && node.querySelector('.diagram-preview svg')
      if (svg) {
        const label = svg.getAttribute('aria-label') || '图表'
        const vector = svg.cloneNode(true)
        const bounds = vector.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number)
        if (bounds?.[2] > 0 && bounds?.[3] > 0) {
          vector.setAttribute('width', bounds[2])
          vector.setAttribute('height', bounds[3])
        }
        vector.removeAttribute('style')
        const encoded = encodeURIComponent(new XMLSerializer().serializeToString(vector))
        const drawing = await picture('data:image/svg+xml;charset=utf-8,' + encoded, label, true)
        out.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [drawing] }))
      } else if (/^h[1-6]$/.test(tag)) {
        const children = await inline(node.childNodes)
        const id = anchors.get(node.id)
        out.push(new Paragraph({ heading: HeadingLevel['HEADING_' + tag[1]],
          children: id ? [new Bookmark({ id, children })] : children }))
      } else if (tag === 'pre') {
        const children = node.textContent.split('\n').map((line, i) => new TextRun({ text: line, font: codeFont, size: 19, break: i ? 1 : 0 }))
        out.push(new Paragraph({ shading: { fill: 'F3F5F4' }, keepLines: false, children }))
      } else if (tag === 'ol' || tag === 'ul') {
        const tasks = node.getAttribute('data-type') === 'taskList'
        const reference = 'moseList' + numbering.length
        const left = 420 + depth * 350
        const level = Math.min(depth, 8)
        if (!tasks) {
          numbering.push({ reference, levels: Array.from({ length: level + 1 }, (_, i) => ({
            level: i, start: i === level ? Number(node.getAttribute('start')) || 1 : 1,
            format: tag === 'ol' ? LevelFormat.DECIMAL : LevelFormat.BULLET, text: tag === 'ol' ? '%' + (i + 1) + '.' : '•',
            style: { paragraph: { indent: { left: 420 + i * 350, hanging: 250 } } },
          })) })
        }
        for (const item of node.children) {
          const checkbox = item.querySelector(':scope > label input[type="checkbox"]')
          const children = tasks && item.querySelector(':scope > div') ? item.querySelector(':scope > div').childNodes : item.childNodes
          const pieces = Array.from(children).filter(part => part.nodeType === 1 || part.textContent.trim())
          const first = pieces[0]?.localName === 'p' ? pieces.shift() : null
          const leading = []
          while (!first && pieces.length && !['p', 'ol', 'ul', 'pre', 'blockquote', 'table'].includes(pieces[0].localName)) leading.push(pieces.shift())
          const runs = await inline(first?.childNodes || leading)
          if (tasks) runs.unshift(new TextRun(checkbox?.hasAttribute('checked') ? '☒  ' : '☐  '))
          out.push(new Paragraph({ children: runs, ...(tasks ? { indent: { left } } : { numbering: { reference, level } }) }))
          out.push(...await blocks(pieces, depth + 1))
        }
      } else if (tag === 'table') {
        const rows = []
        for (const row of node.rows) {
          const cells = []
          for (const cell of row.cells) {
            const paragraphs = []
            const alignment = { left: AlignmentType.LEFT, center: AlignmentType.CENTER, right: AlignmentType.RIGHT }[
              cell.style.textAlign || cell.getAttribute('align')]
            for (const p of cell.children.length ? cell.children : [cell]) {
              paragraphs.push(new Paragraph({ alignment, children: await inline(p.childNodes, { bold: cell.localName === 'th' }) }))
            }
            cells.push(new TableCell({ children: paragraphs, ...(cell.localName === 'th' ? { shading: { fill: 'E5EFEA' } } : {}) }))
          }
          if (cells.length) rows.push(new TableRow({ children: cells, tableHeader: Array.from(row.cells).every(cell => cell.localName === 'th') }))
        }
        if (rows.length) out.push(new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE } }))
      } else if (tag === 'hr') {
        out.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'AABFB5' } } }))
      } else if (tag === 'details' && notes.has(node.id)) {
        continue
      } else if (node.classList.contains('mose-math-block') || node.querySelector(':scope > .diagram-preview > .katex-display')) {
        const math = node.querySelector('math')
        if (math) out.push(new Paragraph({ children: [wordMath(math)], alignment: AlignmentType.CENTER }))
        else out.push(...await blocks(node.children, depth))
      } else if (tag === 'figure') {
        const image = node.querySelector(':scope > img')
        const caption = node.querySelector(':scope > figcaption')
        const hasCaption = !!caption?.textContent.trim()
        if (image) out.push(new Paragraph({ alignment: AlignmentType.CENTER, keepNext: hasCaption, children: await inline([image]) }))
        if (hasCaption) out.push(new Paragraph({ alignment: AlignmentType.CENTER,
          children: await inline(caption.childNodes, { color: '565D59', size: 19 }) }))
      } else if (tag === 'p' || tag === 'summary' || tag === 'img' || tag === 'figcaption') {
        out.push(new Paragraph({ ...(depth ? { indent: { left: depth * 350 } } : {}),
          children: await inline(tag === 'img' ? [node] : node.childNodes) }))
      } else if (node.matches('nav.mose-toc')) {
        out.push(new Paragraph({ keepNext: true, children: [new TextRun({ text: '目录', bold: true })] }))
        for (const entry of node.querySelectorAll('li')) {
          out.push(new Paragraph({ indent: { left: Number(entry.style.getPropertyValue('--toc-indent')) * 240 },
            children: await inline(entry.childNodes) }))
        }
      } else if (tag === 'blockquote' || node.matches('aside.mose-alert')) {
        out.push(...await blocks(node.childNodes, depth + 1))
      } else {
        out.push(...await blocks(node.childNodes, depth))
      }
    }
    return out
  }

  const children = await blocks(content.childNodes)
  const footnotes = {}
  for (const { id, body } of notes.values()) {
    footnotes[id] = { children: [new Paragraph({ children: await inline(body.childNodes) })] }
  }
  const document = new Document({
    title, creator: '墨色', styles: { default: { document: { run: { font: bodyFont, size: 22 } } } },
    numbering: { config: numbering }, footnotes,
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 },
      margin: { top: 1080, right: 1080, bottom: 1080, left: 1080 } } },
      children: children.length ? children : [new Paragraph('')] }],
  })
  return Packer.toBase64String(document)
}
