import { Node } from '@tiptap/core'
import CodeBlock from '@tiptap/extension-code-block'
import katex from 'katex'
import 'katex/contrib/mhchem'
import mermaid from 'mermaid'
import { renderLegacyDiagram } from './legacy-diagrams.js'
import { openDiagramViewer } from './diagram-viewer.js'

export function typeset(element, latex, displayMode) {
  katex.render(latex, element, { displayMode, trust: false, throwOnError: false, maxSize: 20, maxExpand: 500 })
}

const dialog = document.getElementById('math-dialog')
const input = document.getElementById('math-input')
const display = document.getElementById('math-display')
const preview = document.getElementById('math-preview')
let submitMath
const refresh = () => typeset(preview, input.value, display.checked)
input.addEventListener('input', refresh)
display.addEventListener('change', refresh)
dialog.addEventListener('close', () => { submitMath = null })
document.getElementById('math-cancel').onclick = () => dialog.close()
document.getElementById('math-accept').onclick = () => {
  if (!input.value.trim()) { input.focus(); return }
  submitMath?.(input.value, display.checked)
  dialog.close()
}

function mathDialog(latex, block, isNew, commit) {
  if (dialog.open) return
  input.value = latex
  display.checked = block
  display.disabled = !isNew
  submitMath = commit
  refresh()
  dialog.showModal()
  input.focus()
  input.select()
}

export function insertMath(editor) {
  mathDialog('', false, true, (latex, block) => {
    const type = block ? 'moseMathBlock' : 'moseMathInline'
    const raw = block ? '$$\n' + latex + '\n$$' : '$' + latex.replace(/\n/g, ' ') + '$'
    editor.chain().focus().insertContent({ type, attrs: { latex: block ? latex : latex.replace(/\n/g, ' '), raw } }).run()
  })
}

