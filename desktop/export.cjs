const fs = require('node:fs/promises')
const path = require('node:path')
const { nativeImage } = require('electron')

const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.heic': 'image/heic' }
const resources = path.join(__dirname, 'web')

async function readDocumentImage(documentFile, encoded) {
  if (!documentFile || !encoded) return null
  try {
    const raw = decodeURIComponent(encoded)
    let relative
    try { relative = decodeURIComponent(raw) } catch { relative = raw }
    if (!relative || path.isAbsolute(relative)) return null
    const parent = await fs.realpath(path.dirname(documentFile))
    const file = await fs.realpath(path.resolve(parent, relative))
    const distance = path.relative(parent, file)
    const contentType = mime[path.extname(file).toLowerCase()]
    if (!distance || distance.startsWith('..' + path.sep) || distance === '..' || path.isAbsolute(distance) || !contentType) return null
    const stat = await fs.stat(file)
    if (stat.isFile() && stat.size <= 16 * 1024 * 1024) return { data: await fs.readFile(file), contentType }
  } catch { /* Missing images are left as alt text. */ }
  return null
}

let packedStyles
async function cssForDocument() {
  if (!packedStyles) {
    packedStyles = (async () => {
      const [style, katex] = await Promise.all(['export.css', 'katex.min.css'].map(name => fs.readFile(path.join(resources, name), 'utf8')))
      const fonts = [...new Set([...katex.matchAll(/url\(fonts\/([\w-]+\.woff2)\)/g)].map(match => match[1]))]
      let css = katex.replace(/,url\(fonts\/[\w-]+\.(woff|ttf)\)\s*format\("[a-z]+([0-9])?"\)/g, '')
      const embedded = await Promise.all(fonts.map(async file => (await fs.readFile(path.join(resources, 'fonts', file))).toString('base64')))
      fonts.forEach((file, i) => {
        css = css.replaceAll('url(fonts/' + file + ')', 'url(data:font/woff2;base64,' + embedded[i] + ')')
      })
      return css + '\n' + style
    })()
  }
  return packedStyles
}

async function createExportHTML(snapshot, source, styled = true) {
  const [template, css] = await Promise.all([fs.readFile(path.join(resources, 'export.html'), 'utf8'), styled ? cssForDocument() : ''])
  let content = snapshot.body
  for (let i = 0; i < snapshot.assets.length; i++) {
    const image = await readDocumentImage(source, snapshot.assets[i])
    const value = image ? ' src="data:' + image.contentType + ';base64,' + image.data.toString('base64') + '"' : ''
    content = content.replaceAll(' src="mose-asset:' + i + '"', value)
  }
  const appearance = styled && typeof snapshot.appearanceCSS === 'string' && snapshot.appearanceCSS.length < 400000
    ? snapshot.appearanceCSS.replaceAll('<', '\\3c ') : ''
  const pieces = { TITLE: snapshot.title, CSS: css + '\n' + appearance, BODY: content }
  return template.replace(/%%MOSE_(TITLE|CSS|BODY)%%/g, (_, key) => pieces[key])
}
async function captureExportImage(contents, format, expectedWidth) {
  const prepare = await fs.readFile(path.join(resources, 'export-image-layout.js'), 'utf8')
  const { width, height } = await contents.executeJavaScript('(' + prepare + ')()')
  if (width !== expectedWidth || !Number.isInteger(height) || height > 16000 || height < 1) {
    throw new Error(height > 16000 ? '长图超过 16000 像素。请分段导出，或改用 PDF。' : '无法确定导出图片的尺寸。')
  }
  const bitmap = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y += 720) {
    const rows = Math.min(720, height - y)
    const actual = await contents.executeJavaScript(`(async () => {
      window.scrollTo(0, ${y});
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return Math.round(window.scrollY);
    })()`)
    if (actual !== y) throw new Error('长图定位失败，未保存不完整的图片。')
    const tile = await contents.capturePage({ x: 0, y: 0, width, height: rows }, { stayHidden: true })
    if (tile.isEmpty()) throw new Error('尚未捕获导出页面。')
    let pixels = tile.toBitmap()
    if (pixels.length !== width * rows * 4) {
      // A high DPI display can supply a larger representation for the same viewport.
      const atOneX = nativeImage.createFromBuffer(tile.toPNG()).resize({ width, height: rows, quality: 'best' })
      pixels = atOneX.toBitmap()
    }
    if (pixels.length !== width * rows * 4) throw new Error('导出图片尺寸异常。')
    pixels.copy(bitmap, y * width * 4)
  }
  const image = nativeImage.createFromBitmap(bitmap, { width, height, scaleFactor: 1 })
  if (image.isEmpty()) throw new Error('无法合成长图。')
  return format === 'jpg' ? image.toJPEG(92) : image.toPNG()
}

module.exports = { createExportHTML, readDocumentImage, captureExportImage }
