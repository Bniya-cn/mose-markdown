import { compileTheme, maxThemeBytes } from './theme-css.js'

const modes = ['system', 'light', 'dark']
const builtins = { mose: '墨色', white: '素白', book: '书页' }
const fonts = {
  auto: '跟随主题',
  sans: '-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif',
  serif: 'Georgia,"Songti SC","SimSun",serif',
  mono: 'ui-monospace,"SF Mono",Menlo,Consolas,monospace',
}
const palettes = {
  mose: [['#fffdf8','#272a24','#e4e2d8','#efeee7','#365c4b'],['#20231f','#eceee6','#3f463d','#2c332b','#a6cfb4']],
  white: [['#ffffff','#24292f','#d0d7de','#f4f6f8','#0753a0'],['#21262d','#e6edf3','#424a53','#2d333b','#9ac9ff']],
  book: [['#f8f2e7','#3b2d1e','#ded0b7','#eee3cf','#80532b'],['#28221c','#f0e2cb','#514438','#392f25','#eabf86']],
}
const defaultProfile = { mode: 'system', theme: 'mose', font: 'auto', size: 0, leading: 0, width: 0, paragraph: 0, exports: false, custom: [] }
const localKey = 'mose-appearance-v1'
const limits = { size: [12, 30], leading: [1.3, 2.5], width: [480, 1100], paragraph: [.25, 1.3] }
const encoder = new TextEncoder()

function normalize(value) {
  const next = { ...defaultProfile }
  if (!value || typeof value !== 'object') return next
  next.custom = (Array.isArray(value.custom) ? value.custom : []).slice(0, 5).filter(item =>
    item && /^[a-z0-9-]{1,64}$/.test(item.id) && typeof item.name === 'string' && typeof item.css === 'string'
    && item.css.length <= maxThemeBytes && encoder.encode(item.css).length <= maxThemeBytes
  ).map(({ id, name, css }) => ({ id, name: name.slice(0, 60), css }))
  if (modes.includes(value.mode)) next.mode = value.mode
  if (Object.hasOwn(builtins, value.theme) || next.custom.some(theme => theme.id === value.theme)) next.theme = value.theme
  if (Object.hasOwn(fonts, value.font)) next.font = value.font
  for (const [key, [min, max]] of Object.entries(limits)) {
    const number = value[key]
    if (typeof number === 'number' && Number.isFinite(number) && number >= min && number <= max) next[key] = number
  }
  next.exports = value.exports === true
  return next
}

