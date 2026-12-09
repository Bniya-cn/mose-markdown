import { findHeading, renderDocumentTOCs, richHeadings } from './document-links.js'

export async function snapshotForExport(element, title, interchange = false) {
  const deadline = performance.now() + 4500
  while (element.querySelector('[data-render-pending]') && performance.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 40))
  }
  const content = element.cloneNode(true)
  for (const node of content.querySelectorAll('.mose-find-hit')) {
    if (node.classList.contains('mose-find-position')) node.remove()
    else node.classList.remove('mose-find-hit', 'mose-find-current')
  }
  for (const node of content.querySelectorAll('[data-render-pending],.diagram-error')) {
    const fence = node.closest('.rendered-fence')
    if (fence) fence.querySelector('pre')?.removeAttribute('hidden')
  }
  for (const node of content.querySelectorAll('button')) {
    if (node.closest('.mose-math')) {
      const math = document.createElement('span')
      math.replaceChildren(...node.childNodes)
      node.replaceWith(math)
    } else node.remove()
  }
  for (const block of content.querySelectorAll('details.retained-markdown')) block.open = true
  for (const box of content.querySelectorAll('input[type=checkbox]')) {
    box.disabled = true
    box.toggleAttribute('checked', box.checked)
  }
  for (const node of content.querySelectorAll('[contenteditable],[tabindex]')) {
    node.removeAttribute('contenteditable')
    node.removeAttribute('tabindex')
  }
  const headings = richHeadings(content)
  for (const { node, id } of headings) node.id = id
  renderDocumentTOCs(content, headings)
  for (const anchor of content.querySelectorAll('a[href]')) {
    const raw = anchor.getAttribute('href').trim()
    if (/^[a-z][a-z\d+.-]*:/i.test(raw) && !/^(?:https?:|mailto:)/i.test(raw)) anchor.removeAttribute('href')
    else if (raw.startsWith('#') && !anchor.matches('[data-footnote] > a,.footnote-back')) {
      try {
        const heading = findHeading(headings, decodeURIComponent(raw.slice(1)))
        if (heading) anchor.setAttribute('href', '#' + encodeURIComponent(heading.id))
      } catch { /* Keep the source destination if its fragment cannot be decoded. */ }
    }
  }
  const assets = []
  for (const image of content.querySelectorAll('img[src]')) {
    const url = image.getAttribute('src')
    const local = /^moshu-image:\/\/[^/]+\/(.+)$/i.exec(url)
    if (local) {
      image.setAttribute('src', 'mose-asset:' + assets.length)
      assets.push(local[1])
    } else image.removeAttribute('src')
  }
  if (interchange) {
    for (const katex of content.querySelectorAll('.katex')) {
      const math = katex.querySelector('math')
      if (math) {
        const annotation = math.querySelector('annotation[encoding="application/x-tex"]')
        if (/\\(?:ce|pu)\s*\{/.test(annotation?.textContent || '')) annotation.remove()
        katex.replaceWith(math)
      }
    }
    for (const fence of content.querySelectorAll('.rendered-fence')) {
      const diagram = fence.querySelector('.diagram-preview svg')
      if (!diagram) continue
      diagram.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
      const source = new Image()
      source.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(diagram.outerHTML)
      try {
        await source.decode()
        if (!source.naturalWidth || !source.naturalHeight) throw new Error('Missing diagram dimensions')
        const scale = Math.min(2, 1600 / source.naturalWidth, 1500 / source.naturalHeight)
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(source.naturalWidth * scale))
        canvas.height = Math.max(1, Math.round(source.naturalHeight * scale))
        canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height)
        const file = document.createElement('img')
        file.alt = diagram.getAttribute('aria-label') || diagram.querySelector('title')?.textContent || '流程图'
        file.src = canvas.toDataURL('image/png')
        fence.replaceWith(file)
      } catch { fence.querySelector('pre')?.removeAttribute('hidden') }
    }
  }
  const safeTitle = document.createElement('span')
  safeTitle.textContent = title
  return { title: safeTitle.innerHTML, body: content.innerHTML, assets }
}

