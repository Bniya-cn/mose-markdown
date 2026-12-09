const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, session, shell } = require('electron')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { randomUUID } = require('node:crypto')
const { decode, encode, saveFile } = require('./document.cjs')
const { scanWorkspace, resolveWorkspaceFile, relativeToRoot, searchWorkspace, resolveLinkedMarkdown } = require('./workspace.cjs')
const { HistoryStore, singleLimit } = require('./history.cjs')
const { DraftStore } = require('./drafts.cjs')
const { createExportHTML, readDocumentImage, captureExportImage } = require('./export.cjs')
const { maxImage, maxBatch, maxCount, extensions, imageAttachment, readAttachment, writeAttachment, copyAttachments } = require('./attachments.cjs')
const conversion = require('./conversion.cjs')
const { readWord, saveWordImport } = require('./import.cjs')

const entry = path.join(__dirname, 'web', 'index.html')
const documents = new Map()
const imageHosts = new Map()
const filters = [{ name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd', 'txt'] }]
let drafts, history
let appearancePath, appearance = null, appearanceWrites = Promise.resolve()
protocol.registerSchemesAsPrivileged([{ scheme: 'moshu-image', privileges: { standard: true, secure: true } }])
app.setName('墨色')

const name = (model) => model.file ? path.basename(model.file) : model.restored ? '恢复副本 - ' + model.restored.name : '未命名.md'
const empty = () => decode(Buffer.alloc(0))
const current = () => documents.get(BrowserWindow.getFocusedWindow()?.webContents.id)
function report(model, error) {
  if (model && !model.win.isDestroyed()) {
    dialog.showMessageBox(model.win, { type: 'error', message: '操作没有完成', detail: String(error.message ?? error) })
  } else {
    dialog.showErrorBox('墨色', String(error.message ?? error))
  }
}
function task(model, action) {
  if (model?.busy) return
  if (model) model.busy = true
  Promise.resolve().then(action).catch(error => report(model, error)).finally(() => { if (model) model.busy = false })
}
function call(model, method, ...args) {
  return model.win.webContents.executeJavaScript('window.moshu.' + method + '(...' + JSON.stringify(args) + ')')
}
function title(model) {
  model.win.setTitle((model.text !== model.base.text ? '● ' : '') + name(model) + ' — 墨色')
}
async function listDrafts(model, reveal = false) {
  if (!model?.ready) return
  const active = new Set([...documents.values()].flatMap(doc => [doc.draftId, doc.restored?.id]))
  const entries = drafts.list().filter(item => !active.has(item.id))
    .map(({ id, name, updated }) => ({ id, name, updated }))
  await call(model, 'recoveryLoad', entries, reveal)
}

function checkpoint(model) {
  clearTimeout(model.draftTimer)
  model.draftTimer = null
  try {
    if (model.text === model.base.text) {
      if (model.draftWritten) drafts.remove(model.draftId)
      model.draftWritten = false
      return
    }
    drafts.write({
      id: model.draftId, name: model.file ? path.basename(model.file) : model.restored?.name || name(model),
      path: model.file || model.restored?.path || null, text: model.text, updated: Date.now(),
    })
    model.draftWritten = true
    if (model.restored) drafts.remove(model.restored.id, model.restored.updated)
  } catch {
    if (model.ready && !model.win.isDestroyed()) call(model, 'recoveryProblem', '无法写入本地草稿。请尽快保存文档。').catch(() => {})
  }
}
function scheduleDraft(model) {
  if (model.text === model.base.text) return checkpoint(model)
  if (!model.draftTimer) model.draftTimer = setTimeout(() => checkpoint(model), 500)
}
function clearDraft(model) {
  clearTimeout(model.draftTimer)
  model.draftTimer = null
  try {
    if (model.draftWritten) drafts.remove(model.draftId)
    if (model.restored) drafts.remove(model.restored.id, model.restored.updated)
    model.draftWritten = false
  } catch {
    if (model.ready && !model.win.isDestroyed()) call(model, 'recoveryProblem', '本地草稿暂未清理。').catch(() => {})
  }
}
function exportLabel(format) {
  if (format === 'docx') return 'Word（.docx）'
  const ext = format.toUpperCase()
  return format === 'png' || format === 'jpg' ? ext + ' 图片' : ext
}

async function exportDocument(model, format) {
  if (!model?.ready) return
  const raster = format === 'png' || format === 'jpg'
  const width = raster ? await call(model, 'rasterWidth') : 820
  if (raster && (!Number.isInteger(width) || width < 480 || width > 1600)) return
  const label = exportLabel(format)
  const output = await dialog.showSaveDialog(model.win, {
    title: '导出 ' + label, buttonLabel: '导出', nameFieldLabel: '文件名：',
    defaultPath: name(model).replace(/\.[^.]+$/, '') + '.' + format,
    filters: [{ name: label, extensions: [format] }],
  })
  if (output.canceled || !output.filePath) return
  const target = path.extname(output.filePath).toLowerCase() === '.' + format ? output.filePath : output.filePath + '.' + format
  const snapshot = await call(model, 'exportSnapshot')
  const source = model.file || model.restored?.path
  if (format === 'docx') {
    let budget = 32 * 1024 * 1024
    const assets = []
    for (const asset of snapshot.assets) {
      const image = budget > 0 ? await readDocumentImage(source, asset) : null
      if (image && image.data.length <= budget) {
        budget -= image.data.length
        assets.push('data:' + image.contentType + ';base64,' + image.data.toString('base64'))
      } else assets.push('')
    }
    const base64 = await call(model, 'exportWord', snapshot, assets)
    await saveFile(target, Buffer.from(base64, 'base64'))
    return
  }
  const html = await createExportHTML(snapshot, source)
  if (format === 'html') {
    await saveFile(target, Buffer.from(html))
    return
  }
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'mose-print-'))
  const pagePath = path.join(temp, 'print.html')
  const render = new BrowserWindow({
    show: false, width, height: 1080, useContentSize: raster,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  })
  try {
    await fs.writeFile(pagePath, html)
    await render.loadFile(pagePath)
    if (raster) {
      await saveFile(target, await captureExportImage(render.webContents, format, width))
      return
    }
    await render.webContents.executeJavaScript('Promise.all([document.fonts.ready, ...Array.from(document.images, img => img.decode().catch(() => {}))]).then(() => true)')
    const bytes = await render.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, pageSize: 'A4' })
    await saveFile(target, bytes)
  } finally {
    if (!render.isDestroyed()) render.destroy()
    await fs.rm(temp, { recursive: true, force: true })
  }
}

