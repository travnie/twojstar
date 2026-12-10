// PostToolUse hook: condense noisy tool results, keep the untouched original in a file.
// Fails open: any error means no output, so the result reaches the model unchanged.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const MIN_BODY = 800 // shorter bot bodies pass whole
const MAX_BODY = 1200
const MAX_EDITED = 600 // edited bot status comments
const DOCS_TOTAL = 8000 // docs search results at or under this pass whole
const DOCS_MIN_BLOCK = 600
const BOT =
  /\[bot\]$|^(coderabbitai|kanarek-companion|sourcery-ai|chatgpt-codex-connector|mergify|github-actions|dependabot|copilot-pull-request-reviewer|gemini-code-assist|deepsource-io|sonarqubecloud|codecov)$/i
const OWN = /^claudiusz69/i
const COMMENT_METHODS = new Set(['get_review_comments', 'get_comments', 'get_reviews'])
const PR_READ = /__pull_request_read$/
// Search tools only. Page fetches stay whole: the model asked for that page.
const DOCS =
  /__(search_claude_code_docs|search_claude_ai_documentation|search_openai_docs|search_cloudflare_documentation|microsoft_docs_search)$|google[_-]developer\w*__search_documents$|cloudflare__docs$/i
const HTML_TAGS =
  /<\/?(?:details|summary|dl|dd|dt|sup|sub|br|blockquote|p|div|span|strong|em|b|i|table|thead|tbody|tr|td|th|ul|ol|li|h[1-6]|source|hr)\b[^>]*>/gi

// ---- code protection ----

/** Swaps fenced blocks and inline code for placeholders so no cleanup touches code. */
function protect(text) {
  const blocks = []
  const keep = (code, lang) => `\u0000${blocks.push({ code, lang }) - 1}\u0000`
  const lines = text.split('\n')
  const out = []
  for (let i = 0; i < lines.length; i++) {
    const open = /^((?:[ \t]*>)*[ \t]*)(`{3,}|~{3,})[ \t]*([^`\s]*)/.exec(lines[i])
    if (!open) {
      out.push(lines[i])
      continue
    }
    const [, , mark, lang] = open
    const close = new RegExp(`^(?:[ \\t]*>)*[ \\t]*${mark[0]}{${mark.length},}[ \\t]*\\r?$`)
    let j = i + 1
    while (j < lines.length && !close.test(lines[j])) j++
    out.push(keep(lines.slice(i, j + 1).join('\n'), lang.toLowerCase()))
    i = j
  }
  const masked = out.join('\n').replace(/(`+)(?!`)[^\n]*?[^`\n]\1(?!`)/g, m => keep(m, 'inline'))
  return { masked, blocks }
}

