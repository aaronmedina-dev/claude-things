// What a transcript's first and last chunks say about its session, ported from the session monitor
// web app (src/history.ts); keep the two in step. Transcripts can be many megabytes, so register.tsx
// reads only a head and a tail chunk and hands their text here; either may start or end mid-line.
import type { HistoryEntry } from '../types'

export type TranscriptSummary = {
  sessionId?: string
  cwd?: string
  customTitle?: string
  aiTitle?: string
  firstPrompt?: string
  lastPrompt?: string
  startedAt?: number
  lastActiveAt?: number
}

const MAX_TITLE = 120
const UUID_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/
// Turns a person did not type: notifications, peer and plugin messages; a missing origin is a prompt.
const NOT_TYPED_ORIGINS = new Set(['task-notification', 'peer', 'plugin', 'system'])

// Only top-level session transcripts (`projects/<dir>/<uuid>.jsonl`); subagent and workflow
// transcripts live in folders below.
export function isSessionTranscript(relativePath: string): boolean {
  const parts = relativePath.split('/')
  return parts.length === 2 && parts[0] !== '' && UUID_FILE.test(parts[1] ?? '')
}

export function oneLine(text: string, max = MAX_TITLE): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

// Slash commands are logged as `<command-name>/x</command-name><command-args>y</command-args>`.
function commandText(text: string): string | undefined {
  const name = /<command-name>([^<]*)<\/command-name>/.exec(text)?.[1]
  if (name === undefined) return undefined
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1] ?? ''
  return `${name.trim()} ${args.trim()}`.trim()
}

// The words a person typed in a user entry, or undefined for tool results, meta and system turns.
export function promptText(entry: Record<string, unknown>): string | undefined {
  if (entry.type !== 'user' || entry.isMeta === true || entry.isSidechain === true) return undefined
  const origin = entry.origin as { kind?: unknown } | undefined
  if (typeof origin?.kind === 'string' && NOT_TYPED_ORIGINS.has(origin.kind)) return undefined
  const content = (entry.message as { content?: unknown } | undefined)?.content
  let text: string | undefined
  if (typeof content === 'string') text = content
  else if (Array.isArray(content)) {
    const first = content[0] as { type?: unknown; text?: unknown } | undefined
    if (first?.type === 'text' && typeof first.text === 'string') text = first.text
  }
  if (text === undefined) return undefined
  const trimmed = text.trim()
  if (trimmed.startsWith('<')) {
    const command = commandText(trimmed)
    return command === undefined || command === '' ? undefined : command
  }
  if (trimmed === '' || trimmed.startsWith('[Request interrupted') || trimmed.startsWith('[Image: source:')) {
    return undefined
  }
  return trimmed
}

// A pasted image can make a user line far longer than the head chunk; its first text block still
// comes before the image data, so it is read straight from the cut line.
function promptFromCutLine(line: string): string | undefined {
  if (!line.includes('"type":"user"') || line.includes('"isMeta":true') || line.includes('"isSidechain":true')) {
    return undefined
  }
  const match = /"content":(?:"((?:[^"\\]|\\.)*)"|\[\{"type":"text","text":"((?:[^"\\]|\\.)*)")/.exec(line)
  const raw = match?.[1] ?? match?.[2]
  if (raw === undefined) return undefined
  try {
    return promptText({ type: 'user', message: { content: JSON.parse(`"${raw}"`) as string } })
  } catch {
    return undefined
  }
}

function timeOf(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : undefined
}

function parseLines(text: string, onEntry: (entry: Record<string, unknown>) => void, onCut: (line: string) => void) {
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    let entry: unknown
    try {
      entry = JSON.parse(line)
    } catch {
      onCut(line)
      continue
    }
    if (typeof entry === 'object' && entry !== null) onEntry(entry as Record<string, unknown>)
  }
}

/*
 * `head` is the start of the file; `tail` its end (the same text when the file fits in one chunk).
 * The first cwd is the folder the session was started in, which is where `claude --resume` finds it;
 * titles and the last prompt are re-logged as the session goes on, so the last one seen wins.
 */
export function summarizeTranscript(head: string, tail: string): TranscriptSummary {
  const summary: TranscriptSummary = {}
  const take = (entry: Record<string, unknown>, isHead: boolean) => {
    if (typeof entry.sessionId === 'string') summary.sessionId ??= entry.sessionId
    if (typeof entry.cwd === 'string' && entry.cwd !== '') summary.cwd ??= entry.cwd
    const time = timeOf(entry.timestamp)
    if (time !== undefined) {
      if (isHead) summary.startedAt ??= time
      summary.lastActiveAt = Math.max(summary.lastActiveAt ?? 0, time)
    }
    if (entry.type === 'custom-title' && typeof entry.customTitle === 'string' && entry.customTitle.trim() !== '') {
      summary.customTitle = entry.customTitle.trim()
    } else if (entry.type === 'ai-title' && typeof entry.aiTitle === 'string' && entry.aiTitle.trim() !== '') {
      summary.aiTitle = entry.aiTitle.trim()
    } else if (entry.type === 'last-prompt' && typeof entry.lastPrompt === 'string' && entry.lastPrompt.trim() !== '') {
      summary.lastPrompt = entry.lastPrompt.trim()
    } else if (isHead && summary.firstPrompt === undefined) {
      const prompt = promptText(entry)
      if (prompt !== undefined) summary.firstPrompt = prompt
    }
  }
  const takeCut = (line: string) => {
    summary.firstPrompt ??= promptFromCutLine(line)
  }
  parseLines(head, entry => take(entry, true), takeCut)
  if (tail !== head) parseLines(tail, entry => take(entry, false), () => undefined)
  return summary
}

