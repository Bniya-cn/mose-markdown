const fs = require('node:fs/promises')
const path = require('node:path')

const supported = new Set(['png', 'jpg', 'gif', 'webp', 'avif', 'heic'])

async function readWord(source) {
  const stat = await fs.stat(source)
  if (!stat.isFile() || stat.size > 24 * 1024 * 1024 || path.extname(source).toLowerCase() !== '.docx') {
    throw new Error('请选择 24 MiB 以内的 .docx 文件。')
  }
  return (await fs.readFile(source)).toString('base64')
}

function importName(source) {
  let name = path.basename(source, path.extname(source)).replace(/[\x00-\x1f<>:"/\\|?*]/g, '_')
    .replace(/^[ .]+|[ .]+$/g, '').slice(0, 80) || '文稿'
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)) name = '_' + name
  return name
}

async function reserveImportFolder(destination, name, label) {
  for (let i = 1; i <= 100; i++) {
    const candidate = path.join(destination, name + ' - ' + label + ' 导入' + (i === 1 ? '' : ' ' + i))
    try {
      await fs.mkdir(candidate)
      return candidate
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
  throw new Error('存在太多同名导入，请选择另一个输出目录。')
}

async function saveWordImport(source, destination, imported) {
  const name = importName(source)
  const folder = await reserveImportFolder(destination, name, 'Word')
  try {
    if (imported.images.length) await fs.mkdir(path.join(folder, 'assets'))
    for (const [index, image] of imported.images.entries()) {
      if (!supported.has(image.extension)) throw new Error('导入的图片格式无效。')
      await fs.writeFile(path.join(folder, 'assets', 'image-' + (index + 1) + '.' + image.extension),
        Buffer.from(image.data, 'base64'), { flag: 'wx' })
    }
    const file = path.join(folder, name + '.md')
    await fs.writeFile(file, imported.text, { flag: 'wx' })
    return file
  } catch (error) {
    await fs.rm(folder, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}

module.exports = { readWord, saveWordImport, importName, reserveImportFolder }
