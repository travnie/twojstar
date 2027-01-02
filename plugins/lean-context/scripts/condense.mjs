// PostToolUse hook: condense noisy tool results, keep the untouched original in a file.
// Fails open: any error means no output, so the result reaches the model unchanged.
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const MIN_BODY = 800 // shorter bot bodies pass whole
const MAX_BODY = 1200
const MAX_EDITED = 600 // edited bot status comments
const DOCS_TOTAL = 8000 // docs search results at or under this pass whole
const DOCS_MIN_BLOCK = 300
const FIELD_CAPS = [600, 300, 150, 80] // JSON string fields, tightened until the budget fits
const KEEP_MS = 7 * 24 * 3600 * 1000 // saved originals older than this are removed
const BOT =
  /\[bot\]$|^(coderabbitai|kanarek-companion|sourcery-ai|chatgpt-codex-connector|mergify|github-actions|dependabot|copilot-pull-request-reviewer|gemini-code-assist|deepsource-io|sonarqubecloud|codecov)$/i
const OWN = /^claudiusz69/i
const COMMENT_METHODS = new Set(['get_review_comments', 'get_comments', 'get_reviews'])
const PR_READ = /__pull_request_read$/
// Search tools only. Page fetches stay whole: the model asked for that page.
const DOCS =
  /__(search_claude_code_docs|search_claude_ai_documentation|search_openai_docs|search_cloudflare_documentation|microsoft_docs_search|search_model_context_protocol)$|google[_-]developer[\w-]*__search_documents$|cloudflare__docs$/i
const BLOCK_TAGS = /<\/?(?:details|summary|dl|dd|dt|br|blockquote|p|div|table|thead|tbody|tr|ul|ol|li|h[1-6]|source|hr)\b[^>]*>/gi
const CELL_TAGS = /<\/?(?:td|th)\b[^>]*>/gi
const INLINE_TAGS = /<\/?(?:sup|sub|span|strong|em|b|i)\b[^>]*>/gi
const FENCE = /^((?:[ \t]*(?:>|[-*+] |\d+[.)] ))*[ \t]*)(`{3,}|~{3,})[ \t]*([^`\s]*)(.*)$/
// A span may wrap lines but never crosses a blank one or a fenced block.
const SPAN = /(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n)[^\u0000])*?(?<!`)\1(?!`)/g
const SLOT = /\u0000(\d+)\u0000/g

/** Replaces until nothing matches, so removals cannot splice a new match together. */
function drop(s, re, to = '') {
  let prev
  do {
    prev = s
    s = s.replace(re, to)
  } while (s !== prev)
  return s
}

/** `at`, moved back if it would cut one character in half. */
const whole = (s, at) => (/[\ud800-\udbff]/.test(s[at - 1] ?? '') ? at - 1 : at)

// ---- code protection ----

/** Blockquote depth and the text after the last quote marker. */
function container(line) {
  const quote = /^(?:[ \t]*>)*/.exec(line)[0]
  return { depth: quote.split('>').length - 1, rest: line.slice(quote.length) }
}

/** A line's quote depth and its text inside the quote. A `>` four spaces in is code, not a quote. */
function unquote(line) {
  const quote = /^(?: {0,3}> ?)*/.exec(line)[0]
  return { depth: quote.split('>').length - 1, rest: line.slice(quote.length) }
}

// Any line four spaces in is left alone, code block or not: telling them apart takes a Markdown parser.
// Inside an open section an indented <details> tag is still markup, so sections pair up.
function indented(line, open) {
  const { rest } = unquote(line)
  return /^(?: {4}|\t)\s*\S/.test(rest) && !(open > 0 && /^\s*<\/?(?:details|summary)\b/i.test(rest))
}

/** Last line of the indented code block starting at `from`. */
function indentEnd(lines, from, open) {
  const { depth } = unquote(lines[from])
  let end = from
  for (let j = from + 1; j < lines.length; j++) {
    const line = unquote(lines[j])
    if (line.depth !== depth) break
    if (indented(lines[j], open)) end = j
    else if (line.rest.trim()) break
  }
  return end
}

/** Index of the line closing the fence at `from`, or of the last line that belongs to it. */
function fenceEnd(lines, from, prefix, mark) {
  const open = { depth: prefix.split('>').length - 1, indent: prefix.length - prefix.lastIndexOf('>') - 1 }
  for (let j = from + 1; j < lines.length; j++) {
    const { depth, rest } = container(lines[j])
    if (depth < open.depth) return j - 1 // the quote ended, and the block with it
    const code = rest.trim()
    const indent = rest.length - rest.trimStart().length
    const bare = code.length >= mark.length && [...code].every(c => c === mark[0])
    if (bare && depth === open.depth && indent <= open.indent + 3) return j
  }
  return lines.length - 1
}

