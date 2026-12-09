const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const idFormat = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

class DraftStore {
  constructor(folder) { this.folder = folder }
  source(id) {
    if (!idFormat.test(id)) throw new Error('草稿标识无效。')
    return path.join(this.folder, id + '.json')
  }
  read(id) {
    try {
      const value = JSON.parse(fs.readFileSync(this.source(id), 'utf8'))
      return value.id === id && typeof value.name === 'string' && typeof value.text === 'string'
        && Number.isFinite(value.updated) ? value : null
    } catch { return null }
  }
  list() {
    let contents
    try { contents = fs.readdirSync(this.folder) } catch (error) { if (error.code === 'ENOENT') return []; throw error }
    return contents.filter(file => file.endsWith('.json')).map(file => this.read(file.slice(0, -5))).filter(Boolean)
      .sort((a, b) => b.updated - a.updated)
  }
  write(draft) {
    const target = this.source(draft.id)
    fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 })
    const temporary = path.join(this.folder, '.' + randomUUID())
    try {
      fs.writeFileSync(temporary, JSON.stringify(draft), { flag: 'wx', mode: 0o600 })
      fs.renameSync(temporary, target)
    } finally { fs.rmSync(temporary, { force: true }) }
  }
  remove(id, updated) {
    if (updated !== undefined && this.read(id)?.updated !== updated) return
    fs.rmSync(this.source(id), { force: true })
  }
}
module.exports = { DraftStore }