// The custom title if set, else Claude's own title for it, else the first prompt.
export function titleOf(summary: TranscriptSummary): string {
  return oneLine(summary.customTitle ?? summary.aiTitle ?? summary.firstPrompt ?? summary.lastPrompt ?? '')
}

export function matchesQuery(entry: Pick<HistoryEntry, 'title' | 'lastPrompt' | 'cwd'>, query: string): boolean {
  const words = queryWords(query)
  if (words.length === 0) return true
  const haystack = `${entry.title}\n${entry.lastPrompt}\n${entry.cwd}`.toLowerCase()
  return words.every(word => haystack.includes(word))
}

export function queryWords(query: string): string[] {
  return [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))]
}

// The session a file under `projects/` belongs to: its own `<dir>/<uuid>.jsonl`, or anything in the
// `<dir>/<uuid>/` folder beside it (subagent and workflow transcripts; the search reads only `.jsonl`
// files, so saved tool results are not searched).
export function sessionOfPath(relativePath: string): { sessionId: string; isMain: boolean } | undefined {
  const parts = relativePath.split('/')
  if (parts.length < 2 || parts[0] === '') return undefined
  if (parts.length === 2) {
    return isSessionTranscript(relativePath) ? { sessionId: (parts[1] ?? '').slice(0, -'.jsonl'.length), isMain: true } : undefined
  }
  const id = parts[1] ?? ''
  return UUID_FILE.test(`${id}.jsonl`) ? { sessionId: id, isMain: false } : undefined
}

/*
 * `filesPerWord[i]` lists the files (relative to `projects/`) holding word i. A session matches when
 * every word is somewhere among its files, not necessarily the same one: a word in the prompt and
 * another in a workflow agent's transcript still find it. Each hit names the file to quote from,
 * the session's own transcript when it holds the first word.
 */
export function sessionsHoldingAll(filesPerWord: readonly (readonly string[])[]): Map<string, { file: string; isMain: boolean }> {
  const hits = new Map<string, { file: string; isMain: boolean }>()
  if (filesPerWord.length === 0) return hits
  const [first = [], ...rest] = filesPerWord
  for (const file of first) {
    const session = sessionOfPath(file)
    if (session === undefined) continue
    const current = hits.get(session.sessionId)
    if (current === undefined || (!current.isMain && session.isMain)) hits.set(session.sessionId, { file, isMain: session.isMain })
  }
  for (const files of rest) {
    const holding = new Set(files.map(file => sessionOfPath(file)?.sessionId))
    for (const id of hits.keys()) if (!holding.has(id)) hits.delete(id)
  }
  return hits
}

// Where the first hit starts, in bytes from the start of the file, from `grep -ob` output
// (`<offset>:<match>` per hit), or undefined when grep printed none.
export function matchOffset(grepOutput: string): number | undefined {
  const digits = /^(\d+):/.exec(grepOutput)?.[1]
  return digits === undefined ? undefined : Number(digits)
}

const MAX_SNIPPET = 160
// How much is quoted ahead of the hit: little, so the word still shows where a pane cuts the line.
const SNIPPET_LEAD = 24
// What can stand between two strings of a JSON line: punctuation, and at most one number or literal.
const BETWEEN_STRINGS = /^[\s:,{}[\]]*(?:(?:true|false|null|-?\d[\d.eE+-]*)[\s:,{}[\]]*)?$/

// Inside a JSON string a character after an odd run of backslashes is escaped: `\"` is no closing quote.
function isEscaped(text: string, at: number): boolean {
  let slashes = 0
  while (text[at - 1 - slashes] === '\\') slashes += 1
  return slashes % 2 === 1
}

function openingQuote(line: string, before: number): number {
  for (let i = before - 1; i >= 0; i -= 1) if (line[i] === '"' && !isEscaped(line, i)) return i
  return -1
}

function closingQuote(line: string, from: number): number {
  for (let i = isEscaped(line, from) ? from + 1 : from; i < line.length; i += 1) {
    if (line[i] === '\\') i += 1
    else if (line[i] === '"') return i
  }
  return -1
}

