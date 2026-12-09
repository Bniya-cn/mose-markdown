const { app, BrowserWindow, dialog } = require('electron')
const fs = require('node:fs/promises')
const assert = require('node:assert/strict')
const path = require('node:path')

const original = path.resolve(process.argv[2])
const root = path.dirname(original)
const copy = path.join(root, '历史副本.md')
app.setPath('userData', path.join(root, 'appdata-test'))
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] })
dialog.showSaveDialog = async () => ({ canceled: false, filePath: copy })
dialog.showMessageBox = async () => ({ response: 2 })
require('../build/electron-app/main.cjs')

async function until(test, title) {
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    const result = await test()
    if (result) return result
    await new Promise(resolve => setTimeout(resolve, 55))
  }
  throw new Error('Timeout: ' + title)
}
app.whenReady().then(async () => {
  const first = await until(() => BrowserWindow.getAllWindows()[0], 'initial window')
  const run = source => first.webContents.executeJavaScript(source)
  const initial = await fs.readFile(original)
  await until(() => run("window.moshu?.text().includes('原始版本')"), 'initial document mounted')
  const saved = '# 发布笔记\n\n第二版内容。\n'
  await run("{ window.moshu.mode(); const field=document.querySelector('#markdown'); field.value="
    + JSON.stringify(saved) + "; field.dispatchEvent(new Event('input',{bubbles:true})); window.moseNative.postMessage({action:'save'}); }")
  await until(async () => (await fs.readFile(original, 'utf8')).includes('第二版内容'), 'saved the second version')
  await run("window.moseNative.postMessage({action:'historyList'})")
  await until(() => run("document.querySelectorAll('#history-list button').length===2"), 'two versions in native dialog')
  await run("document.querySelector('#history-list button:nth-child(2)').click()")
  await until(() => run("document.querySelector('#history-old').textContent.includes('原始版本')"), 'older version preview')
  await run("document.querySelector('#history-copy').click()")
  await until(async () => (await fs.readFile(copy).catch(() => null))?.equals(initial), 'history copy preserves BOM and CRLF')
  const savedBytes = Buffer.from('\uFEFF' + saved.replace(/\n/g, '\r\n'))
  assert.deepEqual(await fs.readFile(original), savedBytes)
  await run("document.querySelector('#history-close').click(); window.moseNative.postMessage({action:'workspacePick'})")
  await until(() => run("!!document.querySelector('.workspace-file[title=\"手册/源笔记.md\"]')"), 'workspace scan')
  await run("{ window.moshu.workspaceContentSearch(); document.querySelector('#quick-regex').click(); const field=document.querySelector('#quick-query');field.value='深层[命]中';field.dispatchEvent(new Event('input')); }")
  await until(() => run("document.querySelector('.quick-hit mark')?.textContent==='深层命中'"), 'regex search finds nested file')
  await run("document.querySelector('.quick-hit').click()")
  await until(async () => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.id === first.id) continue
      const expected = await win.webContents.executeJavaScript("document.querySelector('#source') && !document.querySelector('#source').hidden && document.querySelector('#markdown').value.slice(document.querySelector('#markdown').selectionStart,document.querySelector('#markdown').selectionEnd)==='深层命中'").catch(() => false)
      if (expected) return true
    }
    return false
  }, 'native renderer opens and selects matching Chinese text')
  console.log('PASS Electron history copy preserves BOM/CRLF, original stays intact, native workspace regex selects the exact match')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
