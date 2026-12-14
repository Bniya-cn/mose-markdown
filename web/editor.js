import { Editor } from '@tiptap/core'
import { StarterKit } from '@tiptap/starter-kit'
import { Markdown } from '@tiptap/markdown'
import { TableKit } from '@tiptap/extension-table'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Image } from '@tiptap/extension-image'
import { BlockMath, InlineMath, RenderedCode, insertMath } from './rich-blocks.js'
import { AlertBlock, Highlight, ScriptLiteral, Subscript, Superscript } from './compat-markdown.js'
import { InlineReference, MixedSource, RetainedBlock, markdownLexer, projectMixed, syncFootnotes, writeMixed } from './mixed-markdown.js'
import { setupFolderPanel } from './folder-panel.js'
import { FindMarks, setupFind } from './find-panel.js'
import { snapshotForExport } from './export-snapshot.js'
import { packWord } from './export-word.js'
import { convertWord } from './import-word.js'
import { setupRecovery } from './recovery.js'
import { setupHistory } from './history-panel.js'
import { DocumentTOC, findHeading, renderDocumentTOCs, richHeadings, sourceHeadings } from './document-links.js'
import { setupAppearance } from './appearance.js'
import { setupImageInsertion } from './attachments.js'

const byId = (id) => document.getElementById(id)
const workspace = byId('scroll')
const source = byId('markdown')
const documentZoom = byId('document-zoom')
const outline = byId('outline')
const tools = [...document.querySelectorAll('[data-format]')]
const native = window.moseNative ?? window.webkit?.messageHandlers?.documentBridge
const macKeys = window.moseNative ? window.moseNative.platform === 'darwin' : !!native || /Mac/.test(navigator.platform)
let markdown = ''
let savedText = ''
let mode = 'rich'
let guarded = false
let reading = false
let renderedText = null
let preparedText = null
let projection = null
let guardNotice
let outlineFrame
let activeOutline = -1
let linkNoticeTimer
let pendingHeadingFragment
let findTools
const folders = setupFolderPanel({ native })
const recovery = setupRecovery(native)
const history = setupHistory(native, () => markdown)
const appearance = setupAppearance(native)

const LocalImage = Image.extend({
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('figure')
      const label = document.createElement('figcaption')
      const img = document.createElement('img')
      const path = node.attrs.src || ''
      dom.contentEditable = 'false'
      img.alt = node.attrs.alt || ''
      const unavailable = () => {
        img.remove()
        dom.dataset.unavailable = ''
        label.textContent = (img.alt ? img.alt + ' · ' : '') + '图片未加载'
      }
      dom.append(img, label)
      label.textContent = img.alt
      if (native && path && !/^(?:[a-z][a-z\d+.-]*:|[/\\])/i.test(path)) {
        img.addEventListener('error', unavailable, { once: true })
        img.src = 'moshu-image://' + (native.imageHost || 'local') + '/' + encodeURIComponent(path)
      } else {
        unavailable()
      }
      return { dom }
    }
  },
})

function editorExtensions() {
  return [
    StarterKit.configure({ link: { openOnClick: false, autolink: false }, underline: false, codeBlock: false }),
    InlineMath, BlockMath, RenderedCode, InlineReference, RetainedBlock, FindMarks,
    AlertBlock, Highlight, Subscript, Superscript, ScriptLiteral, DocumentTOC,
    MixedSource.configure({ onBlocked() {
      if (!projection) return
      const notice = byId('preserve')
      notice.textContent = '这次修改会移动或删除保留段。请切换到源码模式修改。'
      notice.hidden = false
      clearTimeout(guardNotice)
      guardNotice = setTimeout(() => { notice.hidden = !guarded }, 4400)
    } }),
    Markdown.configure({ marked: markdownLexer(), markedOptions: { gfm: true } }),
    TableKit.configure({ table: { resizable: false, renderWrapper: true } }),
    TaskList, TaskItem.configure({ nested: true }), LocalImage,
  ]
}