function mathExtension(block) {
  const name = block ? 'moseMathBlock' : 'moseMathInline'
  const blockRules = [
    /^ {0,3}\$\$[ \t]*\n([\s\S]+?)\n {0,3}\$\$[ \t]*(?=\n|$)/,
    /^ {0,3}\$\$(?!\$)([^\n]+?)\$\$[ \t]*(?=\n|$)/,
    /^ {0,3}\\\[[ \t]*\n([\s\S]+?)\n {0,3}\\\][ \t]*(?=\n|$)/,
    /^ {0,3}\\\[([^\n]+?)\\\][ \t]*(?=\n|$)/,
  ]
  const inlineRules = [/^\$(?![\s$])((?:\\.|[^$\\\n])+?)\$(?![\d$])/, /^\\\(((?:\\(?!\)).|[^\\\n])+?)\\\)/]
  const parens = (raw) => raw.trimStart().startsWith('\\')
  return Node.create({
    name,
    group: block ? 'block' : 'inline',
    inline: !block,
    atom: true,
    selectable: true,
    addAttributes() { return { latex: { default: '' }, raw: { default: '' } } },
    renderHTML({ node }) { return [block ? 'div' : 'span', { 'data-mose-math': block ? 'block' : 'inline' }, node.attrs.raw] },
    markdownTokenizer: {
      name,
      level: block ? 'block' : 'inline',
      start: (src) => src.search(block ? /(?:^|\n) {0,3}(?:\$\$|\\\[)/ : /\$|\\\(/),
      tokenize(src) {
        for (const rule of block ? blockRules : inlineRules) {
          const match = rule.exec(src)
          if (match && match[1].trim() && (block || parens(match[0]) || !/\s$/.test(match[1]))) {
            return { type: name, raw: match[0], latex: match[1] }
          }
        }
      },
    },
    parseMarkdown: token => ({ type: name, attrs: { raw: token.raw, latex: token.latex } }),
    renderMarkdown: node => node.attrs.raw,
    addNodeView() {
      return ({ node, editor, getPos }) => {
        const dom = document.createElement(block ? 'div' : 'span')
        dom.className = block ? 'mose-math mose-math-block' : 'mose-math mose-math-inline'
        dom.contentEditable = 'false'
        const button = document.createElement('button')
        button.type = 'button'
        button.setAttribute('aria-label', block ? '编辑独立公式' : '编辑行内公式')
        dom.append(button)
        let current = node
        const draw = () => typeset(button, current.attrs.latex, block)
        draw()
        button.addEventListener('click', () => {
          if (!editor.isEditable) return
          mathDialog(current.attrs.latex, block, false, (newLatex) => {
            const pos = getPos()
            if (pos === undefined || !editor.isEditable) return
            const latex = block ? newLatex : newLatex.replace(/\n/g, ' ')
            const raw = parens(current.attrs.raw)
              ? (block ? '\\[\n' + latex + '\n\\]' : '\\(' + latex + '\\)')
              : (block ? '$$\n' + latex + '\n$$' : '$' + latex + '$')
            editor.commands.command(({ tr }) => { tr.setNodeMarkup(pos, undefined, { latex, raw }); return true })
          })
        })
        return {
          dom, stopEvent: event => button.contains(event.target),
          update(next) { if (next.type !== current.type) return false; current = next; draw(); return true },
        }
      }
    },
  })
}
export const InlineMath = mathExtension(false)
export const BlockMath = mathExtension(true)

let nextDiagram = 0
mermaid.initialize({
  startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, htmlLabels: false,
  theme: 'base', themeVariables: { primaryColor: '#e1eee5', primaryTextColor: '#253d32', primaryBorderColor: '#719581', lineColor: '#426753', fontFamily: 'system-ui, sans-serif' },
  maxTextSize: 24000, maxEdges: 350,
  secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges', 'htmlLabels', 'dompurifyConfig', 'suppressErrorRendering'],
})

export const RenderedCode = CodeBlock.extend({
  addNodeView() {
    return ({ node, editor, getPos }) => {
      const root = document.createElement('div')
      const pre = document.createElement('pre')
      const code = document.createElement('code')
      const view = document.createElement('div')
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'block-source'
      button.contentEditable = 'false'
      button.textContent = '显示源码'
      button.setAttribute('aria-expanded', 'false')
      const open = document.createElement('button')
      open.type = 'button'
      open.className = 'diagram-open'
      open.contentEditable = 'false'
      open.textContent = '放大查看'
      open.hidden = true
      view.className = 'diagram-preview'
      view.contentEditable = 'false'
      pre.append(code)
      root.append(view, open, button, pre)
      let current = node
      let expanded = false
      let pending
      let revision = 0
      let last = ''
      function render() {
        const lang = (current.attrs.language || '').toLowerCase()
        const math = lang === 'math' || lang === 'latex'
        const diagram = ['mermaid', 'flow', 'flowchart', 'sequence'].includes(lang)
        const enriched = diagram || math
        root.className = enriched ? 'rendered-fence' : ''
        const style = current.attrs.language ? 'language-' + current.attrs.language : ''
        if (code.className !== style) code.className = style
        view.hidden = button.hidden = !enriched
        if (!diagram) open.hidden = true
        pre.hidden = enriched && !expanded
        button.textContent = expanded ? '收起源码' : '显示源码'
        button.setAttribute('aria-expanded', String(expanded))
        if (!enriched) { clearTimeout(pending); revision++; last = ''; delete view.dataset.renderPending; return }
        const text = current.textContent
        const snapshot = lang + ':' + text
        if (last === snapshot) return
        last = snapshot
        clearTimeout(pending)
        const expected = ++revision
        if (math) {
          delete view.dataset.renderPending
          view.classList.remove('diagram-error')
          typeset(view, text, true)
          return
        }
        view.dataset.renderPending = ''
        open.hidden = true
        pending = setTimeout(async () => {
          try {
            if (!text.trim()) throw new Error('Empty diagram')
            const rendered = lang === 'mermaid'
              ? new DOMParser().parseFromString((await mermaid.render('mose-diagram-' + (++nextDiagram), text)).svg, 'image/svg+xml').documentElement
              : renderLegacyDiagram(lang, text)
            if (expected !== revision) return
            if (rendered.localName !== 'svg') throw new Error('Invalid SVG')
            view.classList.remove('diagram-error')
            view.replaceChildren(document.importNode(rendered, true))
            open.hidden = false
          } catch {
            if (expected !== revision) return
            view.classList.add('diagram-error')
            view.textContent = '图表暂时无法显示，可展开源码检查语法。'
          } finally {
            if (expected === revision) delete view.dataset.renderPending
          }
        }, 120)
      }
      open.onclick = () => {
        const svg = view.querySelector('svg')
        if (!svg) return
        const lang = (current.attrs.language || '').toLowerCase()
        openDiagramViewer(svg, open, lang === 'sequence' ? '时序图' : lang === 'mermaid' ? '图表' : '流程图')
      }
      button.onclick = () => {
        expanded = !expanded
        render()
        const position = getPos()
        if (expanded && editor.isEditable && position !== undefined) editor.commands.focus(position + 1)
      }
      render()
      return {
        dom: root, contentDOM: code,
        stopEvent: event => button.contains(event.target) || open.contains(event.target) || view.contains(event.target),
        ignoreMutation: mutation => mutation.type !== 'selection' && !code.contains(mutation.target),
        update(next) { if (next.type !== current.type) return false; current = next; render(); return true },
        destroy() { clearTimeout(pending); revision++ },
      }
    }
  },
})