async function showHistory(model) {
  if (!model?.ready) return
  const entries = model.file ? (await history.entries(model.file)).reverse() : []
  await call(model, 'historyLoad', {
    name: model.file ? name(model) : '',
    entries: entries.map(({ id, updated, size }) => ({ id, updated, size })),
    message: !model.file ? '先保存这份文档，以后保存的版本会在这里。'
      : model.base.bytes.length > singleLimit ? '大于 4 MiB 的版本不写入历史。' : '',
  })
}

async function historyAction(model, action, id) {
  if (!model.file) return
  const entry = (await history.entries(model.file)).find(record => record.id === id)
  if (!entry) { await showHistory(model); return }
  const bytes = Buffer.from(entry.data, 'base64')
  if (action === 'historyRead') {
    await call(model, 'historyPreview', id, decode(bytes).text)
    return
  }
  const extension = path.extname(model.file) || '.md'
  const suggestion = path.basename(model.file, path.extname(model.file)) + '-历史副本' + extension
  const panel = await dialog.showSaveDialog(model.win, {
    title: '另存历史副本', buttonLabel: '另存副本', defaultPath: path.join(path.dirname(model.file), suggestion), filters,
  })
  if (panel.canceled || !panel.filePath) return
  const target = path.extname(panel.filePath) ? panel.filePath : panel.filePath + extension
  try { await fs.writeFile(target, bytes, { flag: 'wx' }) }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('此文件已存在，请使用新文件名。历史副本不会覆盖已有文件。')
    throw error
  }
  await openFile(target, model.workspace)
}

