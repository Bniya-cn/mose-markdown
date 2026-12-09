const flowColors = {
  'font-size': 14, 'font-family': 'system-ui, sans-serif', 'font-color': '#253d32',
  'line-width': 2, 'line-length': 32, 'line-color': '#426753',
  'element-color': '#719581', fill: '#e1eee5', 'text-margin': 10,
  'yes-text': '是', 'no-text': '否',
}
const safeLineStyles = new Set(['stroke', 'stroke-width', 'stroke-dasharray', 'stroke-opacity', 'arrow-end', 'arrow-start'])

function drawFlow(mount, source) {
  // The upstream parser stores node IDs and route specifiers in ordinary objects.
  if (/(?:^|\n|->|@>|\()\s*(?:__proto__|prototype|constructor)(?=\s*(?:=>|->|@>|\(|\)|,|$))/m.test(source)) {
    throw new Error('Reserved flow symbol')
  }
  const chart = globalThis.flowchart.parse(source)
  const symbols = Object.values(chart.symbols)
  if (!chart.start || symbols.length > 200) throw new Error('Invalid flow size')
  for (const symbol of symbols) {
    symbol.link = symbol.target = symbol.function = null
    for (const styles of Object.values(symbol.lineStyle)) {
      if (!styles || typeof styles !== 'object') throw new Error('Invalid edge style')
      for (const [key, value] of Object.entries(styles)) {
        if (!safeLineStyles.has(key) || !/^[\w #.,%+-]{1,60}$/i.test(String(value))) delete styles[key]
      }
    }
  }
  chart.drawSVG(mount, { ...flowColors })
}

export function renderLegacyDiagram(lang, source) {
  if (!source.trim() || source.length > 24000) throw new Error('Invalid diagram size')
  const mount = document.createElement('div')
  mount.className = 'export-stage'
  mount.setAttribute('aria-hidden', 'true')
  document.body.append(mount)
  try {
    if (lang === 'sequence') {
      const diagram = globalThis.Diagram.parse(source)
      if (diagram.actors.length > 45 || diagram.signals.length > 200) throw new Error('Invalid sequence size')
      diagram.drawSVG(mount, { theme: 'simple', 'font-family': 'system-ui, sans-serif' })
    } else {
      drawFlow(mount, source)
    }
    const svg = mount.querySelector('svg')
    if (!svg || !svg.querySelector('path,rect,text')) throw new Error('No rendered diagram')
    const width = Number(svg.getAttribute('width'))
    const height = Number(svg.getAttribute('height'))
    if (!svg.hasAttribute('viewBox') && width > 0 && height > 0) svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
    svg.dataset.legacyDiagram = lang
    svg.setAttribute('role', 'img')
    svg.setAttribute('aria-label', lang === 'sequence' ? '时序图' : '流程图')
    return svg.cloneNode(true)
  } finally {
    mount.remove()
  }
}