function restore(text, blocks) {
  // inline spans can sit inside nothing else, so one pass is enough
  return text.replace(/\u0000(\d+)\u0000/g, (_, n) => blocks[Number(n)].code)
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

const plain = s => s.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()

/** Blocks holding a diff/suggestion stay open; every other one folds to one line. */
function foldDetails(s, blocks) {
  let out = ''
  let i = 0
  for (let d = findDetails(s, 0); d; d = findDetails(s, i)) {
    out += s.slice(i, d.start)
    i = d.end
    let inner = s.slice(d.innerStart, d.innerEnd)
    const hasFix = [...inner.matchAll(/\u0000(\d+)\u0000/g)].some(m => /^(diff|suggestion)/.test(blocks[Number(m[1])].lang))
    const nested = /<details\b/i.test(inner)
    const summary = /<summary>([\s\S]*?)<\/summary>/i.exec(inner)
    const title = (summary && plain(summary[1])) || 'details'
    if (summary) inner = inner.replace(summary[0], '')
    if (hasFix || nested) {
      out += `▸ ${title}\n${foldDetails(inner, blocks).trim()}\n`
    } else {
      const first = inner.split('\n').map(plain).find(Boolean) ?? ''
      const short = restore(first, blocks).replace(/\s+/g, ' ')
      out += `▸ ${title}${short ? ` — ${short.length > 160 ? `${short.slice(0, 160)}…` : short}` : ''}\n`
    }
  }
  return out + s.slice(i)
}

// ---- bot comments ----

/** Never cuts inside a fenced block: keeps it whole if small enough, else drops it. */
function cap(text, max) {
  if (text.length <= max) return text
  let at = text.lastIndexOf('\n', max)
  if (at < max / 2) at = max
  const { masked, blocks } = protect(text)
  let shift = 0
  for (const m of masked.matchAll(/\u0000(\d+)\u0000/g)) {
    const start = m.index + shift
    const end = start + blocks[Number(m[1])].code.length
    shift += blocks[Number(m[1])].code.length - m[0].length
    if (at > start && at < end) {
      at = end <= max * 2 ? end : start
      break
    }
  }
  if (at >= text.length) return text
  return `${text.slice(0, at).trimEnd()}\n… [+${text.length - at} chars]`
}

export function condense(body, max = MAX_BODY) {
  const { masked, blocks } = protect(body.replace(/\r\n/g, '\n'))
  let s = masked.replace(/<!--[\s\S]*?-->/g, '')
  s = foldDetails(s, blocks)
  s = s
    .replace(/<picture>[\s\S]*?<\/picture>/gi, '')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, '$1')
    .replace(HTML_TAGS, '')
    .replace(/^>\s*\[!(?:IMPORTANT|NOTE|TIP|WARNING|CAUTION)\][^\n]*\n(?:>[^\n]*\n?)*/gim, '')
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
      data.comment = next
      const json = JSON.stringify(data)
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
    const o = { ...v }
    const who = o.author ?? o.user?.login
    if (typeof o.body === 'string' && o.body.length >= MIN_BODY && isBot(who, o.user?.type)) {
      const next = condense(o.body)
      if (next.length < o.body.length) {
        o.body = next
        count++
      }
    }
    for (const k of Object.keys(o)) if (k !== 'body') o[k] = walk(o[k])
    return o
  }
  const out = walk(parsed)
  return count ? JSON.stringify(out) : text
}

// ---- docs search ----

function head(text, max) {
  if (text.length <= max) return text
  let at = text.lastIndexOf('\n', max)
  if (at < max / 2) at = max
  let out = text.slice(0, at).trimEnd()
  if ((out.match(/^[ \t]*```/gm) ?? []).length % 2) out += '\n```'
  return `${out}\n… [+${text.length - at} chars]`
}

/** One hit per block keeps its title and link, which come first. */
export function trimDocsText(text, budget) {
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return head(text, budget)
  }
  if (!parsed || typeof parsed !== 'object') return head(text, budget)
  const walk = (v, key) => {
    if (typeof v === 'string') return /url|link|href/i.test(key) ? v : head(v, DOCS_MIN_BLOCK)
    if (Array.isArray(v)) return v.map(x => walk(x, key))
    if (!v || typeof v !== 'object') return v
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]))
  }
  return head(JSON.stringify(walk(parsed, '')), budget * 3)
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

export function run(raw, dir = join(tmpdir(), 'lean-context')) {
  const event = JSON.parse(raw)
  const result = transform(event)
  if (!result) return ''
  const id = String(event.tool_use_id ?? Date.now()).replace(/[^\w-]/g, '_')
  const path = join(dir, `${id}.txt`).replace(/\\/g, '/')
  mkdirSync(dir, { recursive: true })
  writeFileSync(path, result.originals.join('\n\n----- next block -----\n\n')) // throws -> no trimming
  const note = `[lean-context: condensed; untouched original: ${path} — Read it when the full text matters]\n`
  let noted = false
  const output = mapTexts(result.output, t => (noted ? t : ((noted = true), note + t)))
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: output } })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.stdout.write(run(readFileSync(0, 'utf8')))
  } catch (error) {
    process.stderr.write(`lean-context: ${error?.message}\n`)
  }
}