async function searchInWorkspace(model, message) {
  const snapshot = model.workspace
  const request = message.request
  const query = message.query.trim()
  model.searchRequest = request
  const edited = new Map([...documents.values()].filter(doc => doc.file && doc.text !== doc.base.text)
    .map(doc => [doc.file, doc.text]))
  const cancelled = () => model.win.isDestroyed() || model.searchRequest !== request || model.workspace !== snapshot
  const output = await searchWorkspace(snapshot, query, message.caseSensitive === true, edited, cancelled,
    { wholeWord: message.wholeWord === true, regex: message.regex === true })
  if (output && !cancelled()) await call(model, 'workspaceSearchResults', { request, ...output })
}

async function save(model, saveAs = false) {
  if (!model?.ready) return false
  let target = model.file
  if (!target || saveAs) {
    const result = await dialog.showSaveDialog(model.win, { title: '保存 Markdown', buttonLabel: '保存', nameFieldLabel: '文件名：', defaultPath: target || name(model), filters })
    if (result.canceled || !result.filePath) return false
    target = result.filePath
    if (!path.extname(target)) target += '.md'
  }
  const text = await call(model, 'text')
  await copyAttachments(model.file || model.restored?.path, target, text)
  const bytes = encode(text, model.base)
  const prior = target === model.file ? model.base.bytes : null
  if (!prior || !bytes.equals(prior)) {
    const metadata = prior ? null : await fs.stat(target).catch(() => null)
    const previous = prior || (metadata?.isFile() && metadata.size <= singleLimit ? await fs.readFile(target) : null)
    await saveFile(target, bytes, prior)
    try { await history.remember(await fs.realpath(target), previous, bytes) }
    catch { dialog.showMessageBox(model.win, { type: 'warning', message: '文档已保存，但无法记录版本历史。' }).catch(() => {}) }
  }
  model.file = await fs.realpath(target).catch(() => target)
  model.base = decode(bytes)
  model.text = await call(model, 'text')
  if (model.text === model.base.text) clearDraft(model)
  else checkpoint(model)
  await call(model, 'committed', text, name(model))
  if (model.workspace) await call(model, 'workspaceCurrent', relativeToRoot(model.workspace.root, model.file))
  if (process.platform === 'darwin') model.win.setRepresentedFilename(target)
  title(model)
  return true
}

