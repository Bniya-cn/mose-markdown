const fs = require('node:fs/promises')
const path = require('node:path')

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

async function createExportHTML(snapshot, source) {
  const [template, css] = await Promise.all([fs.readFile(path.join(resources, 'export.html'), 'utf8'), cssForDocument()])
  let content = snapshot.body
  for (let i = 0; i < snapshot.assets.length; i++) {
    const image = await readDocumentImage(source, snapshot.assets[i])
    const value = image ? ' src="data:' + image.contentType + ';base64,' + image.data.toString('base64') + '"' : ''
    content = content.replaceAll(' src="mose-asset:' + i + '"', value)
  }
  const pieces = { TITLE: snapshot.title, CSS: css, BODY: content }
  return template.replace(/%%MOSE_(TITLE|CSS|BODY)%%/g, (_, key) => pieces[key])
}
module.exports = { createExportHTML, readDocumentImage }