const editor = new Editor({
  element: byId('editor'),
  extensions: editorExtensions(),
  content: '',
  contentType: 'markdown',
  editorProps: {
    attributes: { class: 'mose-document', role: 'textbox', 'aria-label': '可视 Markdown 正文', 'aria-multiline': 'true' },
    handleDOMEvents: {
      // Keep rich pastes inside the supported Markdown schema.
      paste(view, event) {
        if (!editor.isEditable || editor.isActive('codeBlock') || event.shiftKey) return false
        const text = event.clipboardData?.getData('text/plain')
        if (!text || !/[\n*_#`~>\[=^]/.test(text) || event.clipboardData.types.includes('text/html')) return false
        const parsed = editor.markdown.parse(text)
        if (!parsed?.content?.length || parsed.content.some(block => block.type === 'moseRetained')
            || normalized(text) !== normalized(editor.markdown.serialize(parsed))) return false
        event.preventDefault()
        return editor.commands.insertContent(text, { contentType: 'markdown' })
      },
    },
  },
  onUpdate() {
    if (mode !== 'rich' || guarded || reading) return
    syncFootnotes(editor.view.dom)
    const result = projection ? writeMixed(editor, projection) : editor.getMarkdown()
    if (result !== renderedText) {
      renderedText = result
      preparedText = projection ? result : result ? result.replace(/\n*$/, '\n') : ''
      updateText(preparedText)
    }
  },
  onSelectionUpdate() { formatState() },
  onTransaction({ editor: instance }) { formatState(instance) },
})

function normalized(text) {
  // Ignore line spacing at EOF. Keep significant trailing spaces intact.
  return text.replace(/\n+$/, '')
}

function comparableMarkdown(text) {
  const lines = normalized(text).split('\n')
  const result = []
  let fence = null
  const row = /^\|(?:[^|\\]*\|)+[ \t]*$/
  const divider = /^\|(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*$/
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const marker = line.match(/^ {0,3}(\x60{3,}|~{3,})(.*)$/)
    if (marker) {
      if (!fence) fence = marker[1]
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null
      result.push(line)
    } else if (fence) {
      result.push(line)
    } else if (row.test(line) && divider.test(lines[i + 1] || '')) {
      while (result.at(-1) === '') result.pop()
      if (result.length) result.push('')
      const cells = (value) => value.trimEnd().split('|').map(cell => cell.trim()).join('|')
      result.push(cells(line), cells(lines[++i]).replace(/-{3,}/g, '---'))
      while (row.test(lines[i + 1] || '')) result.push(cells(lines[++i]))
    } else {
      result.push(line.replace(/^( {0,3})[+*] (?=\S)/, '$1- '))
    }
  }
  return result.join('\n')
}

function prepareRich(text) {
  const manager = editor.markdown
  const content = manager.parse(text)
  const canonical = manager.serialize(content)
  const differs = comparableMarkdown(text) !== comparableMarkdown(canonical)
  const retainsBlocks = content.content?.some(block => block.type === 'moseRetained')
  clearTimeout(guardNotice)
  const codeTable = content.content?.some(block => block.type === 'table') && /^\|.*\x60/m.test(text)
  projection = (differs || retainsBlocks || codeTable) ? projectMixed(editor, text, comparableMarkdown) : null
  editor.chain().setMeta('mose-load', true).setMeta('addToHistory', false)
    .setContent(projection?.content || content, { emitUpdate: false }).run()
  syncFootnotes(editor.view.dom)
  renderedText = projection ? writeMixed(editor, projection) : editor.getMarkdown()
  guarded = projection ? renderedText !== text : (differs || retainsBlocks)
  editor.setEditable(!guarded && !reading, false)
  preparedText = text
}

function updateText(text) {
  if (markdown === text) return
  markdown = text
  status()
  refreshOutline()
  native?.postMessage({ action: 'edit', text })
  findTools?.changed()
}

function status() {
  const dirty = markdown !== savedText
  byId('status-dot').toggleAttribute('data-dirty', dirty)
  byId('save-status').textContent = dirty ? '未保存' : '本地文档'
  const count = [...markdown].length
  byId('counts').textContent = count.toLocaleString('zh-CN') + ' 字符'
  editor.view.dom.classList.toggle('is-empty', editor.isEmpty)
  const retained = byId('retained-status')
  retained.hidden = !projection?.retained || guarded || mode !== 'rich'
  retained.textContent = projection ? '已保留 ' + projection.retained + ' 段源码' : ''
}

function formatState(instance = editor) {
  byId('insert-math').disabled = mode !== 'rich' || guarded || reading
  byId('insert-image').disabled = reading || (mode === 'rich' && guarded)
  for (const button of tools) {
    button.disabled = mode !== 'rich' || guarded || reading
    if (button.hasAttribute('aria-pressed')) {
      const name = button.dataset.format
      button.setAttribute('aria-pressed', String(name === 'heading'
        ? instance.isActive('heading', { level: 2 }) : instance.isActive(name)))
    }
  }
}

function apply(command) {
  if (mode !== 'rich' || guarded || reading) return
  const chain = editor.chain().focus()
  switch (command) {
    case 'heading': chain.toggleHeading({ level: 2 }).run(); break
    case 'bold': chain.toggleBold().run(); break
    case 'italic': chain.toggleItalic().run(); break
    case 'bulletList': chain.toggleBulletList().run(); break
    case 'taskList': chain.toggleTaskList().run(); break
    case 'codeBlock': chain.toggleCodeBlock().run(); break
    case 'table': chain.insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run(); break
    case 'addRow': chain.addRowAfter().run(); break
    case 'addColumn': chain.addColumnAfter().run(); break
    case 'deleteRow': chain.deleteRow().run(); break
    case 'deleteColumn': chain.deleteColumn().run(); break
    case 'deleteTable': chain.deleteTable().run(); break
    case 'undo': chain.undo().run(); break
    case 'redo': chain.redo().run(); break
  }
  formatState()
}

function changeMode(next, focus = true) {
  const scrollTop = workspace.scrollTop
  if (next === 'source') {
    if (source.value !== markdown) source.value = markdown
  } else if (mode === 'source' && preparedText !== markdown) {
    prepareRich(markdown)
  }
  mode = next
  byId('rich').hidden = mode !== 'rich'
  byId('source').hidden = mode !== 'source'
  byId('rich-mode').setAttribute('aria-pressed', String(mode === 'rich'))
  byId('source-mode').setAttribute('aria-pressed', String(mode === 'source'))
  const notice = byId('preserve')
  notice.hidden = !guarded
  notice.textContent = mode === 'source'
    ? '使用源码模式保留这份文档的原始写法。可视模式仅供预览。'
    : '当前为只读预览。请切回源码模式编辑，以免丢失原始写法。'
  activeOutline = -1
  formatState()
  refreshOutline()
  status()
  findTools?.modeChanged()
  if (focus) {
    if (mode === 'source') source.focus({ preventScroll: true })
    else if (!guarded) editor.view.focus()
    workspace.scrollTop = scrollTop
  }
}

function currentHeadings() {
  return mode === 'rich' ? richHeadings(editor.view.dom) : sourceHeadings(editor.markdown, markdown)
}

function jumpToHeading(heading) {
  if (heading.node) {
    heading.node.scrollIntoView({ block: 'start' })
  } else {
    source.focus({ preventScroll: true })
    source.setSelectionRange(heading.start, heading.end)
    const lineHeight = parseFloat(getComputedStyle(source).lineHeight)
    source.scrollTop = Math.max(0, markdown.slice(0, heading.start).split('\n').length - 3) * lineHeight
  }
}

function linkNotice(message = '') {
  const notice = byId('link-notice')
  clearTimeout(linkNoticeTimer)
  notice.hidden = !message
  notice.textContent = message
  if (message) linkNoticeTimer = setTimeout(() => { notice.hidden = true }, 5500)
}

function revealHeading(fragment) {
  pendingHeadingFragment = null
  if (!fragment) {
    workspace.scrollTop = 0
    source.scrollTop = 0
    return true
  }
  let decoded
  try { decoded = decodeURIComponent(fragment) }
  catch { linkNotice('链接中的标题编码无效。'); return false }
  const headings = currentHeadings()
  const heading = findHeading(headings, decoded)
  if (!heading) {
    linkNotice('找不到链接指向的标题：' + decoded)
    return false
  }
  linkNotice()
  activeOutline = headings.indexOf(heading)
  cancelAnimationFrame(outlineFrame)
  renderOutline(headings)
  jumpToHeading(heading)
  if (document.hidden) pendingHeadingFragment = fragment
  return true
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && pendingHeadingFragment) revealHeading(pendingHeadingFragment)
})