async function insertImages(model, message) {
  const result = { id: message.id, images: [], skipped: 0, message: '' }
  try {
    let input
    if (message.action === 'imagePick') {
      const choice = await dialog.showOpenDialog(model.win, { title: '插入本地图片', buttonLabel: '插入',
        properties: ['openFile', 'multiSelections'], filters: [{ name: '本地图片', extensions }] })
      if (choice.canceled) return
      result.skipped = Math.max(0, choice.filePaths.length - maxCount)
      input = await Promise.all(choice.filePaths.slice(0, maxCount).map(file => readAttachment(file).catch(() => null)))
    } else {
      result.skipped = Math.max(0, message.images.length - maxCount)
      input = message.images.slice(0, maxCount).map(item =>
        item && typeof item.name === 'string' && typeof item.base64 === 'string' && item.base64.length <= Math.ceil(maxImage / 3) * 4
          ? imageAttachment(item.name, Buffer.from(item.base64, 'base64')) : null)
    }
    let bytes = 0
    const images = input.filter(image => {
      if (!image || bytes + image.data.length > maxBatch) { result.skipped++; return false }
      bytes += image.data.length
      return true
    })
    if (!images.length) { result.message = '没有可插入的图片。请选择 16 MiB 以内的 PNG、JPG、GIF 或 WebP。'; return }
    if (!model.file && !await save(model)) { result.message = '已取消保存，没有插入图片。'; return }
    for (const image of images) result.images.push(await writeAttachment(model.file, image))
  } catch (error) {
    result.message = '部分或全部图片未插入：' + String(error.message ?? error)
  } finally {
    if (!model.win.isDestroyed()) await call(model, 'imageComplete', result)
  }
}
async function syncWorkspace(model, reveal = false) {
  if (!model.ready || !model.workspace) return
  await call(model, 'workspaceLoad', model.workspace.display, relativeToRoot(model.workspace.root, model.file), reveal)
}
async function pickWorkspace(model, refresh = false) {
  if (!model || !model.ready) return
  let directory = model.workspace?.root
  if (!refresh) {
    const selected = await dialog.showOpenDialog(model.win, { title: '打开文件夹工作区', buttonLabel: '选择文件夹', properties: ['openDirectory'], defaultPath: directory })
    if (selected.canceled || !selected.filePaths[0]) return
    directory = selected.filePaths[0]
  }
  if (!directory) return
  await call(model, 'workspaceLoading')
  try {
    model.workspace = await scanWorkspace(directory)
  } catch {
    await call(model, 'workspaceProblem', '无法读取此文件夹。请检查目录是否仍可访问。')
    return
  }
  await syncWorkspace(model, !refresh)
}
async function openFile(file, workspace = null, target = null) {
  const resolved = await fs.realpath(file)
  const existing = [...documents.values()].find(model => model.file === resolved)
  if (existing) {
    if (workspace) { existing.workspace = workspace; await syncWorkspace(existing) }
    existing.win.focus()
    if (target && existing.ready) await revealDocumentTarget(existing, target)
    else if (target) existing.pendingDocumentTarget = target
    return existing
  }
  const opened = createWindow(resolved, decode(await fs.readFile(resolved)), workspace)
  opened.pendingDocumentTarget = target
  return opened
}
function revealDocumentTarget(model, target) {
  if (typeof target.fragment === 'string') return call(model, 'revealHeading', target.fragment)
  return call(model, 'workspaceRevealMatch', target.line, target.column, target.match)
}
async function openDialog(model) {
  const options = { title: '打开 Markdown', buttonLabel: '打开', properties: ['openFile', 'multiSelections'], filters }
  const result = model ? await dialog.showOpenDialog(model.win, options) : await dialog.showOpenDialog(options)
  if (!result.canceled) for (const file of result.filePaths) await openFile(file, model?.workspace)
}
async function importWord(model) {
  if (!model?.ready) return
  const selected = await dialog.showOpenDialog(model.win, { title: '导入 Word', buttonLabel: '选择 Word 文件',
    properties: ['openFile'], filters: [{ name: 'Word 文档', extensions: ['docx'] }] })
  if (selected.canceled || !selected.filePaths[0]) return
  const source = selected.filePaths[0]
  const destination = await dialog.showOpenDialog(model.win, { title: '选择 Markdown 输出位置', buttonLabel: '导入到此处',
    properties: ['openDirectory', 'createDirectory'], defaultPath: path.dirname(source) })
  if (destination.canceled || !destination.filePaths[0]) return
  const imported = await call(model, 'importWord', await readWord(source))
  const file = await saveWordImport(source, destination.filePaths[0], imported)
  const opened = await openFile(file, model.workspace)
  const partial = Object.values(imported.warnings).some(Boolean)
  const notice = '已导入 Word。' + (imported.images.length ? '图片保存在 assets 文件夹。' : '')
    + (partial ? '部分复杂结构或版式未能转换，请对照原稿。' : '')
  if (opened.ready) await call(opened, 'linkNotice', notice)
  else opened.importNotice = notice
}

