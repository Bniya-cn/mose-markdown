export function setupRecovery(native) {
  const dialog = document.getElementById('recovery-dialog')
  const badge = document.getElementById('recovery-badge')
  const list = document.getElementById('recovery-items')
  const state = document.getElementById('recovery-state')
  let entries = []
  function display() {
    list.replaceChildren()
    state.textContent = entries.length
      ? '草稿会打开在新窗口。原 Markdown 文件不会被覆盖。'
      : '没有待恢复的草稿。'
    for (const entry of entries) {
      const row = document.createElement('li')
      const summary = document.createElement('div')
      const name = document.createElement('strong')
      const updated = document.createElement('time')
      name.textContent = entry.name
      updated.textContent = new Date(entry.updated).toLocaleString('zh-CN')
      summary.append(name, updated)
      row.append(summary)
      for (const [action, label] of [['recoverDraft', '恢复为副本'], ['discardDraft', '删除草稿…']]) {
        const control = document.createElement('button')
        control.type = 'button'
        control.textContent = label
        control.onclick = () => {
          native?.postMessage({ action, id: entry.id })
          if (action === 'recoverDraft') dialog.close()
        }
        row.append(control)
      }
      list.append(row)
    }
  }
  badge.onclick = () => { display(); if (!dialog.open) dialog.showModal() }
  document.getElementById('recovery-close').onclick = () => dialog.close()
  return {
    load(next, reveal = false) {
      entries = next
      badge.hidden = !entries.length
      badge.textContent = '可恢复草稿 ' + entries.length
      display()
      if (reveal && !dialog.open) dialog.showModal()
    },
    problem(message) {
      badge.hidden = false
      badge.textContent = '草稿备份失败'
      badge.title = message
    },
  }
}