function refreshOutline() {
  cancelAnimationFrame(outlineFrame)
  outlineFrame = requestAnimationFrame(() => renderOutline(currentHeadings()))
}

function renderOutline(headings) {
  if (mode === 'rich') renderDocumentTOCs(editor.view.dom, headings)
  const shallow = Math.min(...headings.map(({ level }) => level))
  outline.replaceChildren(...headings.map((heading, index) => {
    const { level, text } = heading
    const button = document.createElement('button')
    button.className = 'outline-link'
    button.style.setProperty('--indent', Math.min(4, level - shallow))
    button.textContent = text || '未命名标题'
    button.title = button.textContent
    button.setAttribute('aria-current', String(index === activeOutline))
    button.addEventListener('click', () => {
      activeOutline = index
      outline.querySelector('[aria-current=true]')?.setAttribute('aria-current', 'false')
      button.setAttribute('aria-current', 'true')
      jumpToHeading(heading)
    })
    return button
  }))
  byId('outline-empty').hidden = !!headings.length
  byId('outline-count').textContent = headings.length || ''
}

function revealSourceIndex(start, end) {
  source.setSelectionRange(start, end)
  const line = source.value.slice(0, start).split('\n').length
  const height = parseFloat(getComputedStyle(source).lineHeight)
  const top = (line - 1) * height
  if (top < source.scrollTop || top + height > source.scrollTop + source.clientHeight) {
    source.scrollTop = Math.max(0, top - height * 3)
  }
}