async function choosePandoc(model) {
  const installed = await conversion.findPandoc()
  if (installed) {
    try { await conversion.verifyPandoc(installed); return installed } catch { /* Allow choosing a newer copy. */ }
  }
  const result = await dialog.showOpenDialog(model.win, {
    title: '选择本机 Pandoc', buttonLabel: '使用此版本',
    message: '未发现 Pandoc 3 或更新版本。请选择本机已安装的 Pandoc；墨色不会联网下载。',
    properties: ['openFile'],
  })
  if (result.canceled || !result.filePaths[0]) return null
  await conversion.verifyPandoc(result.filePaths[0])
  return result.filePaths[0]
}

async function importBatch(model) {
  if (!model?.ready) return
  const result = await dialog.showOpenDialog(model.win, {
    title: '批量导入文档', buttonLabel: '选择文档', properties: ['openFile', 'multiSelections'],
    filters: [{ name: '可转换的文档', extensions: ['docx', ...conversion.formats.map(format => format.extension)] }],
  })
  if (result.canceled || !result.filePaths.length) return
  if (result.filePaths.length > 30) throw new Error('每次最多导入 30 份文档。请分批选择。')
  const folder = await dialog.showOpenDialog(model.win, { title: '选择 Markdown 输出位置', buttonLabel: '导入到此处',
    properties: ['openDirectory', 'createDirectory'], defaultPath: path.dirname(result.filePaths[0]) })
  if (folder.canceled || !folder.filePaths[0]) return
  const destination = folder.filePaths[0]
  let converter
  let unavailable = '未选择 Pandoc。'
  if (result.filePaths.some(source => path.extname(source).toLowerCase() !== '.docx')) {
    try { converter = await choosePandoc(model) } catch (error) { unavailable = error.message }
  }
  const failed = []
  let first
  let success = 0
  for (const [index, source] of result.filePaths.entries()) {
    try {
      await call(model, 'linkNotice', '正在导入 ' + (index + 1) + '/' + result.filePaths.length + '：' + path.basename(source))
      let file
      if (path.extname(source).toLowerCase() === '.docx') {
        file = await saveWordImport(source, destination, await call(model, 'importWord', await readWord(source)))
      } else {
        if (!converter) throw new Error(unavailable)
        file = await conversion.importDocument(converter, source, destination)
      }
      first ??= file
      success++
    } catch (error) { failed.push(path.basename(source) + '：' + error.message) }
  }
  const summary = '已导入 ' + success + ' 份文档，结果保存在所选目录。'
  await call(model, 'linkNotice')
  if (first) {
    const opened = await openFile(first, model.workspace)
    if (opened.ready) await call(opened, 'linkNotice', summary)
    else opened.importNotice = summary
  }
  if (failed.length) await dialog.showMessageBox(model.win, { type: 'warning',
    title: '批量导入结果', message: summary + ' ' + failed.length + ' 份未转换。',
    detail: failed.slice(0, 8).join('\n') + (failed.length > 8 ? '\n还有 ' + (failed.length - 8) + ' 份。' : '') })
}

async function exportConverted(model, format) {
  if (!model?.ready) return
  const tool = await choosePandoc(model)
  if (!tool) return
  const title = path.parse(name(model)).name
  const output = await dialog.showSaveDialog(model.win, { title: '导出 ' + format.label, buttonLabel: '导出',
    nameFieldLabel: '文件名：', defaultPath: title + '.' + format.extension,
    filters: [{ name: format.label, extensions: [format.extension] }] })
  if (output.canceled || !output.filePath) return
  const target = path.extname(output.filePath).toLowerCase() === '.' + format.extension
    ? output.filePath : output.filePath + '.' + format.extension
  const snapshot = await call(model, 'exportSnapshot', true)
  const html = await createExportHTML(snapshot, model.file || model.restored?.path, false)
  await conversion.exportDocument(tool, format, title, html, target)
}
function createWindow(file = null, base = empty(), workspace = null, restored = null) {
  const imageHost = randomUUID()
  const win = new BrowserWindow({
    width: 1050, height: 760, minWidth: 520, minHeight: 390, show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false,
      additionalArguments: ['--mose-image=' + imageHost],
    },
  })
  const key = win.webContents.id
  const model = { win, file, base, workspace, restored, text: restored?.text ?? base.text, ready: false, busy: false,
    closing: false, draftId: randomUUID(), draftWritten: false, draftTimer: null }
  documents.set(key, model)
  imageHosts.set(imageHost, model)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  win.webContents.on('will-attach-webview', event => event.preventDefault())
  win.once('ready-to-show', () => win.show())
  win.on('closed', () => { documents.delete(key); imageHosts.delete(imageHost) })
  win.on('close', event => {
    if (model.closing) return
    event.preventDefault()
    task(model, async () => {
      if (model.ready) model.text = await call(model, 'text')
      if (model.text !== model.base.text) {
        const { response } = await dialog.showMessageBox(win, {
          type: 'question', message: '要保存对「' + name(model) + '」的编辑吗？',
          buttons: ['保存', '取消', '不保存'], defaultId: 0, cancelId: 1, noLink: true,
        })
        if (response === 1 || (response === 0 && !await save(model))) return
      }
      clearDraft(model)
      model.closing = true
      win.close()
    })
  })
  if (restored) scheduleDraft(model)
  title(model)
  win.loadFile(entry).catch(error => report(model, error))
  return model
}