/** Swaps fenced blocks and inline code for placeholders so no cleanup touches code. */
function protect(text) {
  const blocks = []
  const keep = (code, lang, mark, prefix) => `\u0000${blocks.push({ code, lang, mark, prefix }) - 1}\u0000`
  const lines = text.split('\n')
  const out = []
  let sections = 0 // <details> currently open
  const pass = line => {
    const text = line.replace(/`[^`]*`/g, '')
    sections += (text.match(/<details\b/gi)?.length ?? 0) - (text.match(/<\/details>/gi)?.length ?? 0)
    out.push(line)
  }
  for (let i = 0; i < lines.length; i++) {
    const open = FENCE.exec(lines[i])
    // ```x``` on one line is a code span, not a fence
    if (!open || (open[2][0] === '`' && open[4].includes('`'))) {
      if (indented(lines[i], sections)) {
        const end = indentEnd(lines, i, sections)
        out.push(keep(lines.slice(i, end + 1).join('\n'), 'indented'))
        i = end
      } else pass(lines[i])
      continue
    }
    const [, prefix, mark, lang] = open
    const j = fenceEnd(lines, i, prefix, mark)
    out.push(keep(lines.slice(i, j + 1).join('\n'), lang.toLowerCase(), mark, prefix))
    i = j
  }
  const masked = out.join('\n').replace(SPAN, m => keep(m, 'inline'))
  return { masked, blocks }
}

const restore = (text, blocks) => text.replace(SLOT, (_, n) => blocks[Number(n)].code)

/** Where the block holding offset `at` of the original text starts and ends. */
function blockAt(text, at) {
  const { masked, blocks } = protect(text)
  let shift = 0
  for (const m of masked.matchAll(SLOT)) {
    const block = blocks[Number(m[1])]
    const start = m.index + shift
    const end = start + block.code.length
    shift += block.code.length - m[0].length
    if (at > start && at < end) return { start, end, block }
  }
  return undefined
}

// ---- <details> ----

function findDetails(s, from) {
  const re = /<details\b[^>]*>|<\/details>/gi
  re.lastIndex = from
  let depth = 0
  let start = -1
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m[0][1] !== '/') {
      if (depth === 0) start = m.index
      depth++
    } else if (depth > 0 && --depth === 0) {
      return { start, end: m.index + m[0].length, innerStart: s.indexOf('>', start) + 1, innerEnd: m.index }
    }
  }
  return undefined
}

const plain = s => drop(drop(s, /<!--[\s\S]*?-->/g), /<[^<>]+>/g).replace(/\s+/g, ' ').trim()

/** First 160 characters, counting code spans at full length and never splitting one. */
function preview(line, blocks) {
  let out = ''
  let length = 0
  for (const [i, part] of line.split(SLOT).entries()) {
    const size = i % 2 ? blocks[Number(part)].code.length : part.length
    if (length + size > 160) return `${out}${i % 2 ? '' : part.slice(0, whole(part, 160 - length))}…`
    out += i % 2 ? `\u0000${part}\u0000` : part
    length += size
  }
  return out
}

/** Blocks holding a diff/suggestion stay open; every other one folds to one line. */
function foldDetails(s, blocks) {
  let out = ''
  let i = 0
  for (let d = findDetails(s, 0); d; d = findDetails(s, i)) {
    out += s.slice(i, d.start)
    i = d.end
    let inner = s.slice(d.innerStart, d.innerEnd)
    const hasFix = [...inner.matchAll(SLOT)].some(m => /^(diff|suggestion)/.test(blocks[Number(m[1])].lang))
    const nested = /<details\b/i.test(inner)
    const summary = /<summary>([\s\S]*?)<\/summary>/i.exec(inner)
    const title = (summary && plain(summary[1])) || 'details'
    if (summary) inner = inner.replace(summary[0], '')
    if (hasFix || nested) {
      out += `▸ ${title}\n${foldDetails(inner, blocks).trim()}\n`
    } else {
      // A fenced block never becomes the preview: it is folded away whole.
      const fenced = line => /^\u0000(\d+)\u0000$/.test(line) && blocks[Number(line.slice(1, -1))].lang !== 'inline'
      const first = inner.split('\n').map(plain).find(line => line && !fenced(line)) ?? ''
      out += `▸ ${title}${first ? ` — ${preview(first, blocks)}` : ''}\n`
    }
  }
  return out + s.slice(i)
}

// ---- bot comments ----

/** Never cuts inside code: keeps the block whole, or stops before it. */
function cap(text, max) {
  if (text.length <= max) return text
  let at = text.lastIndexOf('\n', max)
  if (at < max / 2) at = whole(text, max)
  const inside = blockAt(text, at)
  // Stopping before an early block would leave next to nothing, so keep it.
  if (inside) at = inside.end <= max * 2 || inside.start < max / 4 ? inside.end : inside.start
  if (at >= text.length) return text
  return `${text.slice(0, at).trimEnd()}\n… [+${text.length - at} chars]`
}

export function condense(body, max = MAX_BODY) {
  const { masked, blocks } = protect(body.replace(/\r\n/g, '\n'))
  let s = foldDetails(drop(masked, /<!--[\s\S]*?-->/g), blocks)
  s = drop(s, /<picture>[\s\S]*?<\/picture>/gi)
  s = drop(s, /<img\b[^<>]*>/gi)
  s = drop(s, /<a\b[^<>]*>([\s\S]*?)<\/a>/gi, '$1')
  s = drop(s, BLOCK_TAGS, '\n')
  s = drop(s, CELL_TAGS, ' ')
  s = drop(s, INLINE_TAGS)
  s = s
    .replace(/!\[([^\]]*)\]\([^()\s]*\)/g, '$1') // badges keep their label
    .replace(/^>[ \t]*(?:\[!IMPORTANT\]|\*\*IMPORTANT\*\*)[ \t]*\n>[^\n]*Carefully review the code[^\n]*\n?/gim, '')
    .replace(/^>[ \t]*\[!(?:IMPORTANT|NOTE|TIP|WARNING|CAUTION)\][ \t]*\n/gim, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return cap(restore(s, blocks), max)
}

function isBot(who, type) {
  const name = typeof who === 'string' ? who : ''
  if (OWN.test(name)) return false
  return BOT.test(name) || type === 'Bot'
}

/** ReadNotifications text: bot comment bodies inside event JSON. */
export function trimNotifications(text) {
  return text.replace(
    /(<event\b[^>]*\bkind="([^"]+)"[^>]*>)([\s\S]*?)(<\/event>)/g,
    (whole, open, kind, inner, close) => {
      if (!/comment|review/.test(kind)) return whole
      const lines = inner.split('\n')
      const idx = lines.findLastIndex(l => l.trim().startsWith('{') && l.trim().endsWith('}'))
      if (idx < 0) return whole
      let data
      try {
        data = JSON.parse(lines[idx].trim())
      } catch {
        return whole
      }
      const edited = kind.endsWith('.edited')
      if (typeof data.comment !== 'string' || !isBot(data.author, data.author_type)) return whole
      if (!edited && data.comment.length < MIN_BODY) return whole
      const next = condense(data.comment, edited ? MAX_EDITED : MAX_BODY)
      if (next.length >= data.comment.length) return whole
      const json = JSON.stringify({ ...data, comment: next })
      lines[idx] = lines[idx].replace(/\S[\s\S]*$/, () => json)
      return open + lines.join('\n') + close
    },
  )
}

/** GitHub MCP review/comment reads: bot `body` fields in the JSON. */
export function trimReviewJson(text) {
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return text
  }
  let count = 0
  const walk = v => {
    if (Array.isArray(v)) return v.map(walk)
    if (!v || typeof v !== 'object') return v
    const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'body' ? x : walk(x)]))
    const who = o.author ?? o.user?.login
    if (typeof o.body !== 'string' || o.body.length < MIN_BODY || !isBot(who, o.user?.type)) return o
    const next = condense(o.body)
    if (next.length >= o.body.length) return o
    count++
    return { ...o, body: next }
  }
  const out = walk(parsed)
  return count ? JSON.stringify(out) : text
}

// ---- docs search ----

function head(text, max) {
  if (text.length <= max) return text
  let at = text.lastIndexOf('\n', max)
  if (at < max / 2) at = whole(text, max)
  const inside = blockAt(text, at)
  const mark = inside && inside.block.lang !== 'inline' ? inside.block.mark : undefined
  if (inside && (!mark || inside.start >= max / 4)) at = inside.start
  let out = text.slice(0, at).trimEnd()
  // A cut block says so before it is closed, so it cannot pass for complete code.
  if (mark && at > inside.start) {
    // same quote or list indentation as the opener, without starting a new list item
    const lead = inside.block.prefix.replace(/[-*+]|\d+[.)]/g, m => ' '.repeat(m.length))
    out += `\n${lead}… [code cut]\n${lead}${mark}`
  }
  return `${out}\n… [+${text.length - at} chars]`
}

/** Stays valid JSON with every hit: only long string fields get shorter. */
function trimJson(parsed, budget) {
  const walk = (v, key, max) => {
    // links and ids (Google's `parent`) are what a follow-up fetch needs
    if (typeof v === 'string') return /url|link|href|^(parent|id|name)$/i.test(key) ? v : head(v, max)
    if (Array.isArray(v)) return v.map(x => walk(x, key, max))
    if (!v || typeof v !== 'object') return v
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k, max)]))
  }
  let out
  for (const max of FIELD_CAPS) {
    out = JSON.stringify(walk(parsed, '', max))
    if (out.length <= budget) break
  }
  return out
}

/** One hit per block keeps its title and link, which come first. */
export function trimDocsText(text, budget) {
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return head(text, budget)
  }
  return parsed && typeof parsed === 'object' ? trimJson(parsed, budget) : head(text, budget)
}

// ---- response shapes ----

/** Applies fn to every text in a tool response and keeps the response's shape. */
function mapTexts(v, fn) {
  if (typeof v === 'string') return fn(v)
  if (Array.isArray(v)) return v.map(x => mapTexts(x, fn))
  if (!v || typeof v !== 'object') return v
  if (v.type === 'text' && typeof v.text === 'string') return { ...v, text: fn(v.text) }
  if (v.type && v.type !== 'text' && !v.content) return v // images and other blocks
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'type' ? x : mapTexts(x, fn)]))
}

/** Returns { output, originals } or undefined when nothing is worth changing. */
export function transform({ tool_name: tool, tool_input: input, tool_response: response }) {
  // The caller asked for the raw result in a file; condensing would corrupt that copy.
  if (input?._save_result_to_file) return undefined
  const texts = []
  mapTexts(response, t => (texts.push(t), t))
  let fn
  if (tool === 'ReadNotifications') fn = trimNotifications
  else if (PR_READ.test(tool)) {
    if (!COMMENT_METHODS.has(input?.method)) return undefined
    fn = trimReviewJson
  } else if (DOCS.test(tool)) {
    if (texts.reduce((n, t) => n + t.length, 0) <= DOCS_TOTAL) return undefined
    const budget = Math.max(DOCS_MIN_BLOCK, Math.floor(DOCS_TOTAL / Math.max(texts.length, 1)))
    fn = t => trimDocsText(t, budget)
  } else return undefined

  const originals = []
  const output = mapTexts(response, t => {
    const next = fn(t)
    if (next.length >= t.length) return t
    originals.push(t)
    return next
  })
  return originals.length ? { output, originals } : undefined
}

// ---- saved originals ----

/** Writes into a directory only this user can read, and expires what it left there before. */
function save(dir, name, text) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const info = lstatSync(dir)
  const uid = process.getuid?.()
  if (!info.isDirectory() || (uid !== undefined && info.uid !== uid)) throw new Error(`unsafe directory: ${dir}`)
  if (uid !== undefined) chmodSync(dir, 0o700)
  for (const old of readdirSync(dir)) {
    try {
      const file = join(dir, old)
      if (old.endsWith('.txt') && Date.now() - lstatSync(file).mtimeMs > KEEP_MS) unlinkSync(file)
    } catch {
      // another session removed it first
    }
  }
  const path = join(dir, `${name}.txt`)
  writeFileSync(path, text, { mode: 0o600, flag: 'wx' }) // never follows or overwrites an existing file
  return path.replace(/\\/g, '/')
}

export function run(raw, dir = join(tmpdir(), `lean-context-${process.getuid?.() ?? 'user'}`)) {
  const event = JSON.parse(raw)
  const result = transform(event)
  if (!result) return ''
  const id = String(event.tool_use_id ?? Date.now()).replace(/[^\w-]/g, '_')
  const path = save(dir, id, result.originals.join('\n\n----- next block -----\n\n')) // throws -> no trimming
  const note = `[lean-context: condensed; untouched original: ${path} — Read it when the full text matters]`
  let output = result.output
  const blocks = v => Array.isArray(v) && v.some(b => b?.type === 'text')
  const block = { type: 'text', text: note } // its own block, so JSON blocks stay parseable
  if (blocks(output)) output = [block, ...output]
  else if (blocks(output?.content)) output = { ...output, content: [block, ...output.content] }
  else {
    let noted = false
    output = mapTexts(output, t => (noted ? t : ((noted = true), `${note}\n${t}`)))
  }
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: output } })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.stdout.write(run(readFileSync(0, 'utf8')))
  } catch (error) {
    process.stderr.write(`lean-context: ${error?.message}\n`)
  }
}
