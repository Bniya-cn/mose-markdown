const { app, BrowserWindow, Menu, dialog } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')

const original = path.resolve(process.argv[2])
const root = path.dirname(original)
const fixture = path.join(root, '截图.png')
const archived = path.join(root, '归档', '带图.md')
const newDocument = path.join(root, '另一个目录', '新文档.md')
let fileTarget = archived
let cancelSave = false
app.setPath('userData', path.join(root, 'user-data'))
dialog.showOpenDialog = async (_win, options) => {
  assert.equal(options.title, '插入本地图片')
  return { canceled: false, filePaths: [fixture] }
}
dialog.showSaveDialog = async () => ({ canceled: cancelSave, filePath: fileTarget })
dialog.showMessageBox = async (_win, options) => {
  if (options.type === 'question') return { response: 2 }
  console.error(options.detail || options.message)
  return { response: 0 }
}
require('../build/electron-app/main.cjs')

async function until(check, label) {
  const deadline = Date.now() + 12000
  while (Date.now() < deadline) {
    const result = await check()
    if (result) return result
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  throw new Error('Timed out: ' + label)
}

app.whenReady().then(async () => {
  await fs.mkdir(path.dirname(archived))
  await fs.mkdir(path.dirname(newDocument))
  const editor = await until(() => BrowserWindow.getAllWindows()[0], 'existing document')
  const run = script => editor.webContents.executeJavaScript(script)
  const menu = Menu.getApplicationMenu().items.find(item => item.label === '文件').submenu.items
  const before = await fs.readFile(original, 'utf8')
  await until(() => run("window.moshu?.text().includes('现有正文') && document.querySelector('.tiptap').isContentEditable"), 'existing Markdown loaded')
  editor.focus()
  app.focus({ steal: true })
  await until(() => BrowserWindow.getFocusedWindow()?.id === editor.id, 'focus for image picker')
  menu.find(item => item.label === '插入本地图片…').click()
  try {
    await until(() => run("document.querySelector('figure img')?.naturalWidth === 24"), 'native image picker results render')
  } catch (error) {
    console.error('Image picker state:', await run(`{
      const image = document.querySelector('figure img');
      ({ text: window.moshu.text(), notice: document.querySelector('#link-notice').textContent,
         image: image && [image.src, image.complete, image.naturalWidth],
         unavailable: document.querySelector('figure[data-unavailable]')?.textContent });
    }`), await fs.readdir(path.join(root, 'assets')).catch(() => []))
    throw error
  }
  const withImage = await run('window.moshu.text()')
  const match = withImage.match(/assets\/mose-[\da-f]{32}\.png/)
  assert.ok(match && withImage.includes('现有正文'))
  const png = await fs.readFile(fixture)
  assert.deepEqual(await fs.readFile(path.join(root, match[0])), png)
  editor.focus()
  app.focus({ steal: true })
  await until(() => BrowserWindow.getFocusedWindow()?.id === editor.id, 'focus for Save As')
  menu.find(item => item.label === '另存为…').click()
  await until(async () => await fs.readFile(archived, 'utf8').catch(() => '') === withImage, 'saved copy')
  assert.deepEqual(await fs.readFile(path.join(path.dirname(archived), match[0])), png)
  assert.equal(await fs.readFile(original, 'utf8'), before)

  menu.find(item => item.label === '新建').click()
  const draft = await until(() => BrowserWindow.getAllWindows().find(win => win.id !== editor.id), 'untitled image document')
  await until(() => draft.webContents.executeJavaScript('!!window.moshu'), 'untitled editor loaded')
  fileTarget = newDocument
  cancelSave = true
  const drop = `{
    const file = new File([Uint8Array.from(atob('${png.toString('base64')}'), c=>c.charCodeAt(0))], '截图.png', {type:'image/png'});
    const transfer = new DataTransfer(); transfer.items.add(file);
    const area = document.querySelector('#markdown');
    area.dispatchEvent(new DragEvent('drop', {dataTransfer: transfer, bubbles:true, cancelable:true}));
  }`
  await draft.webContents.executeJavaScript('window.moshu.mode()')
  await draft.webContents.executeJavaScript(drop)
  await until(() => draft.webContents.executeJavaScript("document.querySelector('#link-notice').textContent.includes('已取消保存')"), 'untitled insertion cancellation')
  assert.equal(await draft.webContents.executeJavaScript('window.moshu.text()'), '')
  assert.deepEqual(await fs.readdir(path.dirname(newDocument)), [])
  cancelSave = false
  await draft.webContents.executeJavaScript(drop)
  await until(() => draft.webContents.executeJavaScript("window.moshu.text().includes('assets/mose-')"), 'source drop after choosing a save location')
  assert.deepEqual(await fs.readFile(path.join(path.dirname(newDocument), match[0])), png)
  console.log('PASS Electron native picker, image display, Save As portability, untitled cancellation and source drop')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
