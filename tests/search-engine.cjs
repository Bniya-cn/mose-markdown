const test = require('node:test')
const assert = require('node:assert/strict')
const { compileSearch, expandReplacement } = require('../desktop/search-engine.cjs')

test('regex captures and workspace positions use the same UTF-16 offsets', () => {
  const search = compileSearch('任务-(\\d+)', { regex: true })
  const text = '计划\n😀 任务-42 / 任务-81\n结束'
  const hits = [...search.matches(text, true)]
  assert.deepEqual(hits.map(hit => text.slice(hit.from, hit.to)), ['任务-42', '任务-81'])
  assert.deepEqual(hits.map(hit => expandReplacement('编号 $1（$0）$$', hit.groups)), ['编号 42（任务-42）$', '编号 81（任务-81）$'])
  assert.deepEqual(search.rows(text, 10), [{ line: 2, column: 3, match: '任务-42', before: '😀 ', after: ' / 任务-81' }])
})

test('literal whole words ignore case but reject adjacent letters, marks, numbers and underscores', () => {
  const search = compileSearch('Task', { wholeWord: true })
  const text = 'task TASK tasker éTask task_ task1 task\u0301 (Task)'
  assert.deepEqual([...search.matches(text)].map(({ from, to }) => text.slice(from, to)), ['task', 'TASK', 'Task'])
  assert.deepEqual([...compileSearch('a+b').matches('a+b aaab')], [{ from: 0, to: 3 }])
})

test('invalid patterns recover and zero-width matches do not pollute workspace rows', () => {
  assert.match(compileSearch('(', { regex: true }).error, /正则/)
  const search = compileSearch('^', { regex: true })
  assert.deepEqual([...search.matches('甲\n乙')], [{ from: 0, to: 0 }, { from: 2, to: 2 }])
  assert.deepEqual(search.rows('甲\n乙', 10), [])
  const noMatch = compileSearch('(a+)+b$', { regex: true })
  assert.deepEqual([...noMatch.matches('a'.repeat(16000))], [])
})