findTools = setupFind({ editor, source, getMode: () => mode, inProjection: () => !!projection?.retained, revealSourceIndex })

function showFormatting(open) {
  byId('format').hidden = !open
  byId('format-toggle').setAttribute('aria-expanded', String(open))
}

function toggleFocus() {
  showFormatting(false)
  document.body.toggleAttribute('data-focus')
  if (mode === 'source') source.focus()
  else if (!guarded) editor.view.focus()
}

function toggleReading() {
  reading = !reading
  source.readOnly = reading
  editor.setEditable(!reading && !guarded, false)
  byId('read-mode').hidden = !reading
  formatState()
  findTools.modeChanged()
  showFormatting(false)
  if (reading) byId('read-mode').focus({ preventScroll: true })
  else if (mode === 'source') source.focus({ preventScroll: true })
  else if (!guarded) editor.view.focus()
  return reading
}

editor.view.dom.addEventListener('mose:retained-source', event => {
  if (!projection) { changeMode('source'); return }
  const range = { position: event.detail }
  writeMixed(editor, projection, range)
  if (range.start === undefined) return
  changeMode('source')
  source.setSelectionRange(range.start, range.end)
  const lineHeight = parseFloat(getComputedStyle(source).lineHeight)
  source.scrollTop = Math.max(0, markdown.slice(0, range.start).split('\n').length - 3) * lineHeight
})
byId('outline-toggle').onclick = folders.toggle
byId('format-toggle').onclick = () => showFormatting(byId('format').hidden)
byId('format-toggle').onmousedown = event => event.preventDefault()
byId('insert-math').onmousedown = event => event.preventDefault()
byId('insert-math').onclick = () => { showFormatting(false); insertMath(editor) }
const attachments = setupImageInsertion({ native, editor, source, mode: () => mode, text: () => markdown,
  writable: () => !reading && (mode === 'source' || editor.isEditable), notice: linkNotice })
