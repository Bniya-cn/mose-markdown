const { app, BrowserWindow, dialog } = require('electron')
const path = require('node:path')
const fs = require('node:fs/promises')
const assert = require('node:assert/strict')

const original = path.resolve(process.argv[2])
const root = path.dirname(original)
app.setPath('userData', path.join(root, 'electron-workspace-test'))
const systemPicker = dialog.showOpenDialog
dialog.showOpenDialog = (window, options) => options.properties.includes('openDirectory')
  ? Promise.resolve({ canceled: false, filePaths: [root] })
  : systemPicker(window, options)
require('../build/electron-app/main.cjs')

async function until(fn, label) {
  const deadline = Date.now() + 9000
  while (Date.now() < deadline) {
    const result = await fn()
    if (result) return result
    await new Promise(resolve => setTimeout(resolve, 60))
  }
  throw new Error('Timed out: ' + label)
}
app.whenReady().then(async () => {
  const first = await until(() => BrowserWindow.getAllWindows()[0], 'first document')
  const run = async script => {
    try { return await first.webContents.executeJavaScript(script) }
    catch (error) { throw new Error('Renderer check failed: ' + script, { cause: error }) }
  }
  await until(() => run("document.querySelector('.tiptap h1')?.textContent === '项目笔记'"), 'mixed fixture loaded')
  const before = await fs.readFile(original, 'utf8')
  await run("{ window.moshu.findOpen(); const q=document.querySelector('#find-query');q.value='发布';q.dispatchEvent(new Event('input'));document.querySelector('#find-replacement').value='上线';document.querySelector('#find-all').click() }")
  const expected = before.replaceAll('发布', '上线')
  assert.equal(await run("window.moshu.text()"), expected)
  await run("window.moseNative.postMessage({action:'workspacePick'})")
  await until(() => run("!!document.querySelector('.workspace-file[title=\"手册/入门.md\"]')"), 'renderer received indexed Markdown')
  await run("{ document.querySelector('#find-close').click(); window.moshu.quickOpen(); const q=document.querySelector('#quick-query');q.value='入门';q.dispatchEvent(new Event('input')); document.querySelector('.quick-entry').click() }")
  const second = await until(() => BrowserWindow.getAllWindows().find(win => win.id !== first.id), 'second document window')
  await until(() => second.webContents.executeJavaScript("document.querySelector('.tiptap h1')?.textContent==='打开工作区的入门文件'"), 'target opened')
  assert.equal(await run("window.moshu.text()"), expected)
  assert.equal(await fs.readFile(original, 'utf8'), before)
  await run("window.moseNative.postMessage({action:'save'})")
  await until(async () => await fs.readFile(original, 'utf8') === expected, 'save after opening second document')
  console.log('PASS desktop picker bridge, quick open, second window, unsaved editing, exact saved replacement')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
