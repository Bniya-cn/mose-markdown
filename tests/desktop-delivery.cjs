const { app, BrowserWindow, Menu, dialog } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { DraftStore } = require('../desktop/drafts.cjs')

const original = path.resolve(process.argv[2])
const root = path.dirname(original)
const mode = process.argv[3]
const userData = path.join(root, 'user-data')
const store = new DraftStore(path.join(userData, 'Drafts'))
app.setPath('userData', userData)
dialog.showSaveDialog = async (_window, options) => ({
  canceled: false,
  filePath: path.join(root, options.title === '导出 HTML' ? '结果.html'
    : options.title === '导出 PDF' ? '结果.pdf'
    : options.title === '导出 Word（.docx）' ? '结果.docx' : '恢复副本.md'),
})
require('../build/electron-app/main.cjs')

async function until(fn, label) {
  const deadline = Date.now() + 12000
  while (Date.now() < deadline) {
    const result = await fn()
    if (result) return result
    await new Promise(resolve => setTimeout(resolve, 60))
  }
  throw new Error('Timed out: ' + label)
}

app.whenReady().then(async () => {
  const window = await until(() => BrowserWindow.getAllWindows()[0], 'editor window')
  const run = command => window.webContents.executeJavaScript(command)
  const before = await fs.readFile(original, 'utf8')
  const after = before + '\n只存在于未保存草稿中的工作。\n'
  await until(() => run("!!window.moseNative && !!document.querySelector('.tiptap h1')"), 'document is ready')
  if (mode === 'reopen') {
    assert.equal(await run('window.moshu.text()'), before)
    await until(() => run("!document.querySelector('#recovery-badge').hidden"), 'recovery badge')
    await run("document.querySelector('#recovery-badge').click(); document.querySelector('#recovery-items li button').click()")
    const copy = await until(() => BrowserWindow.getAllWindows().find(w => w.id !== window.id), 'recovery copy window')
    await until(() => copy.webContents.executeJavaScript('window.moshu?.text() === ' + JSON.stringify(after)), 'the copy contains the checkpoint')
    await copy.webContents.executeJavaScript("window.moseNative.postMessage({action:'save'})")
    await until(async () => await fs.readFile(path.join(root, '恢复副本.md'), 'utf8').catch(() => '') === after, 'copy saved')
    assert.equal(await fs.readFile(original, 'utf8'), before)
    await until(() => store.list().length === 0, 'successful save clears restorable records')
    console.log('PASS fresh Electron shell restores post-crash text through the recovery list, then saves a copy')
    app.exit(0)
    return
  }
  if (mode === 'stage') await run("window.fixtureInput=[];document.addEventListener('input',e=>window.fixtureInput.push([e.isTrusted,e.inputType,e.target.value]),true)")
  await run("{ window.moshu.mode(); const field=document.querySelector('#markdown'); field.value="
    + JSON.stringify(after) + "; field.dispatchEvent(new Event('input',{bubbles:true})); }")
  if (mode === 'stage') {
    assert.equal(await run('window.moshu.text()'), after, 'the renderer accepts the exact staged edit')
    try {
      await until(() => store.list().some(draft => draft.text === after), 'draft written before force quit')
    } catch (error) {
      console.error('Draft state:', {
        expectedLength: after.length, persistedLengths: store.list().map(item => item.text.length),
        rendererLength: (await run('window.moshu.text()')).length,
        userData: app.getPath('userData') === userData,
        badge: await run("document.querySelector('#recovery-badge').textContent"),
        expected: after, actual: await run('window.moshu.text()'), events: await run('window.fixtureInput'),
      })
      throw error
    }
    await fs.writeFile(path.join(root, 'ready'), 'ready')
    return
  }
  window.focus()
  app.focus({ steal: true })
  await until(() => BrowserWindow.getFocusedWindow()?.id === window.id, 'editor focus for menu item')
  const exportMenu = Menu.getApplicationMenu().items.find(item => item.label === '文件')
    .submenu.items.find(item => item.label === '导出').submenu
  if (mode === 'word') {
    exportMenu.items.find(item => item.label === 'Word（.docx）…').click()
    const word = await until(() => fs.readFile(path.join(root, '结果.docx')).catch(() => null), 'Word export file')
    assert.equal(word.subarray(0, 4).toString('hex'), '504b0304')
    assert.equal(await fs.readFile(original, 'utf8'), before)
    console.log('PASS Electron native menu exports Word and leaves the edited Markdown file untouched')
    app.exit(0)
    return
  }
  exportMenu.items.find(item => item.label === 'HTML…').click()
  const html = await until(() => fs.readFile(path.join(root, '结果.html'), 'utf8').catch(() => ''), 'HTML export file')
  assert.match(html, /data:font\/woff2;base64,/)
  assert.match(html, /<svg/)
  assert.match(html, /只存在于未保存草稿中的工作/)
  exportMenu.items.find(item => item.label === 'PDF…').click()
  const pdf = await until(() => fs.readFile(path.join(root, '结果.pdf')).catch(() => null), 'PDF export file')
  assert.equal(pdf.subarray(0, 4).toString(), '%PDF')
  assert.equal(await fs.readFile(original, 'utf8'), before)
  console.log('PASS Electron shell exports HTML and PDF and leaves the edited Markdown file untouched')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