byId('insert-image').onmousedown = event => event.preventDefault()
byId('insert-image').onclick = () => { showFormatting(false); attachments.pick() }
byId('focus-toggle').onclick = toggleFocus
byId('read-toggle').onclick = toggleReading
byId('read-mode').onclick = toggleReading
byId('appearance-toggle').onclick = () => { showFormatting(false); appearance.open() }
byId('raster-cancel').onclick = () => byId('raster-dialog').close()
byId('line-cancel').onclick = () => byId('line-dialog').close()
byId('line-form').onsubmit = event => {
  event.preventDefault()
  const input = byId('line-number')
  const start = sourceLineStart(input.valueAsNumber)
  if (start < 0) {
    input.setAttribute('aria-invalid', 'true')
    byId('line-range').textContent = '请输入 1 到 ' + input.max + ' 之间的整数。'
    input.focus()
    return
  }
  byId('line-dialog').close()
  changeMode('source')
  revealSourceIndex(start, start)
}
byId('line-number').oninput = event => event.target.removeAttribute('aria-invalid')
documentZoom.onchange = () => applyDocumentZoom()
document.addEventListener('pointerdown', event => {
  if (!byId('format').contains(event.target) && !byId('format-toggle').contains(event.target)) showFormatting(false)
})
byId('rich-mode').onclick = () => changeMode('rich')
byId('source-mode').onclick = () => changeMode('source')
source.addEventListener('input', () => { if (!reading) updateText(source.value) })
for (const button of tools) {
  button.addEventListener('mousedown', (event) => event.preventDefault())
  button.addEventListener('click', () => apply(button.dataset.format))
}
for (const button of document.querySelectorAll('[data-native]')) {
  button.onclick = () => native?.postMessage({ action: button.dataset.native })
}
document.addEventListener('keydown', (event) => {
  if (event.isComposing || byId('diagram-dialog').open || byId('line-dialog').open) return
  if (event.key === 'F8' || (event.key === 'Escape' && document.body.hasAttribute('data-focus') && !byId('math-dialog').open)) {
    event.preventDefault()
    toggleFocus()
    return
  }
  if (event.key === 'F3' && findTools.visible) {
    event.preventDefault()
    findTools.next(event.shiftKey ? -1 : 1)
    return
  }
  if (!(macKeys ? event.metaKey : event.ctrlKey)) return
  const key = event.key.toLowerCase()
  if (!native && ['+', '=', '-', '0'].includes(key)) {
    event.preventDefault()
    stepDocumentZoom(key === '0' ? 0 : key === '-' ? -1 : 1)
  } else if (key === 'f' && event.shiftKey) {
    event.preventDefault()
    folders.quickOpen('content')
  } else if (key === 'f') {
    event.preventDefault()
    findTools.open()
  } else if (key === 'g') {
    event.preventDefault()
    openLineJump()
  } else if (event.shiftKey && key === 'o') {
    event.preventDefault()
    folders.quickOpen()
  } else if (event.key === '/') {
    event.preventDefault()
    changeMode(mode === 'rich' ? 'source' : 'rich')
  } else if (event.shiftKey && event.key.toLowerCase() === 'l') {
    event.preventDefault()
    folders.toggle()
  }
})
document.addEventListener('click', (event) => {
  const anchor = event.target instanceof Element && event.target.closest('a')
  if (!anchor) return
  event.preventDefault()
  const href = anchor.getAttribute('href')
  if (!href || !editor.view.dom.contains(anchor)) return
  if (anchor.matches('[data-footnote] > a,.footnote-back') && href.startsWith('#mose-note-')) {
    const target = editor.view.dom.querySelector(href)
    if (!target) return
    if (target instanceof HTMLDetailsElement) {
      target.open = true
      target.querySelector('.footnote-back').setAttribute('href', '#' + anchor.id)
      target.querySelector('summary').focus({ preventScroll: true })
    } else {
      target.focus({ preventScroll: true })
    }
    target.scrollIntoView({ block: 'center' })
    return
  }
  if (!event.isTrusted || (!(macKeys ? event.metaKey : event.ctrlKey) && event.detail !== 0 && !anchor.closest('.mose-toc'))) return
  const destination = href.trim()
  if (destination.startsWith('#')) {
    revealHeading(destination.slice(1))
  } else if (/^(?:https?:\/\/|mailto:)/i.test(destination)) {
    native?.postMessage({ action: 'openReferenceURL', url: destination })
  } else if (!/^(?:[a-z][a-z\d+.-]*:|[/\\])/i.test(destination)) {
    const hash = destination.indexOf('#')
    const path = hash < 0 ? destination : destination.slice(0, hash)
    const fragment = hash < 0 ? '' : destination.slice(hash + 1)
    if (native) native.postMessage({ action: 'openLinkedMarkdown', path, fragment })
    else linkNotice('请从墨色桌面应用打开本地文档链接。')
  } else {
    linkNotice('本地文档链接需要使用相对路径。')
  }
})

