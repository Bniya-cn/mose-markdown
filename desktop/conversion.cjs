const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { importName, reserveImportFolder } = require('./import.cjs')
const { saveFile } = require('./document.cjs')
const formats = require('./web/conversion-formats.json')
const execute = promisify(execFile)
const markdown = 'markdown-raw_html-native_divs-native_spans-fenced_divs-bracketed_spans-link_attributes'
const limit = 24 * 1024 * 1024
const imageData = 'data:image/(png|jpeg|gif|webp|avif|heic);base64,([A-Za-z0-9+/=]+)'
const embeddedMarkdown = new RegExp('(\\]\\()' + imageData, 'g')
const embeddedHTML = new RegExp('(src=")' + imageData, 'g')

async function writeImageLinks(text, matches, assets) {
  const directory = path.basename(assets)
  for (const [index, [match, lead, ext, base64]] of matches.entries()) {
    const file = 'embedded-' + (index + 1) + '.' + (ext === 'jpeg' ? 'jpg' : ext)
    await fs.writeFile(path.join(assets, file), Buffer.from(base64, 'base64'), { flag: 'wx' })
    text = text.replace(match, lead + directory + '/' + file)
  }
  return text
}

async function findPandoc(platform = process.platform, environment = process.env) {
  const executable = platform === 'win32' ? 'pandoc.exe' : 'pandoc'
  const nativePaths = platform === 'win32'
    ? [environment['ProgramFiles'], environment['ProgramFiles(x86)'], environment.LOCALAPPDATA]
      .filter(Boolean).flatMap(root => [path.join(root, 'Pandoc'), path.join(root, 'Programs', 'Pandoc')])
    : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']
  for (const root of [...nativePaths, ...(environment.PATH || '').split(path.delimiter)]) {
    if (!path.isAbsolute(root)) continue
    const file = path.join(root, executable)
    if (await fs.stat(file).then(info => info.isFile(), () => false)) return file
  }
  return null
}

async function verifyPandoc(tool) {
  try {
    const { stdout } = await execute(tool, ['--version'], { windowsHide: true, timeout: 4500 })
    if (/^pandoc (?:[3-9]|[1-9][0-9]+)\./.test(stdout)) return
  } catch { /* The selected executable is missing or cannot start. */ }
  throw new Error('请选择可运行的 Pandoc 3 或更新版本。')
}

async function convert(tool, args, cwd) {
  try {
    await execute(tool, ['--sandbox', ...args], { cwd, timeout: 45000, windowsHide: true, maxBuffer: 1024 * 1024 })
  } catch (error) {
    if (error.killed) throw new Error('转换超时。请拆分文档后重试。')
    throw new Error('无法转换此文档。请确认文件没有损坏，并使用较新的 Pandoc。')
  }
}

async function importDocument(tool, source, destination) {
  const extension = path.extname(source).slice(1).toLowerCase()
  const format = formats.find(item => item.extension === extension)
  if (!format) throw new Error('此文件格式暂不支持导入。')
  const info = await fs.stat(source)
  if (!info.isFile() || info.size > limit) throw new Error('请选择 24 MiB 以内的原始文档。')
  const scratch = await fs.mkdtemp(path.join(destination, '.mose-import-'))
  const name = importName(source)
  let folder
  try {
    await convert(tool, ['--from=' + format.reader, '--to=' + markdown, '--wrap=none', '--markdown-headings=atx',
      '--extract-media=assets', '--output=result.md', '--', source], scratch)
    const result = path.join(scratch, 'result.md')
    const text = await fs.readFile(result, 'utf8')
    if (!text.trim()) throw new Error('没有读到可导入的正文。')
    const images = [...text.matchAll(embeddedMarkdown)]
    if (images.length) {
      const assets = path.join(scratch, 'assets')
      await fs.mkdir(assets, { recursive: true })
      await fs.writeFile(result, await writeImageLinks(text, images, assets), 'utf8')
    }
    const hasAssets = await fs.stat(path.join(scratch, 'assets')).then(stat => stat.isDirectory(), () => false)
    folder = await reserveImportFolder(destination, name, extension.toUpperCase())
    if (hasAssets) await fs.rename(path.join(scratch, 'assets'), path.join(folder, 'assets'))
    const file = path.join(folder, name + '.md')
    await fs.rename(result, file)
    return file
  } catch (error) {
    if (folder) await fs.rm(folder, { recursive: true, force: true })
    throw error
  } finally {
    await fs.rm(scratch, { recursive: true, force: true })
  }
}

async function exportDocument(tool, format, title, html, target) {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'mose-convert-'))
  let sidecar
  try {
    if (!['epub', 'odt', 'rtf'].includes(format.extension)) {
      const images = [...html.matchAll(embeddedHTML)]
      if (images.length) {
        for (let i = 1; i <= 100; i++) {
          const candidate = path.join(path.dirname(target), i === 1 ? 'mose-assets' : 'mose-assets-' + i)
          try { await fs.mkdir(candidate); sidecar = candidate; break }
          catch (error) { if (error.code !== 'EEXIST') throw error }
        }
        if (!sidecar) throw new Error('此目录已有太多图片附件，请选择另一个导出目录。')
        html = await writeImageLinks(html, images, sidecar)
      }
    }
    await fs.writeFile(path.join(work, 'input.html'), html)
    const options = format.standalone ? ['--standalone', '--metadata=title:' + title, '--metadata=lang:zh-CN'] : []
    const filename = 'output.' + format.extension
    await convert(tool, ['--from=html', '--to=' + format.writer, ...options, '--output=' + filename, 'input.html'], work)
    await saveFile(target, await fs.readFile(path.join(work, filename)))
  } catch (error) {
    if (sidecar) await fs.rm(sidecar, { recursive: true, force: true })
    throw error
  } finally {
    await fs.rm(work, { recursive: true, force: true })
  }
}

module.exports = { formats, findPandoc, verifyPandoc, importDocument, exportDocument }
