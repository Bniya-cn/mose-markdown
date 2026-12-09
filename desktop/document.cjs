const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const bom = Buffer.from([0xef, 0xbb, 0xbf])
function decode(bytes) {
  const marked = bytes.subarray(0, 3).equals(bom)
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(marked ? bytes.subarray(3) : bytes)
  const types = new Set(raw.match(/\r\n|\n|\r/g))
  return { bytes, marked, lineEnding: types.size === 1 ? [...types][0] : '\n', text: raw.replace(/\r\n?|\n/g, '\n') }
}
function encode(text, base) {
  if (text === base.text) return base.bytes
  const result = Buffer.from(text.replace(/\n/g, base.lineEnding))
  return base.marked ? Buffer.concat([bom, result]) : result
}
async function saveFile(target, bytes, expected) {
  const temporary = path.join(path.dirname(target), '.mose-' + randomUUID() + '.tmp')
  try {
    await fs.writeFile(temporary, bytes, { flag: 'wx' })
    if (expected && !(await fs.readFile(target)).equals(expected)) {
      throw new Error('文件已被其他程序更改。请使用「另存为」保留这次编辑。')
    }
    await fs.rename(temporary, target)
  } finally {
    await fs.rm(temporary, { force: true })
  }
}
module.exports = { decode, encode, saveFile }
