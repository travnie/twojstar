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
    assert.equal(out.updatedToolOutput.length, 11)
    const path = /original: (.+?) — /.exec(out.updatedToolOutput[0].text)[1]
    assert.ok(readFileSync(path, 'utf8').includes(event.tool_response[9].text))
    assert.equal(run(JSON.stringify(docs(2, 1000)), dir), '')
    assert.throws(() => run(JSON.stringify(event), dir)) // never overwrites; the hook then changes nothing
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a folded section never rewrites or flattens code', () => {
  const body = `<details><summary>Example</summary>\n\n${fence}ts\nconst a  =  '<b>'\n${fence}\nCall \`render(<b>)\` first.\n</details>`
  assert.equal(condense(body, 5000), '▸ Example — Call `render(<b>)` first.')
})

test('code under a list marker or wrapped over lines stays untouched', () => {
  const listed = `- ${fence}html\n  <p>hi</p>\n  ${fence}`
  assert.ok(condense(listed, 5000).includes(listed))
  assert.ok(condense('use `<div>\n<b>` here', 5000).includes('`<div>\n<b>`'))
})

test('a leading oversized block is kept, not replaced by a marker', () => {
  const block = `${fence}suggestion\n${'x = 1\n'.repeat(100)}${fence}`
  assert.ok(condense(`${block}\n${filler}`, 200).startsWith(block))
})

test('block tags separate text, alerts keep their words, badges keep labels', () => {
  const out = condense('<p>Keep</p><p>delete</p>\n> [!WARNING]\n> Data loss ahead.\n![P2 Badge](https://x.test/p2)', 5000)
  assert.doesNotMatch(out, /Keepdelete/)
  assert.match(out, /> Data loss ahead\./)
  assert.match(out, /P2 Badge/)
  assert.doesNotMatch(out, /x\.test|\[!WARNING\]/)
})

test('many JSON hits stay valid JSON with every link', () => {
  const blob = Array.from({ length: 60 }, (_, i) => ({ url: `https://e.com/${i}`, title: `T${i}`, content: filler }))
  const { output } = transform({
    tool_name: 'mcp__openai__search_openai_docs',
    tool_response: [{ type: 'text', text: JSON.stringify(blob) }],
  })
  assert.equal(JSON.parse(output[0].text)[59].url, 'https://e.com/59')
})

test('a cut docs code block is marked and closed with its own fence', () => {
  const text = `Title: x\n~~~~sh\n${'echo hello\n'.repeat(1000)}~~~~`
  const { output } = transform({ tool_name: 'mcp__a__search_openai_docs', tool_response: [{ type: 'text', text }] })
  assert.match(output[0].text, /… \[code cut\]\n~~~~\n… \[\+\d+ chars\]$/)
})

test('the Google plugin server name matches', () => {
  const event = docs(10, 3000)
  event.tool_name = 'mcp__plugin_google_google-developer-knowledge__search_documents'
  assert.ok(transform(event))
})

test('short bot comments and own bot pass; edited status comments are trimmed', () => {
  const event = (kind, author, comment) => ({
    tool_name: 'ReadNotifications',
    tool_response: `<event kind="${kind}">\n${JSON.stringify({ author, author_type: 'Bot', comment })}\n</event>`,
  })
  const long = filler.repeat(3)
  assert.equal(transform(event('pr.review_comment', 'x[bot]', 'a'.repeat(700))), undefined)
  assert.equal(transform(event('pr.review_comment', 'claudiusz69[bot]', long)), undefined)
  const { output } = transform(event('pr.comment.edited', 'x[bot]', '<!-- ' + long + ' -->ok'))
  assert.ok(output.endsWith('</event>'))
  assert.deepEqual(JSON.parse(output.split('\n')[1]), { author: 'x[bot]', author_type: 'Bot', comment: 'ok' })
})

test('a fence closes only inside its own container', () => {
  const deep = `${fence}md\n    ${fence}\n> ${fence}\n<b>x</b>\n${fence}`
  assert.ok(condense(deep, 5000).includes(deep))
  assert.match(condense(`> ${fence}\n> code\n<b>after</b>`, 5000), /\nafter$/)
})

test('JSON hits keep ids and never carry unmarked half code', () => {
  const hit = { parent: 'documents/' + 'p'.repeat(700), content: `${fence}sh\n${'echo 😀\n'.repeat(2000)}${fence}` }
  const { output } = transform({
    tool_name: 'mcp__claude_ai_Google_Developer__search_documents',
    tool_response: [{ type: 'text', text: JSON.stringify({ results: [hit] }) }],
  })
  const [out] = JSON.parse(output[0].text).results
  assert.equal(out.parent, hit.parent)
  assert.match(out.content, /\[code cut\]\n```\n… \[\+\d+ chars\]$/)
  assert.ok(out.content.isWellFormed())
})

test('a cut quoted block keeps its quote prefix', () => {
  const text = `Title: x\n> ${fence}sh\n${'> echo hello\n'.repeat(1000)}> ${fence}`
  const { output } = transform({ tool_name: 'mcp__a__search_openai_docs', tool_response: [{ type: 'text', text }] })
  assert.match(output[0].text, /\n> … \[code cut\]\n> ```\n/)
})

test('a result saved to a file is left whole', () => {
  const event = docs(4, 20000)
  assert.ok(transform(event))
  assert.equal(transform({ ...event, tool_input: { _save_result_to_file: true } }), undefined)
})

test('no cut leaves half a character', () => {
  const emoji = 'a' + '😀'.repeat(1000)
  assert.ok(condense(emoji, 200).isWellFormed())
  assert.ok(condense(`<details><summary>S</summary>\n${emoji}\n</details>`, 5000).isWellFormed())
})

test('indented code blocks stay untouched', () => {
  const code = '    <div><b>{title}</b></div>\n\n    <!-- keep -->'
  assert.ok(condense(`Example:\n\n${code}\n\nDone <b>now</b>`, 5000).includes(code))
  assert.equal(condense('<details><summary>S</summary>\n\n    </details>', 5000), '▸ S')
})

test('quoted and literal-tag indented code stays untouched', () => {
  const quoted = '>     <b>x</b>\n>     <!-- y -->'
  assert.ok(condense(`> Example:\n>\n${quoted}`, 5000).includes(quoted))
  assert.ok(condense(`text\n${quoted}`, 5000).includes(quoted))
  const sample = '    <details><summary>a</summary>b</details>'
  assert.ok(condense(`Markup:\n\n${sample}`, 5000).includes(sample))
})

test('any deeply indented line is left alone, wherever it sits', () => {
  for (const body of [
    `${fence}\nx\n${fence}\n    <b>after a fence</b>`,
    '- item\n\n      <b>in a list</b>',
    'Source:\n\n    > <b>quote-like</b>',
  ]) {
    assert.ok(condense(body, 5000).includes(body.split('\n').at(-1)), body)
  }
})

test('the note is its own block in an envelope too', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lc-'))
  try {
    const event = docs(10, 3000)
    event.tool_response = { content: event.tool_response }
    const { updatedToolOutput } = JSON.parse(run(JSON.stringify(event), dir)).hookSpecificOutput
    assert.equal(updatedToolOutput.content.length, 11)
    assert.match(updatedToolOutput.content[0].text, /^\[lean-context:/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
