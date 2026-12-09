import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileTheme } from '../web/theme-css.js'

test('Typora selectors, CSS variables, media rules and known classes stay inside the document', () => {
  const input = `
    :root { --paper-ink: #233341; }
    body { font-family: Georgia, serif; color: var(--paper-ink); }
    #write { max-width: 720px; }
    #write h1, h2 { color: #704219; border-bottom: 1px solid #ddd; }
    .md-fences { background: #efefef; }
    @media (prefers-color-scheme: dark) { #write h1 { color: white; } }
  `
  const light = compileTheme(input, 'light')
  assert.equal(light.width, 720)
  assert.match(light.css, /\.mose-document\.mose-document h1,\.mose-document\.mose-document h2/)
  assert.match(light.css, /\.mose-document\.mose-document pre\{background:#efefef\}/)
  assert(!light.css.includes('color:white'))
  assert(compileTheme(input, 'dark').css.includes('color:white'))
})

test('asset loading, unsafe variables and selectors outside the document are discarded', () => {
  const input = String.raw`
    @import "https://example.invalid/remote.css";
    @font-face { font-family: remote; src: url(file:///private/font.woff); }
    :root { --remote: u\72l(https://example.invalid); --safe: #123456; }
    #write { color: var(--safe); background-image: url(https://example.invalid/b); }
    h1 { background: image-set("https://example.invalid/d" 1x); font-family: "</style><script>", serif; }
    #write + .toolbar { color:red; }
    .toolbar, #workspace-tree { color: purple; visibility:hidden; }
    #write p { position:fixed; color: #132633; }
  `
  const theme = compileTheme(input)
  assert.equal(theme.rules, 3)
  assert(theme.skipped >= 7)
  assert(theme.css.includes('color:#132633'))
  assert.doesNotMatch(theme.css, /remote|url|https|script|toolbar|workspace|position|visibility|</)
  assert.equal(compileTheme('x'.repeat(300000)).rules, 0)
})
