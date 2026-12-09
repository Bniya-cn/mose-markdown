import { readFileSync, readdirSync } from 'node:fs'

const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
const notices = new Map()
for (const [path, meta] of Object.entries(lock.packages)) {
  if (!path || meta.dev) continue
  const files = readdirSync(path).filter(name => /^(?:licen[cs]e|notice|third_party_licenses)(?:\.|$)/i.test(name))
  if (path === 'node_modules/isarray' && files.length === 0) {
    const notice = readFileSync(path + '/README.md', 'utf8').split('## License')[1]?.trim()
    if (!notice?.includes('Permission is hereby granted')) throw new Error('Missing license notice: ' + path)
    notices.set(notice, ['isarray@' + meta.version])
    continue
  }
  if (files.length === 0) throw new Error('Missing license notice: ' + path)
  const name = path.split('node_modules/').at(-1) + '@' + meta.version
  for (const file of files) {
    const content = readFileSync(path + '/' + file, 'utf8').trim()
    const packages = notices.get(content) ?? []
    packages.push(name)
    notices.set(content, packages)
  }
}
console.log('Third-party notices for the bundled Markdown editor\n')
const sequenceLicense = readFileSync('web/vendor/js-sequence-diagrams/LICENSE', 'utf8').trim()
console.log('js-sequence-diagrams@2.0.1 (upstream GitHub build, font data removed)\n' + '='.repeat(48) + '\n' + sequenceLicense + '\n')
for (const [notice, packages] of notices) {
  console.log(packages.join(', ') + '\n' + '='.repeat(48) + '\n' + notice + '\n')
}
