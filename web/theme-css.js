import { generate, parse, walk } from 'css-tree'

export const maxThemeBytes = 256 * 1024
const scope = '.mose-document.mose-document'
const tags = new Set('html body article main aside div span p h1 h2 h3 h4 h5 h6 ul ol li table thead tbody tr th td blockquote hr pre code em strong b i a small mark sub sup dl dt dd img figure figcaption del s u kbd'.split(' '))
const classes = {
  'md-fences': 'pre', 'md-toc': '.mose-toc', 'md-table': 'table', 'md-alert': '.mose-alert',
  'md-footnote': '.source-reference', 'md-image': 'figure', 'md-math-block': '.mose-math-block',
}
const pseudos = new Set(['root', 'first-child', 'last-child', 'first-of-type', 'last-of-type', 'only-child', 'nth-child', 'nth-of-type', 'hover', 'focus-visible'])
const functions = new Set(['var', 'rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color', 'color-mix', 'calc', 'min', 'max', 'clamp', 'linear-gradient', 'radial-gradient'])
const properties = /^(?:color|background(?:-color)?|font(?:-family|-size|-weight|-style|-variant|-variant-numeric)?|line-height|letter-spacing|word-spacing|text-(?:align|transform|indent|decoration(?:-color|-style|-thickness|-line)?|underline-offset)|white-space|overflow-wrap|word-break|list-style-type|vertical-align|box-shadow|border(?:-collapse|-spacing|-radius|-(?:(?:top|right|bottom|left|inline-start|inline-end|block-start|block-end)(?:-color|-width|-style)?|color|width|style))?|(?:margin|padding)(?:-(?:top|right|bottom|left|inline(?:-start|-end)?|block(?:-start|-end)?))?)$/

function documentSelector(selector) {
  let result = ''
  let seenRoot = false
  let descendant = false
  let first = true
  for (const node of selector.children) {
    if (node.type === 'IdSelector' || (node.type === 'TypeSelector' && ['html', 'body'].includes(node.name))
      || (node.type === 'PseudoClassSelector' && node.name === 'root')) {
      if (!first || (node.type === 'IdSelector' && node.name !== 'write')) return ''
      seenRoot = true
      result = scope
    } else if (node.type === 'TypeSelector') {
      if (!tags.has(node.name.toLowerCase())) return ''
      result += node.name
    } else if (node.type === 'ClassSelector') {
      if (!Object.hasOwn(classes, node.name)) return ''
      result += classes[node.name]
    } else if (node.type === 'Combinator' && [' ', '>', '+', '~'].includes(node.name)) {
      if (seenRoot && !descendant && ['+', '~'].includes(node.name)) return ''
      descendant = true
      result += node.name
    } else if (node.type === 'PseudoClassSelector' && pseudos.has(node.name)) {
      const expression = generate(node)
      if (!/^:[a-z-]+(?:\([a-z0-9+ -]+\))?$/i.test(expression)) return ''
      result += expression
    } else if (node.type === 'AttributeSelector' && ['data-type', 'data-checked'].includes(node.name?.name)) {
      result += generate(node)
    } else return ''
    first = false
  }
  return result ? (seenRoot ? result : scope + ' ' + result) : ''
}

export function compileTheme(source, mode = 'light') {
  if (typeof source !== 'string' || !source || new TextEncoder().encode(source).length > maxThemeBytes) {
    return { css: '', rules: 0, skipped: 0, width: 0 }
  }
  let tree
  try { tree = parse(source, { parseCustomProperty: true }) }
  catch { return { css: '', rules: 0, skipped: 1, width: 0 } }
  const css = []
  let skipped = 0
  let width = 0
  function collect(children) {
    for (const rule of children) {
      if (rule.type === 'Atrule' && rule.name === 'media' && rule.block && rule.prelude) {
        const color = /^\(prefers-color-scheme:(dark|light)\)$/.exec(generate(rule.prelude))?.[1]
        if (color === mode) collect(rule.block.children)
        else if (!color) skipped++
        continue
      }
      if (rule.type !== 'Rule' || rule.prelude.type !== 'SelectorList') { skipped++; continue }
      const selectors = [...rule.prelude.children].map(documentSelector).filter(Boolean)
      if (!selectors.length) { skipped++; continue }
      const declarations = []
      for (const declaration of rule.block.children) {
        if (declaration.type !== 'Declaration') { skipped++; continue }
        const property = declaration.property.startsWith('--') ? declaration.property : declaration.property.toLowerCase()
        if (property === 'max-width' && selectors.includes(scope)) {
          const pixels = /^(\d+)px$/.exec(generate(declaration.value))?.[1]
          if (pixels) width = Math.min(1100, Math.max(480, Number(pixels)))
          else skipped++
          continue
        }
        if (!properties.test(property) && !/^--(?!mose-)[a-z0-9-]+$/i.test(property)) { skipped++; continue }
        let allowed = true
        walk(declaration.value, node => {
          if (node.type === 'Url' || node.type === 'Raw' || (node.type === 'Function' && !functions.has(node.name.toLowerCase()))) allowed = false
        })
        const value = generate(declaration.value)
        if (!allowed || !value || /[<>;{}\\]/.test(value)) { skipped++; continue }
        declarations.push(property + ':' + value)
      }
      if (declarations.length) css.push(selectors.join(',') + '{' + declarations.join(';') + '}')
    }
  }
  collect(tree.children)
  return { css: css.join('\n'), rules: css.length, skipped, width }
}
