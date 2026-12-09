const imageName = /\.(png|jpe?g|gif|webp)$/i
const maxImage = 16 * 1024 * 1024
const maxBatch = 24 * 1024 * 1024
const maxCount = 6

function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve({ name: file.name || '图片.png', base64: reader.result.split(',', 2)[1] })
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

export function setupImageInsertion({ native, editor, source, mode, writable, text, notice }) {
  let serial = 0
  let pending

  function begin(event) {
    if (pending) { notice('正在处理上一批图片。'); return null }
    if (!writable()) { notice('当前不能编辑。请切换到可编辑正文或源码。'); return null }
    if (!native) { notice('请从墨色桌面应用插入图片。'); return null }
    const sourceMode = mode() === 'source'
    const selection = sourceMode ? { from: source.selectionStart, to: source.selectionEnd } : editor.state.selection
    const position = !sourceMode && event?.type === 'drop'
      ? editor.view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos : undefined
    pending = { id: ++serial, from: position ?? selection.from, to: position ?? selection.to, mode: mode(), text: text(), skipped: 0 }
    return pending
  }

  function transfer(event) {
    const transfer = event.clipboardData || event.dataTransfer
    const files = [...(transfer?.files || [])]
    if (!files.some(file => file.type.startsWith('image/') || imageName.test(file.name))) return
    event.preventDefault()
    event.stopPropagation()
    const request = begin(event)
    if (!request) return
    let size = 0
    const allowed = files.filter(file => {
      if (!(file.type.startsWith('image/') || imageName.test(file.name)) || file.size < 1 || file.size > maxImage
          || size + file.size > maxBatch) return false
      size += file.size
      return true
    }).slice(0, maxCount)
    if (!allowed.length) { pending = null; notice('请选择 16 MiB 以内的 PNG、JPG、GIF 或 WebP 图片。'); return }
    request.skipped = files.length - allowed.length
    notice('正在插入图片…')
    Promise.all(allowed.map(readImage)).then(images => {
      if (pending === request) native.postMessage({ action: 'imageInsert', id: request.id, images })
    }).catch(() => {
      if (pending === request) { pending = null; notice('读取图片失败，请重新选择。') }
    })
  }

  for (const target of [editor.view.dom, source]) {
    target.addEventListener('paste', transfer, true)
    target.addEventListener('drop', transfer, true)
    target.addEventListener('dragover', event => {
      if (writable() && event.dataTransfer?.types.includes('Files')) event.preventDefault()
    })
  }

  return {
    pick() {
      const request = begin()
      if (request) native.postMessage({ action: 'imagePick', id: request.id })
    },
    reset() { pending = null },
    complete({ id, images = [], skipped = 0, message = '' }) {
      if (pending?.id !== id) return
      const original = pending
      pending = null
      if (!images.length) { notice(message); return }
      if (!writable()) { notice('图片已保存到 assets。当前为只读，未插入链接。'); return }
      const retainedPosition = original.mode === mode() && original.text === text()
      if (mode() === 'source') {
        const from = retainedPosition ? original.from : source.selectionStart
        const to = retainedPosition ? original.to : from
        const before = source.value.slice(0, from), after = source.value.slice(to)
        const prefix = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
        const suffix = !after || after.startsWith('\n\n') ? '\n' : after.startsWith('\n') ? '\n' : '\n\n'
        const value = prefix + images.map(image => '![' + image.alt + '](' + image.path + ')').join('\n\n') + suffix
        source.focus({ preventScroll: true })
        source.setSelectionRange(from, to)
        if (!document.execCommand('insertText', false, value)) {
          source.setRangeText(value, from, to, 'end')
          source.dispatchEvent(new Event('input', { bubbles: true }))
        }
      } else {
        const before = editor.state.doc
        const position = retainedPosition ? { from: original.from, to: original.to } : editor.state.selection.from
        editor.chain().focus().insertContentAt(position, images.map(image => ({ type: 'image', attrs: { src: image.path, alt: image.alt } }))).run()
        if (before === editor.state.doc) { notice('图片已保存到 assets；请在可编辑段落或源码中插入。'); return }
      }
      const omitted = original.skipped + skipped
      notice(message || (omitted ? '已插入 ' + images.length + ' 张图片，跳过 ' + omitted + ' 个不支持或过大的文件。' : '已插入 ' + images.length + ' 张本地图片。'))
    },
  }
}