ipcMain.on('mose:message', (event, message) => {
  const model = documents.get(event.sender.id)
  if (!model || event.senderFrame !== event.sender.mainFrame || !message) return
  if (message.action === 'ready') {
    call(model, 'load', model.text, name(model)).then(async () => {
      model.ready = true
      await call(model, 'appearanceLoad', appearance)
      if (model.restored) await call(model, 'committed', model.base.text, name(model))
      await syncWorkspace(model)
      await listDrafts(model)
      const target = model.pendingDocumentTarget
      model.pendingDocumentTarget = null
      if (target) await revealDocumentTarget(model, target)
      if (model.importNotice) {
        const notice = model.importNotice
        model.importNotice = null
        await call(model, 'linkNotice', notice)
      }
    }).catch(error => report(model, error))
  } else if (message.action === 'edit' && typeof message.text === 'string') {
    model.text = message.text
    scheduleDraft(model)
    title(model)
  } else if (message.action === 'open') {
    task(model, () => openDialog(model))
  } else if (Number.isSafeInteger(message.id) && (message.action === 'imagePick'
      || (message.action === 'imageInsert' && Array.isArray(message.images)))) {
    if (model.busy) call(model, 'imageComplete', { id: message.id, message: '当前有操作正在进行，请稍后再插入。' }).catch(() => {})
    else task(model, () => insertImages(model, message))
  } else if (message.action === 'appearancePick') {
    task(model, async () => {
      const choice = await dialog.showOpenDialog(model.win, { title: '导入正文 CSS 主题', buttonLabel: '预览',
        properties: ['openFile'], filters: [{ name: 'CSS 主题', extensions: ['css'] }] })
      if (choice.canceled || !choice.filePaths[0]) return
      const source = choice.filePaths[0]
      const file = await fs.stat(source)
      if (!file.isFile() || file.size > 256 * 1024) return call(model, 'appearanceError', '请选择 256 KiB 以内的 UTF-8 CSS 文件。')
      const css = new TextDecoder('utf-8', { fatal: true })
      let text
      try { text = css.decode(await fs.readFile(source)) }
      catch { return call(model, 'appearanceError', '这个文件不是有效的 UTF-8 CSS。') }
      return call(model, 'appearanceImport', path.basename(source), text)
    })
  } else if (message.action === 'appearanceSave' && typeof message.value === 'string'
      && Buffer.byteLength(message.value) <= 3 * 1024 * 1024) {
    appearanceWrites = appearanceWrites.then(async () => {
      const value = JSON.parse(message.value)
      await saveFile(appearancePath, Buffer.from(message.value))
      appearance = value
      await Promise.allSettled([...documents.values()].filter(item => item.ready && !item.win.isDestroyed())
        .map(item => call(item, 'appearanceLoad', appearance)))
    }).catch(error => {
      if (!model.win.isDestroyed()) call(model, 'appearanceLoad', appearance).catch(() => {})
      report(model, error)
    })
  } else if (message.action === 'openReferenceURL' && typeof message.url === 'string') {
    const url = URL.parse(message.url)
    if (url && ((['http:', 'https:'].includes(url.protocol) && url.hostname)
        || (url.protocol === 'mailto:' && url.pathname))) {
      task(model, () => shell.openExternal(url.href))
    }
  } else if (message.action === 'openLinkedMarkdown' && typeof message.path === 'string' && message.path.length <= 4096
      && typeof message.fragment === 'string' && message.fragment.length <= 1000) {
    task(model, async () => {
      let file
      try {
        file = await resolveLinkedMarkdown(model.file, message.path, model.workspace)
        await openFile(file, model.workspace, message.fragment ? { fragment: message.fragment } : null)
      } catch (error) {
        await call(model, 'linkNotice', file ? '无法读取链接指向的 Markdown 文件。' : error.message)
      }
    })
  } else if (message.action === 'save') {
    task(model, () => save(model))
  } else if (message.action === 'workspacePick' || message.action === 'workspaceRefresh') {
    task(model, () => pickWorkspace(model, message.action === 'workspaceRefresh'))
  } else if (message.action === 'draftList') {
    task(model, () => listDrafts(model, true))
  } else if ((message.action === 'recoverDraft' || message.action === 'discardDraft') && typeof message.id === 'string') {
    task(model, async () => {
      if ([...documents.values()].some(doc => doc.draftId === message.id || doc.restored?.id === message.id)) return
      const record = drafts.read(message.id)
      if (record && message.action === 'recoverDraft') {
        createWindow(null, empty(), null, record)
      } else if (record) {
        const result = await dialog.showMessageBox(model.win, {
          type: 'warning', message: '删除这份本地草稿？', detail: record.name,
          buttons: ['取消', '删除草稿'], defaultId: 0, cancelId: 0,
        })
        if (result.response === 1) drafts.remove(record.id, record.updated)
      }
      await listDrafts(model)
    })
  } else if (message.action === 'workspaceSearch' && Number.isSafeInteger(message.request) && typeof message.query === 'string') {
    searchInWorkspace(model, message).catch(error => report(model, error))
  } else if (message.action === 'historyList') {
    task(model, () => showHistory(model))
  } else if (['historyRead', 'historyCopy'].includes(message.action) && typeof message.id === 'string') {
    task(model, () => historyAction(model, message.action, message.id))
  } else if (message.action === 'workspaceOpen' && typeof message.id === 'string') {
    task(model, async () => {
      const file = await resolveWorkspaceFile(model.workspace, message.id)
      const hit = Number.isSafeInteger(message.line) && typeof message.match === 'string' ? message : null
      return openFile(file, model.workspace, hit)
    })
  }
})

