const { app, BrowserWindow, Menu, dialog } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')

const original = path.resolve(process.argv[2])
const root = path.dirname(original)
const source = path.join(root, '原始文档.docx')
const destination = path.join(root, 'imports')
app.setPath('userData', path.join(root, 'word-import-test'))
let cancel = true
let outputChoices = 0
dialog.showOpenDialog = async (_window, options) => {
  if (options.title === '导入 Word') return { canceled: false, filePaths: [source] }
  assert.equal(options.title, '选择 Markdown 输出位置')
  outputChoices++
  return { canceled: cancel, filePaths: cancel ? [] : [destination] }
}
require('../build/electron-app/main.cjs')

async function until(fn, label) {
  const deadline = Date.now() + 12000
  while (Date.now() < deadline) {
    const result = await fn()
    if (result) return result
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  throw new Error('Timed out: ' + label)
}

app.whenReady().then(async () => {
  const oldWord = await fs.readFile(source)
  const existing = await until(() => BrowserWindow.getAllWindows()[0], 'existing Markdown window')
  const invoke = Menu.getApplicationMenu().items.find(item => item.label === '文件')
    .submenu.items.find(item => item.label === '导入 Word…')
  await until(() => existing.webContents.executeJavaScript('!!window.moshu?.importWord'), 'bundled converter')
  existing.focus()
  app.focus({ steal: true })
  await until(() => BrowserWindow.getFocusedWindow()?.id === existing.id, 'existing window focused')
  invoke.click()
  await until(() => outputChoices === 1, 'destination prompt shown')
  assert.deepEqual(await fs.readdir(destination), [])
  assert.equal(BrowserWindow.getAllWindows().length, 1)
  cancel = false
  invoke.click()
  const imported = await until(() => BrowserWindow.getAllWindows().find(win => win.id !== existing.id), 'new imported Markdown window')
  const newFolder = path.join(destination, '原始文档 - Word 导入')
  const markdown = await fs.readFile(path.join(newFolder, '原始文档.md'), 'utf8')
  assert.match(markdown, /\\frac\{1\}\{2\}/)
  assert.match(markdown, /\[\^word-1\]: 仅包含本机操作/)
  assert.match(markdown, /assets\/image-1\.png/)
  assert.equal((await fs.readFile(path.join(newFolder, 'assets', 'image-2.png'))).subarray(1, 4).toString(), 'PNG')
  await until(() => imported.webContents.executeJavaScript(
    "document.querySelectorAll('figure img').length === 2 && [...document.images].filter(n=>n.complete&&n.naturalWidth>0).length >= 2 && !!document.querySelector('.tiptap input[type=checkbox]')"
  ), 'imported images decoded and rich task list editable')
  assert.deepEqual(await fs.readFile(source), oldWord)
  assert.equal(await existing.webContents.executeJavaScript('window.moshu.text()'), '# 当前文档\n')
  console.log('PASS Electron cancels without changes, then imports via the native menu into a new Markdown window with local assets')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
