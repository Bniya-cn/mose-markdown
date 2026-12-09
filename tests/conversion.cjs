const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const http = require('node:http')
const { unzipSync } = require('fflate')
const { formats, findPandoc, verifyPandoc, importDocument, exportDocument } = require('../build/electron-app/conversion.cjs')

test('all formats export offline; EPUB and ODT round-trip portable images, math and body', async (t) => {
  const tool = await findPandoc()
  if (!tool) return t.skip('Optional Pandoc is not installed')
  await verifyPandoc(tool)
  await assert.rejects(verifyPandoc(process.execPath), /Pandoc 3/)
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'mose-conversion-test-'))
  t.after(() => fs.rm(folder, { recursive: true, force: true }))
  const html = await fs.readFile(path.join(__dirname, 'conversion.html'), 'utf8')
  let requests = 0
  const server = http.createServer((_req, res) => { requests++; res.end() })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))
  const remote = 'http://127.0.0.1:' + server.address().port + '/private.png'
  const titles = { epub: /离线阅读/, odt: /结构核对/, rtf: /\\pngblip/, tex: /\\includegraphics(?:\[[^\]]*\])?\{mose-assets\//,
    org: /\* 迁移一个本地文档/, rst: /迁移一个本地文档/, opml: /<outline/, mediawiki: /迁移一个本地文档/, textile: /迁移一个本地文档/ }
  for (const format of formats.filter(format => format.writer)) {
    const target = path.join(folder, '选择的 输出.' + format.extension)
    await exportDocument(tool, format, '本地档案', html + (format.extension === 'epub' ? '<img src="' + remote + '">' : ''), target)
    const bytes = await fs.readFile(target)
    if (['epub', 'odt'].includes(format.extension)) {
      const zip = unzipSync(bytes)
      assert.equal(String(Buffer.from(zip.mimetype)), format.extension === 'epub'
        ? 'application/epub+zip' : 'application/vnd.oasis.opendocument.text')
      assert(Object.keys(zip).some(entry => entry.endsWith('.png')))
      const contents = Object.entries(zip).filter(([entry]) =>
        format.extension === 'epub' ? entry.endsWith('.xhtml') : entry === 'content.xml')
        .map(([, value]) => Buffer.from(value).toString()).join('')
      assert.match(contents, titles[format.extension])
      const roundtrip = await importDocument(tool, target, folder)
      const text = await fs.readFile(roundtrip, 'utf8')
      assert.match(text, /墨色保留可编辑的段落/)
      assert.match(text, /\\frac\{1\}\{2\}/)
      assert.match(text, /\]\(assets\/.+\.png\)/)
    } else {
      const output = bytes.toString('utf8')
      assert(titles[format.extension].test(output), format.extension + ' output is missing the expected structure')
      assert(!output.includes('data:image/png;base64,'))
      if (format.extension === 'tex') assert((await fs.readFile(path.join(folder, 'mose-assets', 'embedded-1.png'))).subarray(1, 4).equals(Buffer.from('PNG')))
    }
  }
  const original = path.join(folder, '带图片.html')
  await fs.writeFile(original, html + '<img src="' + remote + '" alt="原远程链接">')
  const first = await importDocument(tool, original, folder)
  const second = await importDocument(tool, original, folder)
  assert.notEqual(first, second)
  assert.match(await fs.readFile(first, 'utf8'), /assets\/embedded-1\.png/)
  assert.deepEqual(await fs.readFile(original, 'utf8'), html + '<img src="' + remote + '" alt="原远程链接">')
  assert.equal(requests, 0, 'Pandoc does not contact the remote image URL when sandboxed')
  const broken = path.join(folder, '空档.epub')
  await fs.writeFile(broken, 'not a zip')
  await assert.rejects(importDocument(tool, broken, folder), /无法转换/)
  assert.equal((await fs.readdir(folder)).some(name => name.startsWith('.mose-import-') || name.startsWith('空档 - ')), false)
})
