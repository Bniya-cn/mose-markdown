export function setupFolderPanel({ native }) {
  const byId = id => document.getElementById(id)
  const sidebar = byId('sidebar')
  const toggle = byId('outline-toggle')
  const dialog = byId('quick-dialog')
  const query = byId('quick-query')
  const resultsView = byId('quick-results')
  let index = null
  let current = ''
  let selected = 0
  let results = []
  let scanning = false
  let contentMode = false
  let requestID = 0
  let pending
  const matchCase = byId('quick-case')
  const matchWord = byId('quick-word')
  const matchRegex = byId('quick-regex')

  function request(action, fields = {}) {
    if (native) native.postMessage({ action, ...fields })
    else if (action === 'workspacePick') status('请从墨色桌面应用选择文件夹。')
  }
  function status(text) {
    byId('workspace-status').textContent = text
    if (dialog.open) byId('quick-state').textContent = text
  }
  function show(panel) {
    const files = panel === 'files'
    byId('sidebar-outline').setAttribute('aria-pressed', String(!files))
    byId('sidebar-files').setAttribute('aria-pressed', String(files))
    byId('outline-panel').hidden = files
    byId('files-panel').hidden = !files
    sidebar.hidden = false
    toggle.setAttribute('aria-expanded', 'true')
  }
  function setCurrent(relative) {
    current = relative || ''
    for (const button of byId('workspace-tree').querySelectorAll('button[data-relative]')) {
      button.setAttribute('aria-current', String(button.dataset.relative === current))
    }
  }
  function makeFile(file, fullPath = false) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = fullPath ? 'quick-entry' : 'workspace-file'
    button.dataset.relative = file.relative
    const filename = file.relative.split('/').at(-1)
    const text = document.createElement('span')
    text.textContent = filename
    button.append(text)
    if (fullPath && filename !== file.relative) {
      const subpath = document.createElement('small')
      subpath.textContent = file.relative.slice(0, -filename.length - 1)
      button.append(subpath)
    }
    button.title = file.relative
    button.addEventListener('click', () => {
      request('workspaceOpen', { id: file.id })
      if (dialog.open) dialog.close()
    })
    return button
  }
  function makeMatch(hit) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'quick-entry quick-hit'
    const title = document.createElement('span')
    title.textContent = hit.relative + ':' + hit.line
    const excerpt = document.createElement('small')
    const emphasis = document.createElement('mark')
    emphasis.textContent = hit.match
    excerpt.append(hit.before, emphasis, hit.after)
    button.append(title, excerpt)
    button.addEventListener('click', () => {
      request('workspaceOpen', { id: hit.id, line: hit.line, column: hit.column, match: hit.match })
      dialog.close()
    })
    return button
  }

  function selectMode(value) {
    contentMode = value
    byId('quick-filenames').setAttribute('aria-pressed', String(!value))
    byId('quick-content').setAttribute('aria-pressed', String(value))
    byId('quick-title').textContent = value ? '搜索工作区正文' : '快速打开工作区文件'
    byId('quick-search-options').hidden = !value
    query.placeholder = value ? '搜索 Markdown 文件中的文字…' : '输入文件名或路径…'
    refreshResults(true)
  }

  function makeTree(files) {
    const directories = new Map()
    const nav = byId('workspace-tree')
    nav.replaceChildren()
    for (const file of files) {
      const parents = file.relative.split('/').slice(0, -1)
      let parent = nav
      let key = ''
      for (const name of parents) {
        key += '/' + name
        if (!directories.has(key)) {
          const folder = document.createElement('details')
          const label = document.createElement('summary')
          label.textContent = name
          folder.append(label)
          parent.append(folder)
          directories.set(key, folder)
        }
        parent = directories.get(key)
        if (file.relative === current) parent.open = true
      }
      parent.append(makeFile(file))
    }
    setCurrent(current)
  }
  function refreshResults(reset) {
    const serial = ++requestID
    clearTimeout(pending)
    if (!dialog.open) return
    if (contentMode) {
      results = []
      selected = 0
      const phrase = query.value.trim()
      const ready = index && !scanning && phrase
      byId('quick-pick').hidden = !!index
      byId('quick-state').textContent = scanning ? '正在读取文件夹…' : !index ? '先选择一个本地文件夹。'
        : !phrase ? '输入要在工作区中查找的文字。' : '正在搜索…'
      resultsView.replaceChildren()
      if (ready) pending = setTimeout(() => request('workspaceSearch', {
        request: serial, query: phrase, caseSensitive: matchCase.checked, wholeWord: matchWord.checked, regex: matchRegex.checked,
      }), 160)
      return
    }
    const terms = query.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
    const files = index?.files || []
    const matches = files.filter(file => {
      const path = file.relative.toLocaleLowerCase()
      return terms.every(term => path.includes(term))
    })
    results = matches.slice(0, 50)
    if (reset) selected = 0
    selected = Math.max(0, Math.min(selected, results.length - 1))
    byId('quick-pick').hidden = !!index
    byId('quick-state').textContent = scanning ? '正在读取文件夹…'
      : !index ? '先选择一个本地文件夹。'
      : !matches.length ? '没有匹配的文件。'
      : matches.length > 50 ? '显示前 50 项，可以继续输入缩小范围。'
      : matches.length + ' 个文件'
    resultsView.replaceChildren(...results.map(file => makeFile(file, true)))
    indicate()
  }
  function indicate(scroll = false) {
    for (let i = 0; i < resultsView.children.length; i++) {
      resultsView.children[i].toggleAttribute('data-selected', i === selected)
    }
    if (scroll) resultsView.children[selected]?.scrollIntoView({ block: 'nearest' })
  }
  function quickOpen(mode = 'name') {
    if (!dialog.open) {
      query.value = ''
      dialog.showModal()
    }
    selectMode(mode === 'content')
    query.focus()
  }
  byId('quick-filenames').onclick = () => { selectMode(false); query.focus() }
  byId('quick-content').onclick = () => { selectMode(true); query.focus() }
  for (const option of [matchCase, matchWord, matchRegex]) option.onchange = () => refreshResults(true)
  dialog.addEventListener('close', () => { requestID++; clearTimeout(pending) })
  byId('sidebar-outline').onclick = () => show('outline')
  byId('sidebar-files').onclick = () => show('files')
  byId('workspace-pick').onclick = byId('quick-pick').onclick = () => request('workspacePick')
  byId('workspace-refresh').onclick = () => request('workspaceRefresh')
  byId('workspace-quick').onclick = quickOpen
  byId('quick-close').onclick = () => dialog.close()
  query.addEventListener('input', () => refreshResults(true))
  dialog.addEventListener('keydown', event => {
    if (event.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      dialog.close()
      return
    }
    if (!results.length) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      selected = (selected + step + results.length) % results.length
      indicate(true)
    } else if (event.key === 'Enter' && event.target === query) {
      event.preventDefault()
      resultsView.children[selected]?.click()
    }
  })
  return {
    toggle() {
      sidebar.hidden = !sidebar.hidden
      toggle.setAttribute('aria-expanded', String(!sidebar.hidden))
    },
    outline() { show('outline') },
    quickOpen,
    searchResults(reply) {
      if (!dialog.open || !contentMode || reply.request !== requestID) return
      results = reply.hits
      const partial = reply.limited ? ' · 已达到搜索上限，可缩小范围' : ''
      const skipped = reply.skipped ? ' · 跳过 ' + reply.skipped + ' 个不可读或过大的文件' : ''
      byId('quick-state').textContent = reply.error || (results.length ? results.length + ' 行命中' : '没有匹配的正文。') + partial + skipped
      resultsView.replaceChildren(...results.map(makeMatch))
      indicate()
    },
    current: setCurrent,
    loading() {
      scanning = true
      refreshResults(true)
      byId('workspace-pick').disabled = true
      byId('workspace-refresh').disabled = true
      status('正在读取文件夹…')
    },
    problem(text) {
      scanning = false
      byId('workspace-pick').disabled = false
      byId('workspace-refresh').disabled = false
      if (!dialog.open) show('files')
      status(text)
    },
    load(data, relative, reveal) {
      index = data
      scanning = false
      current = relative || ''
      byId('workspace-name').textContent = data.name
      byId('workspace-pick').disabled = false
      byId('workspace-refresh').disabled = false
      byId('workspace-refresh').hidden = false
      status(data.limited ? '显示本次扫描范围内的文件。' : data.files.length ? '' : '此文件夹没有 Markdown 文档。')
      makeTree(data.files)
      if (reveal && !dialog.open) show('files')
      refreshResults(true)
    },
  }
}
