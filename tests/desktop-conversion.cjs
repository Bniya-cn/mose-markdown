const { app, BrowserWindow, Menu, dialog } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { unzipSync } = require('fflate')

const original = path.resolve(process.argv[2])
const root = path.dirname(original)
const dest = path.join(root, 'imports')
const selected = [path.join(root, '需要迁移.docx'), path.join(root, '另一个旧稿.odt'), path.join(root, '无效.epub')]
app.setPath('userData', path.join(root, 'user-data'))
let cancel = true
let choices = 0
let report
dialog.showOpenDialog = async (_win, options) => {
  if (options.title === '批量导入文档') {
    assert(options.properties.includes('multiSelections'))
    return { canceled: false, filePaths: selected }
  }
  assert.equal(options.title, '选择 Markdown 输出位置')
  choices++
  return { canceled: cancel, filePaths: cancel ? [] : [dest] }
}
dialog.showMessageBox = async (_win, options) => {
  if (options.type === 'question') return { response: 2 }
  report = options
  return { response: 0 }
}
dialog.showSaveDialog = async (_win, options) => {
  assert.equal(options.title, '导出 EPUB 电子书')
  return { canceled: false, filePath: path.join(root, '成稿.epub') }
}
require('../build/electron-app/main.cjs')

async function until(fn, description) {
  const deadline = Date.now() + 12000
  while (Date.now() < deadline) {
    const result = await fn()
    if (result) return result
    await new Promise(resolve => setTimeout(resolve, 60))
  }
  throw new Error('Timed out: ' + description + (report ? ' · ' + report.message : ''))
}

app.whenReady().then(async () => {
  const win = await until(() => BrowserWindow.getAllWindows()[0], 'editor window')
  const run = script => win.webContents.executeJavaScript(script)
  await until(() => run("!!document.querySelector('.tiptap h1')"), 'editor loaded')
  win.focus()
  app.focus({ steal: true })
  await until(() => BrowserWindow.getFocusedWindow()?.id === win.id, 'editor focus')
  const menu = Menu.getApplicationMenu().items.find(item => item.label === '文件').submenu.items
  const batch = menu.find(item => item.label === '批量导入文档…')
  batch.click()
  await until(() => choices === 1, 'directory selection')
  assert.deepEqual(await fs.readdir(dest), [])
  cancel = false
  batch.click()
  await until(() => report?.title === '批量导入结果', 'partial success report')
  assert.match(report.message, /已导入 2 .*1 份未转换/)
  assert.match(report.detail, /无效\.epub/)
  const directories = await fs.readdir(dest)
  assert.equal(directories.length, 2)
  assert(directories.includes('需要迁移 - Word 导入'))
  const second = await fs.readFile(path.join(dest, '另一个旧稿 - ODT 导入', '另一个旧稿.md'), 'utf8')
  assert.match(second, /assets\/.+\.png/)
  assert.equal(BrowserWindow.getAllWindows().length, 2)
  const before = await fs.readFile(original, 'utf8')
  const after = before + '\n仅在未保存草稿中的转换检查。\n'
  await run("{ window.moshu.mode(); const field = document.querySelector('#markdown'); field.value = "
    + JSON.stringify(after) + "; field.dispatchEvent(new Event('input', { bubbles: true })); }")
  win.focus()
  app.focus({ steal: true })
  await until(() => BrowserWindow.getFocusedWindow()?.id === win.id, 'editor focus for export')
  menu.find(item => item.label === '导出').submenu.items.find(item => item.label === '其他格式（Pandoc）')
    .submenu.items.find(item => item.label === 'EPUB 电子书…').click()
  const epub = await until(() => fs.readFile(path.join(root, '成稿.epub')).catch(() => null), 'exported EPUB')
  const archive = unzipSync(epub)
  const body = Object.entries(archive).filter(([entry]) => entry.endsWith('.xhtml'))
    .map(([, bytes]) => Buffer.from(bytes).toString()).join('')
  assert.match(body, /未保存草稿中的转换检查/)
  assert(Object.keys(archive).some(entry => entry.endsWith('.png')), 'the Mermaid diagram was embedded')
  assert.deepEqual(await fs.readFile(original, 'utf8'), before)
  console.log('PASS native batch cancellation, mixed Word/ODT import, partial failure reporting, and unsaved EPUB export')
  for (const window of BrowserWindow.getAllWindows()) window.destroy()
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
