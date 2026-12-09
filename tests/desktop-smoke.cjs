const { app, BrowserWindow } = require('electron')
const { readFile } = require('node:fs/promises')
const path = require('node:path')
const assert = require('node:assert/strict')
const textPath = path.resolve(process.argv[2])
app.setPath('userData', path.join(path.dirname(textPath), 'electron-userdata-test'))
require('../build/electron-app/main.cjs')

async function until(check, description) {
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 75))
  }
  throw new Error('Did not observe: ' + description)
}
app.whenReady().then(async () => {
  await until(() => BrowserWindow.getAllWindows().length, 'native editor window')
  const { webContents } = BrowserWindow.getAllWindows()[0]
  const run = source => webContents.executeJavaScript(source)
  const isMixed = path.basename(textPath) === 'mixed.md'
  const isLegacy = path.basename(textPath) === 'legacy.md'
  const heading = isMixed ? '项目笔记' : isLegacy ? '旧图表兼容' : '从想法到成稿'
  await until(() => run("!!window.moseNative && document.querySelector('.tiptap h1')?.textContent === " + JSON.stringify(heading)), 'preload bridge and document load')
  if (isLegacy) {
    await until(() => run("document.querySelectorAll('svg[data-legacy-diagram]').length === 3"), 'bundled legacy renderers')
    assert.equal(await run("window.moshu.text()"), (await readFile(textPath, 'utf8')).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'))
    console.log('PASS Electron shell renders legacy flow and sequence with unchanged source')
    app.exit(0)
    return
  }
  if (isMixed) {
    assert.equal(await run("document.querySelector('.tiptap').isContentEditable && document.querySelectorAll('.retained-markdown').length"), 5)
    assert.equal(await run(`(() => {
      const reference = document.querySelector('#mose-note-ref-1-2')
      reference.click()
      const note = document.querySelector('#mose-note-1')
      const opened = note.open && note.querySelector('strong').textContent === '内部记录'
      note.querySelector('.footnote-back').click()
      return opened && document.activeElement === reference
        && document.querySelectorAll('.source-reference a[href="https://example.invalid/spec"]').length === 3
    })()`), true)
  } else {
    await until(() => run("!!document.querySelector('.diagram-preview svg')"), 'bundled Mermaid')
    assert.equal(await run("document.querySelectorAll('.mose-math .katex').length"), 3)
  }
  const before = await readFile(textPath, 'utf8')
  await run("document.querySelector('.tiptap input[type=checkbox]:not(:checked)').click(); window.moseNative.postMessage({action:'save'})")
  const task = isMixed ? '复查发布时间' : '重新打开文件'
  const after = before.replace('- [ ] ' + task, '- [x] ' + task)
  await until(async () => (await readFile(textPath, 'utf8')) === after, 'file write from renderer bridge')
  console.log('PASS Electron shell writes back exact ' + (isMixed ? 'mixed' : 'technical') + ' Markdown')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
