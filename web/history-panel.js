export function setupHistory(native, currentText) {
  const byId = id => document.getElementById(id)
  const dialog = byId('history-dialog')
  const list = byId('history-list')
  const status = byId('history-status')
  let selected = ''
  byId('history-close').onclick = () => dialog.close()
  byId('history-copy').onclick = () => {
    if (selected) native?.postMessage({ action: 'historyCopy', id: selected })
  }
  return {
    load(data) {
      selected = ''
      byId('history-preview').hidden = true
      byId('history-title').textContent = data.name ? '版本历史 · ' + data.name : '版本历史'
      status.textContent = data.message || (data.entries.length ? '本地保存的版本。另存副本不会覆盖当前文件。' : '没有已保存的历史版本。')
      list.replaceChildren(...data.entries.map((entry, index) => {
        const button = document.createElement('button')
        button.type = 'button'
        button.dataset.id = entry.id
        button.textContent = (index === 0 ? '最新 · ' : (index + 1) + ' · ') + new Date(entry.updated).toLocaleString('zh-CN', { hour12: false })
        button.onclick = () => {
          selected = entry.id
          for (const item of list.children) item.toggleAttribute('data-selected', item === button)
          byId('history-preview').hidden = true
          native?.postMessage({ action: 'historyRead', id: entry.id })
        }
        return button
      }))
      if (!dialog.open) dialog.showModal()
    },
    problem(message) {
      status.textContent = message
      if (!dialog.open) dialog.showModal()
    },
    preview(id, text) {
      if (!dialog.open || selected !== id) return
      byId('history-old').textContent = text
      byId('history-current').textContent = currentText()
      byId('history-preview').hidden = false
    },
  }
}