export function setupAppearance(native) {
  const byId = id => document.getElementById(id)
  const dialog = byId('appearance-dialog')
  const form = byId('appearance-form')
  const message = byId('appearance-status')
  const style = document.createElement('style')
  document.head.append(style)
  const system = matchMedia('(prefers-color-scheme: dark)')
  let saved = normalize(null)
  let draft = null
  let cacheSource, cacheMode, cacheResult
  const darkMode = profile => profile.mode === 'dark' || (profile.mode === 'system' && system.matches)

  function themeStyle(profile, dark, exported = false) {
    const selected = profile.custom.find(item => item.id === profile.theme)
    const key = selected ? 'mose' : profile.theme
    const [background, text, line, code, accent] = palettes[key][+dark]
    const scope = '.mose-document.mose-document'
    const colorMode = dark ? 'dark' : 'light'
    let imported = { css: '', width: 0 }
    if (selected) {
      if (cacheSource !== selected.css || cacheMode !== colorMode) {
        cacheSource = selected.css
        cacheMode = colorMode
        cacheResult = compileTheme(selected.css, colorMode)
      }
      imported = cacheResult
    }
    let css = ''
    if (exported) css += 'html{color-scheme:' + colorMode + ';background:' + background + ';color:' + text + '}'
    if (exported || key !== 'mose') {
      css += scope + '{background-color:' + background + ';color:' + text + ';--accent:' + accent +
        ';--line:' + line + ';--code:' + code + ';--side:' + code + '}'
        + scope + ' :is(h1,h2,h3,h4,h5,h6){color:inherit;border-color:' + line + '}'
        + scope + ' a{color:' + accent + '}'
        + scope + ' :is(pre,code,th){background-color:' + code + '}'
        + scope + ' :is(td,th,hr){border-color:' + line + '}'
        + scope + ' blockquote{color:inherit;border-color:' + accent + '}'
    }
    if (key === 'book') css += scope + '{font-family:' + fonts.serif + ';line-height:1.95}'
    css += imported.css
    const font = profile.font === 'auto' ? '' : 'font-family:' + fonts[profile.font] + ';'
    const size = profile.size ? 'font-size:' + profile.size + 'px;' : ''
    const leading = profile.leading ? 'line-height:' + profile.leading + ';' : ''
    if (font || size || leading) css += scope + '{' + font + size + leading + '}'
    if (profile.paragraph) css += scope + ' > p{margin-block:' + profile.paragraph + 'em}'
    return { css, width: profile.width || imported.width }
  }

  function reflect(profile) {
    const dark = darkMode(profile)
    const { css, width } = themeStyle(profile, dark)
    const root = document.documentElement
    root.dataset.moseMode = dark ? 'dark' : 'light'
    root.dataset.mosePaper = Object.hasOwn(builtins, profile.theme) ? profile.theme : 'custom'
    style.textContent = css
    if (root.dataset.mosePaper === 'custom') {
      const document = byId('appearance-dialog').querySelector('.mose-document')
      const background = getComputedStyle(document).backgroundColor
      root.style.setProperty('--mose-imported-paper', background)
    } else root.style.removeProperty('--mose-imported-paper')
    if (width) root.style.setProperty('--mose-paper-width', 'calc(' + width + 'px + clamp(48px, 12vw, 136px))')
    else root.style.removeProperty('--mose-paper-width')
  }

  function fillControls() {
    const select = byId('appearance-theme')
    const themes = [...Object.entries(builtins), ...draft.custom.map(item => [item.id, item.name])]
    select.replaceChildren(...themes.map(([id, name]) => new Option(name, id)))
    for (const key of ['theme', 'mode', 'font', 'size', 'leading', 'width', 'paragraph']) byId('appearance-' + key).value = String(draft[key])
    byId('appearance-exports').checked = draft.exports
    byId('appearance-remove').hidden = !draft.custom.some(item => item.id === draft.theme)
  }

  function set(profile) {
    saved = normalize(profile)
    if (!dialog.open) reflect(saved)
  }

  function imported(name, css) {
    if (!draft) return
    if (typeof css !== 'string' || encoder.encode(css).length > maxThemeBytes) {
      message.textContent = '请选择 256 KiB 以内的 UTF-8 CSS 文件。'
      return
    }
    const light = compileTheme(css, 'light')
    const dark = compileTheme(css, 'dark')
    if (!light.rules && !dark.rules) {
      message.textContent = '这个文件没有可用的正文规则。可以试试含 #write、h1 或 blockquote 的 CSS。'
      return
    }
    if (draft.custom.length >= 5) {
      message.textContent = '最多保留五个自定义主题，可移除不再使用的主题后重试。'
      return
    }
    const id = 'custom-' + globalThis.crypto.randomUUID()
    draft.custom.push({ id, name: String(name).replace(/\.css$/i, '').slice(0, 60) || '自定义主题', css })
    draft.theme = id
    fillControls()
    reflect(draft)
    message.textContent = '已预览 ' + Math.max(light.rules, dark.rules) + ' 条正文规则；外部资源和界面规则会跳过。'
  }

  byId('appearance-pick').onclick = () => {
    if (native) native.postMessage({ action: 'appearancePick' })
    else byId('appearance-file').click()
  }
  byId('appearance-file').onchange = async event => {
    const file = event.target.files[0]
    event.target.value = ''
    if (!file) return
    if (file.size > maxThemeBytes) message.textContent = '请选择 256 KiB 以内的 UTF-8 CSS 文件。'
    else imported(file.name, await file.text())
  }
  byId('appearance-remove').onclick = () => {
    draft.custom = draft.custom.filter(item => item.id !== draft.theme)
    draft.theme = 'mose'
    fillControls()
    reflect(draft)
    message.textContent = '已从这次设置中移除，应用后保存。'
  }
  byId('appearance-reset').onclick = () => {
    draft = normalize({ custom: draft.custom })
    fillControls()
    reflect(draft)
    message.textContent = '已预览默认外观，保留已导入的 CSS 主题。'
  }
  byId('appearance-cancel').onclick = () => dialog.close()
  form.oninput = event => {
    const key = event.target.id.replace(/^appearance-/, '')
    if (Object.hasOwn(defaultProfile, key) && key !== 'custom') {
      draft[key] = key === 'exports' ? event.target.checked : Object.hasOwn(limits, key) ? Number(event.target.value) : event.target.value
      byId('appearance-remove').hidden = !draft.custom.some(item => item.id === draft.theme)
      reflect(draft)
    }
  }
  form.onsubmit = event => {
    event.preventDefault()
    saved = normalize(draft)
    const text = JSON.stringify(saved)
    if (native) native.postMessage({ action: 'appearanceSave', value: text })
    else {
      try { localStorage.setItem(localKey, text) } catch { /* A preview can run without persistent storage. */ }
    }
    dialog.close()
  }
  dialog.addEventListener('close', () => {
    draft = null
    reflect(saved)
  })
  system.addEventListener('change', () => reflect(draft || saved))
  if (!native) {
    try { saved = normalize(JSON.parse(localStorage.getItem(localKey))) } catch { /* Use defaults for a stale preview profile. */ }
    window.addEventListener('storage', event => {
      if (event.key === localKey) {
        try { set(JSON.parse(event.newValue)) } catch { /* Ignore an invalid external profile. */ }
      }
    })
  }
  reflect(saved)
  return {
    open() {
      if (dialog.open) return
      draft = normalize(saved)
      fillControls()
      message.textContent = ''
      dialog.showModal()
    },
    set,
    imported,
    error(text) { if (draft) message.textContent = text },
    exportCSS() { return saved.exports ? themeStyle(saved, darkMode(saved), true).css : '' },
  }
}
