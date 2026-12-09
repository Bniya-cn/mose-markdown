const byId = id => document.getElementById('diagram-' + id)
const dialog = byId('dialog')
const viewport = byId('viewport')
const image = byId('image')
const percent = byId('percent')
const unavailable = byId('unavailable')
const expand = byId('expand')
const resize = byId('resize')
const zoomOut = byId('out')
const zoomIn = byId('in')
const clamp = (n, min, max) => Math.min(max, Math.max(min, n))
const maxZoom = 32
let origin, drag, sizeDrag
let width, height, zoom, x, y, lastWidth, lastHeight, fitted

const fitZoom = () => Math.min(2, Math.max(1, viewport.clientWidth - 40) / width,
  Math.max(1, viewport.clientHeight - 40) / height)
const minZoom = () => Math.min(.05, fitZoom())

function paint() {
  image.style.width = width * zoom + 'px'
  image.style.height = height * zoom + 'px'
  image.style.transform = `translate(${x}px,${y}px)`
  percent.value = Number((zoom * 100).toPrecision(4))
  zoomOut.disabled = zoom <= minZoom()
  zoomIn.disabled = zoom >= maxZoom
}

function center(value) {
  zoom = value
  x = (viewport.clientWidth - width * zoom) / 2
  y = (viewport.clientHeight - height * zoom) / 2
  paint()
}

function fit() {
  fitted = true
  center(fitZoom())
}

function zoomAt(value, cursorX = viewport.clientWidth / 2, cursorY = viewport.clientHeight / 2) {
  const next = clamp(value, minZoom(), maxZoom)
  x = cursorX - (cursorX - x) * next / zoom
  y = cursorY - (cursorY - y) * next / zoom
  zoom = next
  fitted = false
  paint()
}

export function openDiagramViewer(svg, trigger, kind) {
  if (dialog.open) return
  const bounds = svg.viewBox.baseVal
  const rectangle = svg.getBoundingClientRect()
  width = bounds.width || rectangle.width
  height = bounds.height || rectangle.height
  if (width <= 0 || height <= 0) return
  const diagram = svg.cloneNode(true)
  diagram.setAttribute('width', width)
  diagram.setAttribute('height', height)
  diagram.style.removeProperty('max-width')
  diagram.style.removeProperty('width')
  diagram.style.removeProperty('height')
  origin = trigger
  const title = svg.querySelector('title')?.textContent.trim()
  byId('title').textContent = kind + '查看'
  image.alt = title || kind
  unavailable.hidden = true
  image.hidden = false
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(diagram))
  dialog.showModal()
  lastWidth = viewport.clientWidth
  lastHeight = viewport.clientHeight
  fit()
  viewport.focus()
}

image.addEventListener('error', () => {
  if (!dialog.open) return
  image.hidden = true
  unavailable.hidden = false
})
byId('close').onclick = () => dialog.close()
byId('fit').onclick = fit
byId('actual').onclick = () => { fitted = false; center(1) }
zoomOut.onclick = () => zoomAt(zoom / 1.25)
zoomIn.onclick = () => zoomAt(zoom * 1.25)
percent.onchange = () => {
  if (percent.value && Number.isFinite(percent.valueAsNumber)) zoomAt(percent.valueAsNumber / 100)
  else paint()
}
percent.onkeydown = event => {
  if (event.key === 'Enter') { event.preventDefault(); percent.blur(); viewport.focus() }
}
expand.onclick = () => {
  const large = dialog.classList.toggle('diagram-expanded')
  expand.setAttribute('aria-pressed', String(large))
  expand.textContent = large ? '还原窗口' : '铺满窗口'
}

viewport.addEventListener('wheel', event => {
  event.preventDefault()
  const rect = viewport.getBoundingClientRect()
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1)
  zoomAt(zoom * Math.exp(-delta * .0025), event.clientX - rect.left, event.clientY - rect.top)
}, { passive: false })
viewport.onpointerdown = event => {
  if (event.button !== 0 || !event.isPrimary) return
  viewport.focus()
  viewport.setPointerCapture(event.pointerId)
  drag = { id: event.pointerId, x: event.clientX - x, y: event.clientY - y }
  viewport.classList.add('is-dragging')
}
viewport.onpointermove = event => {
  if (drag?.id !== event.pointerId) return
  fitted = false
  x = event.clientX - drag.x
  y = event.clientY - drag.y
  paint()
}
viewport.onlostpointercapture = () => { drag = null; viewport.classList.remove('is-dragging') }
viewport.onkeydown = event => {
  if (event.ctrlKey || event.metaKey || event.altKey) return
  const arrows = { ArrowLeft: [48, 0], ArrowRight: [-48, 0], ArrowUp: [0, 48], ArrowDown: [0, -48] }
  if (Object.hasOwn(arrows, event.key)) {
    const [dx, dy] = arrows[event.key]
    fitted = false
    x += dx
    y += dy
    paint()
  } else if (event.key === '+' || event.key === '=') zoomAt(zoom * 1.25)
  else if (event.key === '-') zoomAt(zoom / 1.25)
  else if (event.key === '0') fit()
  else return
  event.preventDefault()
}

function resizeViewer(w, h) {
  dialog.style.setProperty('--diagram-width', Math.max(360, w) + 'px')
  dialog.style.setProperty('--diagram-height', Math.max(380, h) + 'px')
}

resize.onpointerdown = event => {
  if (event.button !== 0 || !event.isPrimary) return
  sizeDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, w: dialog.offsetWidth, h: dialog.offsetHeight }
  resize.setPointerCapture(event.pointerId)
}
resize.onpointermove = event => {
  if (sizeDrag?.id !== event.pointerId) return
  resizeViewer(sizeDrag.w + (event.clientX - sizeDrag.x) * 2, sizeDrag.h + (event.clientY - sizeDrag.y) * 2)
}
resize.onlostpointercapture = () => { sizeDrag = null }
resize.onkeydown = event => {
  const axes = { ArrowLeft: [-48, 0], ArrowRight: [48, 0], ArrowUp: [0, -48], ArrowDown: [0, 48] }
  if (!Object.hasOwn(axes, event.key)) return
  const [w, h] = axes[event.key]
  resizeViewer(dialog.offsetWidth + w, dialog.offsetHeight + h)
  event.preventDefault()
}

new ResizeObserver(() => {
  if (!dialog.open) return
  if (fitted) fit()
  else {
    x += (viewport.clientWidth - lastWidth) / 2
    y += (viewport.clientHeight - lastHeight) / 2
    paint()
  }
  lastWidth = viewport.clientWidth
  lastHeight = viewport.clientHeight
}).observe(viewport)

dialog.addEventListener('close', () => {
  image.removeAttribute('src')
  drag = sizeDrag = null
  viewport.classList.remove('is-dragging')
  if (origin?.isConnected) origin.focus({ preventScroll: true })
  origin = null
})
