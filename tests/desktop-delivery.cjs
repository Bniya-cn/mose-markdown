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
if (mode === 'theme') dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(root, 'appearance.css')] })
dialog.showSaveDialog = async (_window, options) => ({
  canceled: false,
  filePath: path.join(root, options.title === '导出 HTML' ? '结果.html'
    : options.title === '导出 PDF' ? '结果.pdf'
    : options.title === '导出 PNG 图片' ? '结果.png'
    : options.title === '导出 JPG 图片' ? '结果.jpg'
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
  const after = before + (mode === 'raster'
    ? '\n## 末段：仅在未保存的草稿中\n\n![末段标记](./raster-bottom.png)\n'
    : '\n只存在于未保存草稿中的工作。\n')
  await until(() => run("!!window.moseNative && !!document.querySelector('.tiptap h1')"), 'document is ready')
  if (mode === 'export') {
    await until(() => run("!!document.querySelector('.diagram-open:not([hidden])')"), 'rendered Mermaid diagram can be opened')
    assert.equal(await run(`(async () => {
      document.querySelector('.diagram-open:not([hidden])').click();
      const image = document.querySelector('#diagram-image');
      await image.decode();
      document.querySelector('#diagram-actual').click();
      const actual = image.getBoundingClientRect().width;
      document.querySelector('#diagram-out').click();
      const smaller = image.getBoundingClientRect().width;
      document.querySelector('#diagram-close').click();
      return smaller > 0 && smaller < actual && !document.querySelector('#diagram-dialog').open;
    })()`), true, 'Electron shell opens, zooms and closes the isolated diagram image')
    console.log('PASS Electron shell renders and zooms the independent SVG diagram viewer')
    const menu = Menu.getApplicationMenu().items.find(item => item.label === '显示').submenu.items
    window.focus()
    app.focus({ steal: true })
    await until(() => BrowserWindow.getFocusedWindow()?.id === window.id, 'editor focus for document zoom')
    const heading = await run("document.querySelector('.tiptap h1').getBoundingClientRect().height")
    menu.find(item => item.label === '放大文档').click()
    await until(() => run("document.querySelector('#document-zoom').value === '110'"), 'native document zoom menu changed scale')
    assert.ok(await run("document.querySelector('.tiptap h1').getBoundingClientRect().height") > heading)
    menu.find(item => item.label === '恢复文档大小').click()
    await until(() => run("document.querySelector('#document-zoom').value === '100'"), 'document zoom reset')
    console.log('PASS Electron native view menu zooms the whole document and restores actual size')
  }
  if (mode === 'theme' || mode === 'theme-reopen') {
    if (mode === 'theme') {
      const appearance = Menu.getApplicationMenu().items.find(item => item.label === '显示')
        .submenu.items.find(item => item.label === '外观与排版…')
      window.focus()
      app.focus({ steal: true })
      await until(() => BrowserWindow.getFocusedWindow()?.id === window.id, 'editor focus for appearance settings')
      appearance.click()
      await until(() => run("document.querySelector('#appearance-dialog').open"), 'native menu opens appearance settings')
      await run("document.querySelector('#appearance-pick').click()")
      await until(() => run("document.querySelector('#appearance-status').textContent.startsWith('已预览')"), 'native picker imports the CSS theme')
      await run(`{
        for (const [selector, value] of [['#appearance-mode','light'], ['#appearance-size','20']]) {
          const control = document.querySelector(selector);
          control.value = value;
          control.dispatchEvent(new Event('input', { bubbles: true }));
        }
        document.querySelector('#appearance-exports').click();
        document.querySelector('#appearance-apply').click();
      }`)
      await until(async () => !!(await fs.readFile(path.join(userData, 'Appearance.json'), 'utf8').catch(() => '')), 'theme preferences persisted')
      Menu.getApplicationMenu().items.find(item => item.label === '文件').submenu.items.find(item => item.label === '导出')
        .submenu.items.find(item => item.label === 'HTML…').click()
      const html = await until(() => fs.readFile(path.join(root, '结果.html'), 'utf8').catch(() => ''), 'themed HTML exported')
      assert.ok(html.includes('--paper-focus:#6e3224') && !html.includes('example.invalid'))
    }
    await until(() => run(`getComputedStyle(document.querySelector('.tiptap h1')).color === 'rgb(110, 50, 36)'
      && getComputedStyle(document.querySelector('.tiptap')).fontSize === '20px'`), 'persisted theme and manual size reach the document')
    assert.equal(await fs.readFile(original, 'utf8'), before)
    console.log(mode === 'theme' ? 'PASS Electron native menu, CSS picker, appearance persistence and themed HTML' : 'PASS a fresh Electron launch restores the applied theme and typography')
    app.exit(0)
    return
  }
  if (mode === 'compat') {
    assert.equal(await run("document.querySelectorAll('.tiptap .mose-alert').length"), 5)
    assert.equal(await run("document.querySelector('.tiptap mark')?.textContent"), '这一段')
  }
  if (mode === 'navigation') {
    await until(() => run("document.querySelectorAll('.mose-toc a').length === 8"), 'both inline TOCs are populated')
    const reading = Menu.getApplicationMenu().items.find(item => item.label === '显示')
      .submenu.items.find(item => item.label === '切换只读阅读')
    window.focus()
    app.focus({ steal: true })
    await until(() => BrowserWindow.getFocusedWindow()?.id === window.id, 'editor focus for reading mode')
    reading.click()
    await until(() => run("!document.querySelector('.tiptap').isContentEditable"), 'the native menu locks rich editing')
    reading.click()
    await until(() => run("document.querySelector('.tiptap').isContentEditable"), 'editing returns after leaving read mode')
  }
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
  if (mode === 'raster') {
    let exportError
    const requestedWidth = Number(process.argv[4] || 960)
    dialog.showMessageBox = async (_parent, options) => {
      exportError = options.detail
      return { response: 0 }
    }
    const pngItem = exportMenu.items.find(item => item.label === 'PNG 图片…')
    const jpgItem = exportMenu.items.find(item => item.label === 'JPG 图片…')
    const pickWidth = async (item, width) => {
      window.focus()
      app.focus({ steal: true })
      await until(() => BrowserWindow.getFocusedWindow()?.id === window.id, 'editor focus for the raster command')
      item.click()
      await until(() => run("document.querySelector('#raster-dialog').open"), 'image width dialog')
      await run(`document.querySelector('#raster-width').value = ${width}; document.querySelector('#raster-dialog button[value=continue]').click()`)
    }
    assert.ok(pngItem && jpgItem, 'native export menu exposes PNG and JPG')
    await pickWidth(pngItem, requestedWidth)
    const png = await until(() => fs.readFile(path.join(root, '结果.png')).catch(() => null), 'PNG export file')
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    await until(() => BrowserWindow.getAllWindows().length === 1, 'PNG export renderer closed')
    await pickWidth(jpgItem, requestedWidth)
    const jpg = await until(() => fs.readFile(path.join(root, '结果.jpg')).catch(() => null), 'JPG export file')
    assert.equal(jpg.subarray(0, 2).toString('hex'), 'ffd8')
    await until(() => BrowserWindow.getAllWindows().length === 1, 'JPG export renderer closed')
    await run("{ const field=document.querySelector('#markdown'); field.value="
      + JSON.stringify(after.repeat(8)) + "; field.dispatchEvent(new Event('input',{bubbles:true})); }")
    await pickWidth(pngItem, requestedWidth)
    assert.match(await until(() => exportError, 'oversized export error'), /超过.*像素.*PDF/)
    assert.deepEqual(await fs.readFile(path.join(root, '结果.png')), png, 'the rejected export does not overwrite an existing image')
    assert.equal(await fs.readFile(original, 'utf8'), before)
    console.log('PASS Electron native menu exports PNG/JPG, preserves Markdown and rejects oversized output without overwriting')
    app.exit(0)
    return
  }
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
  assert.match(html, /只存在于未保存草稿中的工作/)
  if (mode === 'compat') {
    assert.equal((html.match(/<aside class="mose-alert" data-mose-alert="(?:note|tip|important|warning|caution)"/g) || []).length, 5)
    assert.match(html, /<mark>这一段<\/mark>/)
    assert.equal(await fs.readFile(original, 'utf8'), before)
    console.log('PASS Electron exports the five callouts and highlight even while editing in source mode')
    app.exit(0)
    return
  }
  if (mode === 'navigation') {
    assert.equal((html.match(/<nav class="mose-toc"/g) || []).length, 2)
    assert.match(html, /id="核对-2"/)
    assert.match(html, /<sub>2<\/sub>/)
    assert.match(html, /<sup>2<\/sup>/)
    assert.equal(await fs.readFile(original, 'utf8'), before)
    console.log('PASS Electron native read-mode menu and export of linked TOC and typographic scripts')
    app.exit(0)
    return
  }
  assert.match(html, /<svg/)
  window.focus()
  app.focus({ steal: true })
  await until(() => BrowserWindow.getFocusedWindow()?.id === window.id, 'editor focus for the PDF command')
  dialog.showMessageBox = async (_parent, options) => {
    console.error('PDF export reported:', options.detail || options.message)
    return { response: 0 }
  }
  exportMenu.items.find(item => item.label === 'PDF…').click()
  const pdf = await until(() => fs.readFile(path.join(root, '结果.pdf')).catch(() => null), 'PDF export file')
  assert.equal(pdf.subarray(0, 4).toString(), '%PDF')
  assert.equal(await fs.readFile(original, 'utf8'), before)
  console.log('PASS Electron shell exports HTML and PDF and leaves the edited Markdown file untouched')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