// The inside of a JSON string, or a piece of one, as the text it stands for.
function unescapeJson(body: string): string {
  // An escape the piece ends partway through cannot be read, so it is left off.
  const cut = /\\(?:u[0-9a-fA-F]{0,3})?$/.exec(body)
  const whole = cut !== null && !isEscaped(body, cut.index) ? body.slice(0, cut.index) : body
  try {
    return JSON.parse(`"${whole}"`) as string
  } catch {
    // A piece that starts partway through an escape; the common escapes are still undone.
    return whole.replace(/\\[nrt]/g, ' ').replace(/\\"/g, '"').replace(/\\\\/g, '\\')
  }
}

/*
 * The first hit of `word` in `stretch`, quoted in context. `stretch` is raw transcript cut out by
 * bytes around the hit, so it starts and ends anywhere and may run over other lines. When the hit
 * sits in a JSON string that is a value (a prompt, a reply, tool output), only that string is quoted,
 * unescaped; a hit in a key or between strings is quoted raw. Nothing is quoted that is not there:
 * an ellipsis marks each end where the text goes on.
 */
export function snippetAround(stretch: string, word: string): string {
  // A character the cut went through arrives as U+FFFD.
  const whole = stretch.replace(/^\uFFFD+|\uFFFD+$/g, '')
  const hit = word === '' ? null : new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').exec(whole)
  if (hit === null) return ''
  const lineStart = whole.lastIndexOf('\n', hit.index) + 1
  const lineEnd = whole.indexOf('\n', hit.index)
  const line = whole.slice(lineStart, lineEnd === -1 ? undefined : lineEnd)
  const at = hit.index - lineStart
  const open = openingQuote(line, at)
  const close = closingQuote(line, at)
  const isKey = close !== -1 && /^\s*:/.test(line.slice(close + 1))
  const isBetween = open !== -1 && close !== -1 && BETWEEN_STRINGS.test(line.slice(open + 1, close))
  const isText = !isKey && !isBetween && (close === -1 || close >= at + hit[0].length)
  const start = isText ? open + 1 : 0
  const end = isText && close !== -1 ? close : line.length
  const read = isText ? unescapeJson : (text: string) => text
  const before = read(line.slice(start, at)).replace(/\s+/g, ' ').trimStart()
  const lead = before.length > SNIPPET_LEAD ? before.slice(-SNIPPET_LEAD).replace(/^\S*\s/, '') : before
  const goesOnBefore = before.length > SNIPPET_LEAD || lineStart + start === 0
  const goesOnAfter = isText ? close === -1 : lineEnd === -1
  return oneLine(`${goesOnBefore ? '…' : ''}${lead}${read(line.slice(at, end))}${goesOnAfter ? '…' : ''}`, MAX_SNIPPET)
}

// Single-quoted for zsh and sh: nothing inside expands, and a quote is closed, escaped and reopened.
export function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`
}

export function resumeCommand(cwd: string, sessionId: string): string {
  return `cd ${shellQuote(cwd)} && claude --resume ${sessionId}`
}

export function shortPath(path: string, home: string): string {
  if (home !== '' && (path === home || path.startsWith(`${home}/`))) return `~${path.slice(home.length)}`
  return path
}

export function openFolderArgv(command: string, folder: string): string[] {
  const parts = command.trim().split(/\s+/).filter(Boolean)
  return parts.length === 0 ? ['open', folder] : [...parts, folder]
}

export function parseLivePids(psOutput: string): Set<number> {
  const pids = new Set<number>()
  for (const line of psOutput.split('\n')) {
    const pid = Number.parseInt(line.trim(), 10)
    if (Number.isFinite(pid)) pids.add(pid)
  }
  return pids
}

// A session registry file's pid and id, or undefined when it has neither.
export function registryEntry(text: string): { pid: number; sessionId: string } | undefined {
  try {
    const value = JSON.parse(text) as { pid?: unknown; sessionId?: unknown }
    return typeof value.pid === 'number' && typeof value.sessionId === 'string'
      ? { pid: value.pid, sessionId: value.sessionId }
      : undefined
  } catch {
    return undefined
  }
}

// The session-monitor mod's "Open folders with" from the settings (as $.settings.read gives them), so
// folders open in the same app from both panes when this mod's own option is left empty.
export function sessionMonitorOpenWith(settings: unknown): string {
  const configs = (settings as { pluginConfigs?: Record<string, { options?: { openFolderWith?: unknown } } | undefined> } | undefined)
    ?.pluginConfigs
  const value = configs?.['session-monitor@inline']?.options?.openFolderWith ?? configs?.['session-monitor']?.options?.openFolderWith
  return typeof value === 'string' ? value : ''
}

const DAY_MS = 24 * 60 * 60 * 1000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function startOfDay(time: number): number {
  const date = new Date(time)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

export function dayLabel(time: number, now: number): string {
  const days = Math.round((startOfDay(now) - startOfDay(time)) / DAY_MS)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  const date = new Date(time)
  const label = `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`
  return date.getFullYear() === new Date(now).getFullYear() ? label : `${label} ${date.getFullYear()}`
}

// Entries are newest first; each day keeps that order.
export function groupByDay(entries: readonly HistoryEntry[], now: number): { label: string; entries: HistoryEntry[] }[] {
  const groups: { label: string; entries: HistoryEntry[] }[] = []
  for (const entry of entries) {
    const label = dayLabel(entry.lastActiveAt, now)
    const last = groups[groups.length - 1]
    if (last?.label === label) last.entries.push(entry)
    else groups.push({ label, entries: [entry] })
  }
  return groups
}

export function formatAge(since: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - since) / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}