async function exportSnapshot(interchange = false) {
  const title = byId('filename').textContent.replace(/\.(?:md|markdown|mdown|mkd)$/i, '')
  const take = async element => ({
    ...await snapshotForExport(element, title, interchange),
    appearanceCSS: interchange ? '' : appearance.exportCSS(),
  })
  if (preparedText === markdown && !guarded) return take(editor.view.dom)
  const stage = document.createElement('div')
  stage.className = 'export-stage'
  stage.setAttribute('aria-hidden', 'true')
  document.body.append(stage)
  const draft = new Editor({ element: stage, extensions: editorExtensions(), editable: false })
  try {
    const manager = draft.markdown
    const parsed = manager.parse(markdown)
    const loss = comparableMarkdown(markdown) !== comparableMarkdown(manager.serialize(parsed))
    const retained = parsed.content?.some(block => block.type === 'moseRetained')
    const mixed = (loss || retained) ? projectMixed(draft, markdown, comparableMarkdown) : null
    if ((loss || retained) && !mixed) {
      const raw = document.createElement('pre')
      raw.textContent = markdown
      stage.replaceChildren(raw)
      return await take(stage)
    }
    draft.chain().setMeta('mose-load', true).setContent(mixed?.content || parsed, { emitUpdate: false }).run()
    syncFootnotes(draft.view.dom)
    return await take(draft.view.dom)
  } finally {
    draft.destroy()
    stage.remove()
  }
}

function sourceLineStart(line) {
  if (!Number.isInteger(line) || line < 1) return -1
  let start = 0
  for (let i = 1; i < line; i++) {
    start = markdown.indexOf('\n', start) + 1
    if (!start) return -1
  }
  return start
}

function openLineJump() {
  const dialog = byId('line-dialog')
  if (document.querySelector('dialog[open]')) return
  const input = byId('line-number')
  const lines = markdown.split('\n').length
  input.max = String(lines)
  input.removeAttribute('aria-invalid')
  input.value = String(mode === 'source' ? source.value.slice(0, source.selectionStart).split('\n').length : 1)
  byId('line-range').textContent = '当前文档共 ' + lines + ' 行。'
  dialog.showModal()
  input.select()
}

