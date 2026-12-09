const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const supported = /\.(md|markdown|mdown|mkd)$/i
const ignored = new Set(['node_modules', '.git'])
const maxFiles = 2500
const maxEntries = 15000

async function scanWorkspace(directory) {
  const root = await fs.realpath(directory)
  const pending = [root]
  const paths = []
  let visited = 0
  let limited = false
  while (pending.length && !limited) {
    const current = pending.pop()
    let entries
    try { entries = await fs.readdir(current, { withFileTypes: true }) }
    catch (error) {
      if (current === root) throw error
      continue
    }
    for (const item of entries) {
      if (++visited > maxEntries || paths.length === maxFiles) { limited = true; break }
      if (item.name.startsWith('.') || ignored.has(item.name) || item.isSymbolicLink()) continue
      const absolute = path.join(current, item.name)
      if (item.isDirectory() && !item.name.endsWith('.app')) pending.push(absolute)
      else if (item.isFile() && supported.test(item.name)) paths.push(path.relative(root, absolute).split(path.sep).join('/'))
    }
  }
  paths.sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }))
  const generation = randomUUID()
  const files = paths.map((relative, index) => ({ id: generation + '/' + index, relative }))
  return { root, files, lookup: new Map(files.map(file => [file.id, file.relative])),
    display: { name: path.basename(root) || root, files, limited } }
}

function relativeToRoot(root, file) {
  if (!file) return ''
  const relative = path.relative(root, file)
  return relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
    ? relative.split(path.sep).join('/') : ''
}

async function resolveWorkspaceFile(workspace, id) {
  const relative = workspace?.lookup.get(id)
  if (!relative) throw new Error('文件列表已变化，请刷新后再试。')
  const selected = path.join(workspace.root, ...relative.split('/'))
  const real = await fs.realpath(selected)
  if (relativeToRoot(workspace.root, real) !== relative || !(await fs.stat(real)).isFile()) {
    throw new Error('文件已移出此工作区或变为链接，请刷新后再试。')
  }
  return real
}
async function resolveLinkedMarkdown(from, encodedPath, workspace) {
  if (!from) throw new Error('请先保存当前文档，再打开相对链接。')
  let relative
  try { relative = decodeURIComponent(encodedPath) }
  catch { throw new Error('链接路径的编码无效。') }
  if (!relative || relative.startsWith('/') || /[\\:\u0000-\u001f\u007f<>|?*]/.test(relative))
    throw new Error('此链接需要使用相对文件路径。')
  if (!supported.test(relative)) throw new Error('此链接需要指向 Markdown 文档。')
  const directory = path.dirname(from)
  const inWorkspace = workspace && relativeToRoot(workspace.root, from)
  const root = inWorkspace ? workspace.root : directory
  const boundary = inWorkspace ? '链接目标超出当前工作区。' : '链接目标超出当前文档目录。'
  const candidate = path.resolve(directory, relative)
  if (!relativeToRoot(root, candidate)) throw new Error(boundary)
  const actual = await fs.realpath(candidate).catch(() => null)
  if (actual && !relativeToRoot(root, actual)) throw new Error(boundary)
  if (!actual || !supported.test(actual) || !(await fs.stat(actual).catch(() => null))?.isFile())
    throw new Error('找不到链接指向的 Markdown 文件。')
  return actual
}

module.exports = { scanWorkspace, resolveWorkspaceFile, relativeToRoot, resolveLinkedMarkdown }

async function searchWorkspace(workspace, query, caseSensitive, unsaved = new Map(), canceled = () => false) {
  const hits = []
  let skipped = 0
  let total = 0
  let limited = false
  if (!workspace || !query || query.length > 240) return { hits, skipped, limited }
  const expression = new RegExp(query.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'u' : 'iu')
  for (const file of workspace.files) {
    if (canceled()) return null
    if (hits.length >= 120 || total >= 64 * 1024 * 1024) { limited = true; break }
    try {
      const absolute = await resolveWorkspaceFile(workspace, file.id)
      let text = unsaved.get(absolute)
      if (text === undefined) {
        const meta = await fs.stat(absolute)
        if (meta.size > 4 * 1024 * 1024) { skipped++; continue }
        const bytes = await fs.readFile(absolute)
        total += bytes.length
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n?/g, '\n')
      } else {
        const size = Buffer.byteLength(text)
        if (size > 4 * 1024 * 1024) { skipped++; continue }
        total += size
      }
      const lines = text.split('\n')
      for (let i = 0; i < lines.length; i++) {
        const row = lines[i]
        const match = expression.exec(row)
        if (!match) continue
        const end = match.index + match[0].length
        hits.push({ id: file.id, relative: file.relative, line: i + 1, column: match.index, match: match[0],
          before: row.slice(Math.max(0, match.index - 42), match.index), after: row.slice(end, end + 72) })
        if (hits.length >= 120) { limited = true; break }
      }
    } catch { skipped++ }
  }
  return { hits, skipped, limited: limited || workspace.display.limited }
}
module.exports.searchWorkspace = searchWorkspace