app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_details, callback) => callback({ cancel: true }))
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  drafts = new DraftStore(path.join(app.getPath('userData'), 'Drafts'))
  history = new HistoryStore(path.join(app.getPath('userData'), 'History'))
  appearancePath = path.join(app.getPath('userData'), 'Appearance.json')
  try {
    const info = await fs.stat(appearancePath)
    if (info.isFile() && info.size <= 3 * 1024 * 1024) appearance = JSON.parse(await fs.readFile(appearancePath, 'utf8'))
  } catch { /* No saved appearance, or an older invalid profile. */ }
  protocol.handle('moshu-image', async ({ url }) => {
    const source = new URL(url)
    const model = imageHosts.get(source.hostname)
    const image = await readDocumentImage(model?.file || model?.restored?.path, source.pathname.slice(1))
    return image ? new Response(image.data, { headers: { 'Content-Type': image.contentType } }) : new Response(null, { status: 404 })
  })
  const item = (label, accelerator, click) => ({ label, accelerator, click })
  const action = (method, ...args) => {
    const model = current()
    if (model?.ready) call(model, method, ...args).catch(error => report(model, error))
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: '文件', submenu: [
      item('新建', 'CmdOrCtrl+N', () => createWindow()),
      item('打开…', 'CmdOrCtrl+O', () => { const model = current(); task(model, () => openDialog(model)) }),
      item('导入 Word…', undefined, () => { const model = current(); task(model, () => importWord(model)) }),
      item('插入本地图片…', undefined, () => action('imagePick')),
      item('批量导入文档…', undefined, () => { const model = current(); task(model, () => importBatch(model)) }),
      item('打开文件夹…', undefined, () => { const model = current(); task(model, () => pickWorkspace(model)) }),
      item('快速打开…', 'CmdOrCtrl+Shift+O', () => action('quickOpen')),
      item('搜索工作区正文…', 'CmdOrCtrl+Shift+F', () => action('workspaceContentSearch')),
      item('保存', 'CmdOrCtrl+S', () => { const model = current(); task(model, () => save(model)) }),
      item('另存为…', 'CmdOrCtrl+Shift+S', () => { const model = current(); task(model, () => save(model, true)) }),
      { label: '导出', submenu: [...['html', 'pdf', 'docx', 'png', 'jpg'].map(format => item(exportLabel(format) + '…', undefined, () => {
        const model = current(); task(model, () => exportDocument(model, format))
      })), { label: '其他格式（Pandoc）', submenu: conversion.formats.filter(format => format.writer).map(format =>
        item(format.label + '…', undefined, () => { const model = current(); task(model, () => exportConverted(model, format)) })) }] },
      item('恢复草稿…', undefined, () => { const model = current(); task(model, () => listDrafts(model, true)) }),
      item('版本历史…', undefined, () => { const model = current(); task(model, () => showHistory(model)) }),
      { type: 'separator' }, { label: '关闭窗口', role: 'close' },
    ] },
    { label: '编辑', submenu: [
      item('撤销', 'CmdOrCtrl+Z', () => action('history', false)), item('重做', 'CmdOrCtrl+Shift+Z', () => action('history', true)),
      { type: 'separator' }, { label: '剪切', role: 'cut' }, { label: '复制', role: 'copy' },
      { label: '粘贴', role: 'paste' }, { label: '全选', role: 'selectAll' },
      { type: 'separator' }, item('查找和替换…', 'CmdOrCtrl+F', () => action('findOpen')),
      item('跳转到行…', 'CmdOrCtrl+G', () => action('lineJump')),
    ] },
    { label: '显示', submenu: [
      item('切换源码模式', 'CmdOrCtrl+/', () => action('mode')),
      item('显示或隐藏大纲', 'CmdOrCtrl+Shift+L', () => action('outline')),
      item('切换只读阅读', undefined, () => action('reading')),
      item('外观与排版…', undefined, () => action('appearanceOpen')),
      item('放大文档', 'CmdOrCtrl+=', () => action('documentZoom', 1)),
      item('缩小文档', 'CmdOrCtrl+-', () => action('documentZoom', -1)),
      item('恢复文档大小', 'CmdOrCtrl+0', () => action('documentZoom', 0)),
      item('专注模式', 'F8', () => action('focus')), { label: '全屏', role: 'togglefullscreen' },
    ] },
    { label: '表格', submenu: [
      ['插入表格','table'], ['在下方加一行','addRow'], ['在右侧加一列','addColumn'],
      ['删除当前行','deleteRow'], ['删除当前列','deleteColumn'], ['删除表格','deleteTable'],
    ].map(([label, command]) => ({ label, click: () => action('format', command) })) },
  ]))
  const requested = process.argv.slice(app.isPackaged ? 1 : 2).find(value => /\.(md|markdown|mdown|mkd|txt)$/i.test(value))
  if (requested) {
    try { await openFile(requested) }
    catch (error) { createWindow(); report(current(), error) }
  } else createWindow()
}).catch(error => report(null, error))
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('activate', () => { if (!documents.size) createWindow() })