function applyDocumentZoom() {
  const progress = workspace.scrollTop / Math.max(1, workspace.scrollHeight - workspace.clientHeight)
  workspace.style.setProperty('--mose-document-zoom', Number(documentZoom.value) / 100)
  workspace.scrollTop = progress * Math.max(0, workspace.scrollHeight - workspace.clientHeight)
}

function stepDocumentZoom(step) {
  if (!step) documentZoom.value = '100'
  else documentZoom.selectedIndex = Math.min(documentZoom.length - 1, Math.max(0, documentZoom.selectedIndex + step))
  applyDocumentZoom()
}

function revealWorkspaceMatch(line, column, match) {
  if (!Number.isInteger(column) || column < 0) return false
  const lineStart = sourceLineStart(line)
  if (lineStart < 0) return false
  const lineEnd = markdown.indexOf('\n', lineStart)
  const row = markdown.slice(lineStart, lineEnd < 0 ? markdown.length : lineEnd)
  const found = typeof match === 'string' && match && row.slice(column, column + match.length) === match
  const start = lineStart + (found ? column : 0)
  changeMode('source')
  revealSourceIndex(start, start + (found ? match.length : 0))
  if (!found) {
    byId('preserve').textContent = '这行已变化，已定位到行首。重新搜索可更新位置。'
    byId('preserve').hidden = false
  }
  return Boolean(found)
}

window.moshu = {
  load(text, name) {
    attachments.reset()
    pendingHeadingFragment = null
    linkNotice()
    markdown = savedText = text
    byId('filename').textContent = name
    prepareRich(text)
    mode = 'rich'
    changeMode(guarded ? 'source' : 'rich', false)
    workspace.scrollTop = 0
    return { mode, guarded, retained: projection?.retained ?? 0 }
  },
  committed(text, name) {
    savedText = text
    byId('filename').textContent = name
    status()
  },
  text: () => markdown,
  mode: () => changeMode(mode === 'rich' ? 'source' : 'rich'),
  outline: folders.toggle,
  quickOpen: folders.quickOpen,
  workspaceLoad: folders.load,
  workspaceSearchResults: folders.searchResults,
  workspaceContentSearch: () => folders.quickOpen('content'),
  workspaceRevealMatch: revealWorkspaceMatch,
  revealHeading,
  linkNotice,
  workspaceLoading: folders.loading,
  workspaceProblem: folders.problem,
  workspaceCurrent: folders.current,
  findOpen: findTools.open,
  lineJump: openLineJump,
  imagePick: attachments.pick,
  imageComplete: attachments.complete,
  documentZoom: stepDocumentZoom,
  exportSnapshot,
  rasterWidth() {
    const dialog = byId('raster-dialog')
    if (dialog.open) return Promise.resolve(null)
    const field = byId('raster-width')
    field.value = '820'
    dialog.returnValue = ''
    return new Promise(resolve => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'continue' ? field.valueAsNumber : null), { once: true })
      dialog.showModal()
      field.select()
    })
  },
  exportWord: packWord,
  importWord: convertWord,
  recoveryLoad: recovery.load,
  recoveryProblem: recovery.problem,
  historyLoad: history.load,
  historyPreview: history.preview,
  historyProblem: history.problem,
  focus: toggleFocus,
  reading: toggleReading,
  appearanceOpen: appearance.open,
  appearanceLoad: appearance.set,
  appearanceImport: appearance.imported,
  appearanceError: appearance.error,
  format: apply,
  history(redo) {
    if (reading) return
    if (mode === 'source') {
      if (document.activeElement !== source) source.focus()
      document.execCommand(redo ? 'redo' : 'undo')
    } else {
      apply(redo ? 'redo' : 'undo')
    }
  },
}
document.body.classList.toggle('native', !!native)
if (!macKeys) {
  for (const control of document.querySelectorAll('[title*="⌘"]')) control.title = control.title.replaceAll('⇧⌘', 'Ctrl+Shift+').replaceAll('⌘', 'Ctrl+')
}
window.moshu.load('', '未命名.md')
native?.postMessage({ action: 'ready' })
