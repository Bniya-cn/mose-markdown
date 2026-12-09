const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { readFile } = require('node:fs/promises')
const path = require('node:path')

const original = path.resolve(process.argv[2])
app.setPath('userData', path.join(path.dirname(original), 'electron-link-test'))
require('../build/electron-app/main.cjs')

async function until(read, label) {
  const deadline = Date.now() + 7000
  while (Date.now() < deadline) {
    const result = await read()
    if (result) return result
    await new Promise(resolve => setTimeout(resolve, 45))
  }
  throw new Error('Timed out: ' + label)
}

app.whenReady().then(async () => {
  const first = await until(() => BrowserWindow.getAllWindows()[0], 'source window')
  const read = (win, script) => win.webContents.executeJavaScript(script)
  await until(() => read(first, "window.moshu && document.querySelector('.tiptap h1')?.textContent === '本地文档导航'"), 'opening source document')
  const before = await readFile(original, 'utf8')
  await read(first, `{
    window.moshu.mode();
    const field = document.querySelector('#markdown');
    field.value += '\\n尚未保存。\\n';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    window.moseNative.postMessage({action:'openLinkedMarkdown', path:'手册/交付%20清单.md', fragment:'验收-2'});
  }`)
  const second = await until(() => BrowserWindow.getAllWindows().find(win => win.id !== first.id), 'new document window')
  await until(() => read(second, `window.moshu && [...document.querySelectorAll('.outline-link')]
    .findIndex(item => item.getAttribute('aria-current') === 'true') === 2`), 'landing on the second heading')
  assert.equal(await read(first, 'window.moshu.text()'), before + '\n尚未保存。\n')
  assert.equal(await readFile(original, 'utf8'), before)
  await read(first, "window.moseNative.postMessage({action:'openLinkedMarkdown', path:'失效.md', fragment:''})")
  await until(() => read(first, "document.querySelector('#link-notice:not([hidden])')?.textContent.includes('找不到')"), 'localized feedback for missing file')
  assert.equal(BrowserWindow.getAllWindows().length, 2)
  console.log('PASS Electron opens a relative document at its duplicate heading, preserves unsaved origin, and reports a missing file')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
