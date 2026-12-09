const fs = require('node:fs/promises')
const path = require('node:path')
const { createHash } = require('node:crypto')

const maxImage = 16 * 1024 * 1024
const maxBatch = 24 * 1024 * 1024
const maxCount = 6
const extensions = ['png', 'jpg', 'jpeg', 'gif', 'webp']
const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

function imageAttachment(name, data) {
  if (data.length < 12 || data.length > maxImage) return null
  const ext = data.subarray(0, 8).equals(pngHeader) ? 'png'
    : data[0] === 255 && data[1] === 216 && data[2] === 255 ? 'jpg'
    : ['GIF87a', 'GIF89a'].includes(data.toString('ascii', 0, 6)) ? 'gif'
    : data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP' ? 'webp' : null
  if (!ext) return null
  const alt = path.parse(String(name).slice(0, 300)).name.replace(/[\[\]\\\u0000-\u001f\u007f]/g, '').trim().slice(0, 80) || '图片'
  const filename = 'mose-' + createHash('sha256').update(data).digest('hex').slice(0, 32) + '.' + ext
  return { data, filename, alt }
}

async function readAttachment(file) {
  const info = await fs.stat(file)
  if (!info.isFile() || info.size > maxImage) return null
  return imageAttachment(path.basename(file), await fs.readFile(file))
}

async function writeAttachment(document, attachment) {
  const parent = await fs.realpath(path.dirname(document))
  const assets = path.join(parent, 'assets')
  await fs.mkdir(assets, { recursive: true })
  const info = await fs.lstat(assets)
  if (!info.isDirectory() || info.isSymbolicLink() || path.relative(assets, await fs.realpath(assets)) !== '') {
    throw new Error('资源文件夹 assets 不能是链接或快捷方式。')
  }
  const file = path.join(assets, attachment.filename)
  try { await fs.writeFile(file, attachment.data, { flag: 'wx' }) }
  catch (error) {
    if (error.code !== 'EEXIST') throw error
    const existing = await fs.lstat(file)
    if (!existing.isFile() || existing.isSymbolicLink() || existing.size !== attachment.data.length
      || !attachment.data.equals(await fs.readFile(file))) throw new Error('目标资源文件夹中有不同的同名图片，请另选保存位置。')
  }
  return { path: 'assets/' + attachment.filename, alt: attachment.alt }
}

async function copyAttachments(source, target, markdown) {
  if (!source || path.dirname(source) === path.dirname(target)) return
  const names = new Set([...markdown.matchAll(/(?:^|[\s(<])(?:\.\/)?assets\/(mose-[\da-f]{32}\.(?:png|jpg|gif|webp))(?=$|[\s)>])/g)].map(hit => hit[1]))
  if (!names.size) return
  const parent = await fs.realpath(path.dirname(source)).catch(() => null)
  if (!parent) return
  const directory = path.join(parent, 'assets')
  const actual = await fs.realpath(directory).catch(() => null)
  if (!actual || path.relative(directory, actual) !== '') return
  for (const name of names) {
    const file = path.join(directory, name)
    if (!(await fs.lstat(file).catch(() => null))?.isFile()) continue
    const attachment = await readAttachment(file)
    if (attachment?.filename === name) await writeAttachment(target, attachment)
  }
}

module.exports = { maxImage, maxBatch, maxCount, extensions, imageAttachment, readAttachment, writeAttachment, copyAttachments }
