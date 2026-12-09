import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { compileSearch, expandReplacement } from '../desktop/search-engine.cjs'

const matchesKey = new PluginKey('moseFindMatches')
const maxHits = 5000

export const FindMarks = Extension.create({
  name: 'moseFindMarks',
  addProseMirrorPlugins() {
    return [new Plugin({
      key: matchesKey,
      state: {
        init: () => DecorationSet.empty,
        apply(tr, previous) {
          const next = tr.getMeta(matchesKey)
          return next ? DecorationSet.create(tr.doc, next) : previous.map(tr.mapping, tr.doc)
        },
      },
      props: { decorations(state) { return matchesKey.getState(state) } },
    })]
  },
})

function findIn(text, search, offset, into) {
  if (into.length > maxHits) return
  for (const { from, to, groups } of search.matches(text, true)) {
    into.push({ from: offset + from, to: offset + to, groups })
    if (into.length > maxHits) break
  }
}

function findInDoc(doc, search) {
  const hits = []
  doc.descendants((node, pos) => {
    if (hits.length > maxHits) return false
    if (!node.isTextblock) return
    if (node.type.name === 'codeBlock' && /^(mermaid|flow|flowchart|sequence|latex|math)$/i.test(node.attrs.language || '')) return false
    let text = ''
    let offset = 0
    function flush() {
      if (text) findIn(text, search, pos + 1 + offset, hits)
      text = ''
    }
    node.forEach((child, childOffset) => {
      if (!child.isText) { flush(); return }
      if (!text) offset = childOffset
      text += child.text
    })
    flush()
    return false
  })
  return hits
}

export function setupFind({ editor, source, getMode, inProjection, revealSourceIndex }) {
  const byId = id => document.getElementById(id)
  const panel = byId('find-panel')
  const query = byId('find-query')
  const replacement = byId('find-replacement')
  const hint = byId('find-hint')
  const controls = { caseSensitive: byId('find-case'), wholeWord: byId('find-word'), regex: byId('find-regex') }
  const options = { caseSensitive: false, wholeWord: false, regex: false }
  let hits = []
  let selected = 0
  let limited = false
  let scheduled

  function mark(scroll) {
    const isSource = getMode() === 'source'
    if (!isSource) {
      const marked = hits.map(({ from, to }, i) => {
        const name = i === selected ? 'mose-find-hit mose-find-current' : 'mose-find-hit'
        if (from !== to) return Decoration.inline(from, to, { class: name })
        return Decoration.widget(from, () => {
          const marker = document.createElement('span')
          marker.className = name + ' mose-find-position'
          marker.setAttribute('aria-hidden', 'true')
          return marker
        })
      })
      editor.view.dispatch(editor.state.tr.setMeta(matchesKey, marked).setMeta('addToHistory', false))
      if (scroll && hits.length) editor.view.dom.querySelector('.mose-find-current')?.scrollIntoView({ block: 'nearest' })
    } else if (hits[selected]) {
      const { from, to } = hits[selected]
      if (scroll) revealSourceIndex(from, to)
      else source.setSelectionRange(from, to)
    }
    byId('find-result').textContent = hits.length ? (selected + 1) + ' / ' + hits.length + (limited ? '+' : '') : '0'
    for (const button of ['find-prev','find-next','find-replace','find-all']) {
      byId(button).disabled = !hits.length || (limited && button === 'find-all') || ((isSource ? source.readOnly : !editor.isEditable)
        && ['find-replace', 'find-all'].includes(button))
    }
  }
  function rebuild(reset = false, scroll = false) {
    if (panel.hidden) return
    const term = query.value
    hits = []
    const isSource = getMode() === 'source'
    const search = compileSearch(term, options)
    if (term && !search.error) {
      if (isSource) findIn(source.value, search, 0, hits)
      else hits = findInDoc(editor.state.doc, search)
    }
    limited = hits.length > maxHits
    if (limited) hits.length = maxHits
    if (reset) selected = 0
    selected = Math.min(selected, Math.max(0, hits.length - 1))
    hint.textContent = search.error || (limited ? '命中太多，请缩小范围后再全部替换。'
      : source.readOnly ? '只读阅读已开启。可以查找，退出阅读后才可替换。'
      : !isSource && !editor.isEditable ? '当前为只读预览，替换请使用源码模式。'
      : !isSource && inProjection() ? '保留段可在源码模式中查找。' : '')
    hint.hidden = !hint.textContent
    mark(scroll)
  }
  function next(step) {
    if (!hits.length) return
    selected = (selected + step + hits.length) % hits.length
    mark(true)
  }
  function change(all) {
    rebuild()
    if (!hits.length || (all && limited) || (getMode() === 'source' ? source.readOnly : !editor.isEditable)) return
    const value = replacement.value
    const ranges = all ? hits : [hits[selected]]
    if (getMode() === 'source') {
      const start = ranges[0].from
      const end = ranges.at(-1).to
      const text = source.value
      let nextText = ''
      let cursor = start
      for (const { from, to, groups } of ranges) { nextText += text.slice(cursor, from) + expandReplacement(value, groups); cursor = to }
      source.focus({ preventScroll: true })
      source.setSelectionRange(start, end)
      const updated = document.execCommand(nextText ? 'insertText' : 'delete', false, nextText || null)
      if (!updated) {
        source.setRangeText(nextText, start, end, 'end')
        source.dispatchEvent(new Event('input', { bubbles: true }))
      }
      replacement.focus({ preventScroll: true })
    } else {
      const tr = editor.state.tr
      for (const { from, to, groups } of [...ranges].reverse()) tr.insertText(expandReplacement(value, groups), from, to)
      editor.view.dispatch(tr)
    }
    rebuild(all, true)
  }
  function open() {
    panel.hidden = false
    rebuild(true)
    query.focus()
    query.select()
  }
  function close() {
    if (panel.hidden) return
    panel.hidden = true
    editor.view.dispatch(editor.state.tr.setMeta(matchesKey, []).setMeta('addToHistory', false))
    if (getMode() === 'source') source.focus({ preventScroll: true })
    else editor.view.focus()
  }
  query.addEventListener('input', () => rebuild(true, true))
  panel.addEventListener('keydown', event => {
    if (event.isComposing) return
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
    if (event.key === 'Enter' && event.target === query) { event.preventDefault(); next(event.shiftKey ? -1 : 1) }
    if (event.key === 'Enter' && event.target === replacement) { event.preventDefault(); change(false) }
  })
  for (const [key, control] of Object.entries(controls)) {
    control.onclick = () => {
      options[key] = !options[key]
      control.setAttribute('aria-pressed', String(options[key]))
      replacement.title = options.regex ? '$0 是整段匹配，$1、$2 是捕获分组，$$ 是美元符号。' : ''
      rebuild(true, true)
    }
  }
  byId('find-close').onclick = close
  byId('find-prev').onclick = () => next(-1)
  byId('find-next').onclick = () => next(1)
  byId('find-replace').onclick = () => change(false)
  byId('find-all').onclick = () => change(true)
  return {
    open,
    close,
    get visible() { return !panel.hidden },
    next,
    changed() {
      if (panel.hidden) return
      cancelAnimationFrame(scheduled)
      scheduled = requestAnimationFrame(() => rebuild())
    },
    modeChanged() {
      if (panel.hidden) return
      editor.view.dispatch(editor.state.tr.setMeta(matchesKey, []).setMeta('addToHistory', false))
      rebuild(true)
    },
  }
}
