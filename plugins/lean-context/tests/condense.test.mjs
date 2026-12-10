import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { condense, run, transform } from '../scripts/condense.mjs'

const fence = '```'
const filler = 'Long explanation of why this matters. '.repeat(40)
const suggestion = `${fence}suggestion\nreturn <div><b>{title}</b><br/></div> // <!-- keep -->\n${fence}`

const bot = (body, extra = {}) => ({ user: { login: 'coderabbitai[bot]', type: 'Bot' }, body, ...extra })
const review = (comments, method = 'get_review_comments') => ({
  tool_name: 'mcp__github__pull_request_read',
  tool_input: { method },
  tool_use_id: 'toolu_1',
  tool_response: [{ type: 'text', text: JSON.stringify(comments) }],
})
const docs = (blocks, size) => ({
  tool_name: 'mcp__plugin_allin_claude-code-docs__search_claude_code_docs',
  tool_use_id: 'toolu_2',
  tool_response: Array.from({ length: blocks }, (_, i) => ({
    type: 'text',
    text: `Title: Page ${i}\nLink: https://example.com/${i}\nContent: ${'word\n'.repeat(size / 5)}`,
  })),
})

test('code survives cleanup untouched', () => {
  const out = condense(`<!-- meta -->\nEscape <b>the</b> title, not \`<br>\`.\n${suggestion}`, 5000)
  assert.ok(out.includes(suggestion))
  assert.ok(out.includes('`<br>`'))
  assert.ok(out.includes('Escape the title'))
  assert.ok(!out.includes('meta'))
})

test('a quoted fence is protected too', () => {
  const quoted = `> ${fence}tsx\n> <p>hi</p>\n> ${fence}`
  assert.ok(condense(`note\n${quoted}`, 5000).includes(quoted))
})

test('details fold to one line each and keep their titles', () => {
  const out = condense(
    [
      '<details><summary>Nitpick comments (2)</summary><blockquote>',
      '<details><summary>src/a.ts (1)</summary>',
      '`10-12`: **Null deref when the list is empty.**',
      filler,
      '</details>',
      '<details><summary>src/b.ts (1)</summary>',
      'Unused import.',
      '</details>',
      '</blockquote></details>',
    ].join('\n'),
    5000,
  )
  assert.match(out, /▸ Nitpick comments \(2\)/)
  assert.match(out, /▸ src\/a\.ts \(1\) — `10-12`: \*\*Null deref/)
  assert.match(out, /▸ src\/b\.ts \(1\) — Unused import\./)
  assert.ok(!out.includes(filler.slice(0, 200)))
})

test('details holding a diff stay open', () => {
  const diff = `${fence}diff\n- a\n+ b\n${fence}`
  const out = condense(`<details><summary>Proposed fix</summary>\n\n${diff}\n</details>`, 5000)
  assert.ok(out.includes('▸ Proposed fix'))
  assert.ok(out.includes(diff))
})

test('a <details> inside code is text, not markup', () => {
  const code = `${fence}html\n<details><summary>x</summary>y</details>\n${fence}`
  assert.ok(condense(code, 5000).includes(code))
})

test('the cap never splits a code block', () => {
  const block = `${fence}ts\n${'const x = 1\n'.repeat(20)}${fence}`
  const out = condense(`${'intro\n'.repeat(30)}${block}\n${filler}`, 300)
  assert.equal((out.match(/```/g) ?? []).length % 2, 0)
  assert.match(out, /\[\+\d+ chars\]$/)
})

test('only bot bodies in comment reads change', () => {
  const comments = [bot(filler.repeat(3)), { user: { login: 'someone', type: 'User' }, body: filler.repeat(3) }]
  const { output } = transform(review(comments))
  const [trimmed, human] = JSON.parse(output[0].text)
  assert.ok(trimmed.body.length < 1300)
  assert.equal(human.body, filler.repeat(3))
  assert.equal(transform(review(comments, 'get_diff')), undefined)
})

test('notification events are condensed in place', () => {
  const payload = { author: 'kanarek-companion[bot]', author_type: 'Bot', comment: filler.repeat(3) }
  const text = `<event kind="pr.review_comment">\n${JSON.stringify(payload)}\n</event>`
  const { output } = transform({ tool_name: 'ReadNotifications', tool_response: text })
  assert.ok(output.length < text.length / 2)
  assert.ok(output.startsWith('<event kind="pr.review_comment">'))
})

test('docs results keep shape, titles and links; small ones pass', () => {
  const event = docs(10, 3000)
  const { output } = transform(event)
  assert.equal(output.length, 10)
  assert.ok(output.every((b, i) => b.type === 'text' && b.text.includes(`https://example.com/${i}`)))
  assert.ok(output.reduce((n, b) => n + b.text.length, 0) < 9000)
  assert.equal(transform(docs(2, 1000)), undefined)
})

test('a single JSON blob is cut field by field', () => {
  const blob = { hits: Array.from({ length: 20 }, (_, i) => ({ url: `https://e.com/${i}`, content: filler.repeat(5) })) }
  const { output } = transform({
    tool_name: 'mcp__openai__search_openai_docs',
    tool_response: [{ type: 'text', text: JSON.stringify(blob) }],
  })
  assert.ok(output[0].text.length < 20000)
  assert.equal(JSON.parse(output[0].text).hits[19].url, 'https://e.com/19')
})

test('other tools pass', () => {
  assert.equal(transform({ tool_name: 'Bash', tool_response: { stdout: filler.repeat(20) } }), undefined)
})

test('run saves the untouched original and names it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lc-test-'))
  try {
    const event = docs(10, 3000)
    const out = JSON.parse(run(JSON.stringify(event), dir)).hookSpecificOutput
    const note = out.updatedToolOutput[0].text.split('\n')[0]
    const path = /original: (.+?) — /.exec(note)[1]
    assert.ok(readFileSync(path, 'utf8').includes(event.tool_response[9].text))
    assert.ok(!out.updatedToolOutput[1].text.startsWith('[lean-context'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
