import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { packager } from '@electron/packager'

const manifest = JSON.parse(await readFile('package.json', 'utf8'))
const arch = process.argv.includes('--arm64') ? 'arm64' : 'x64'
const stageOnly = process.argv.includes('--stage')
const dir = path.resolve(stageOnly ? 'build/electron-app' : 'build/electron-app-' + arch)
await mkdir(dir, { recursive: true })
await cp('build/web', path.join(dir, 'web'), { recursive: true })
for (const name of ['main.cjs', 'preload.cjs', 'document.cjs', 'workspace.cjs', 'export.cjs', 'import.cjs', 'conversion.cjs', 'drafts.cjs', 'history.cjs', 'attachments.cjs']) await cp(path.join('desktop', name), path.join(dir, name))
await cp('build/web/search-runtime.cjs', path.join(dir, 'search-engine.cjs'))
await writeFile(path.join(dir, 'package.json'), JSON.stringify({
  name: 'mose', version: manifest.version, productName: '墨色', author: 'Mose', main: 'main.cjs',
}))
await writeFile(path.join(dir, 'THIRD-PARTY.txt'), execFileSync(process.execPath, ['third-party.mjs']))
if (stageOnly) {
  console.log(dir)
} else {
  const locations = await packager({
    dir, name: 'Mose', platform: 'win32', arch,
    electronVersion: manifest.devDependencies.electron, appVersion: manifest.version,
    out: 'build/windows', asar: true, prune: false, overwrite: true,
    download: { cacheRoot: path.resolve('build/electron-cache') },
  })
  console.log(locations)
}
