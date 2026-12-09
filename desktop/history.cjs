const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID, createHash } = require('node:crypto')
const { saveFile } = require('./document.cjs')
const singleLimit = 4 * 1024 * 1024
const historyLimit = 16 * 1024 * 1024

class HistoryStore {
  constructor(root) { this.root = root }
  pathFor(file) {
    const id = createHash('sha256').update(path.resolve(file)).digest('hex')
    return path.join(this.root, id + '.json')
  }
  async entries(file) {
    try {
      const values = JSON.parse(await fs.readFile(this.pathFor(file), 'utf8'))
      return Array.isArray(values) ? values : []
    } catch (error) {
      if (error.code === 'ENOENT') return []
      throw error
    }
  }
  async remember(file, previous, current) {
    if (current.length > singleLimit) return false
    const items = await this.entries(file)
    for (const bytes of [previous, current]) {
      if (!bytes || bytes.length > singleLimit) continue
      const data = bytes.toString('base64')
      if (items.at(-1)?.data === data) continue
      const version = { id: randomUUID(), updated: Date.now(), data, size: bytes.length }
      items.push(version)
    }
    const recent = []
    let size = 0
    for (const record of items.reverse()) {
      size += record.size
      if (size > historyLimit || recent.length === 30) break
      recent.push(record)
    }
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 })
    await saveFile(this.pathFor(file), Buffer.from(JSON.stringify(recent.reverse())))
    return true
  }
}
module.exports = { HistoryStore, singleLimit }
