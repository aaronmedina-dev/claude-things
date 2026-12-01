// Commit messages and PR descriptions: where a command carries them, and what in them reads as written
// by an AI (attribution, mentions, typography and stock phrasing) or runs longer than the change needs.
// Pure functions; register.tsx reads files and runs git.
import type { Finding } from './lib'
import { gitCall, segments } from './lib'

// One piece of a message as the command gives it: the text itself, or a file to read it from.
export type MessagePart = { text: string } | { file: string }

export type PrPlan = {
  // The folder the command runs in, as it names it (`cd x &&`), else the session's.
  dir?: string
  sub: 'create' | 'edit'
  title?: string
  body?: MessagePart
  // The branch the PR merges into, when the command names it.
  base?: string
}

// The size of the change a message describes.
export type ChangeSize = { files: number; lines: number }

export type MessageOptions = {
  action: 'commit' | 'pr'
  // False in repositories where AI is the subject (Claude tooling): bare mentions are fine there.
  flagMentions: boolean
  size?: ChangeSize
}

// "$(cat <<'EOF' … EOF)", the way a message is usually passed whole: its text.
const HEREDOC = /^\$\(\s*cat\s+<<-?\s*(['"]?)(\w+)\1\s*\n([\s\S]*?)\n\s*\2\s*\)\s*$/

export function unwrapMessage(word: string): string {
  return HEREDOC.exec(word)?.[3] ?? word
}

// The message a `git commit` in this command is given: its -m texts and -F files, in order. An empty
// list when it names none (git opens an editor); undefined when there is no commit, or it reuses
// another commit's message (-C, -c, --no-edit), so there is nothing new to check.
export function commitMessage(command: string): MessagePart[] | undefined {
  for (const words of segments(command)) {
    const git = gitCall(words)
    if (git?.sub !== 'commit' || git.args.includes('--dry-run')) continue
    const parts: MessagePart[] = []
    const args = git.args
    for (let i = 0; i < args.length; i++) {
      const arg = args[i] ?? ''
      if (arg === '--') break
      if (arg === '--no-edit' || arg === '-C' || arg === '-c' || /^--(reuse|reedit)-message/.test(arg)) return undefined
      if (arg === '-m' || arg === '--message') parts.push({ text: unwrapMessage(args[++i] ?? '') })
      else if (arg.startsWith('--message=')) parts.push({ text: unwrapMessage(arg.slice('--message='.length)) })
      else if (arg === '-F' || arg === '--file') parts.push({ file: args[++i] ?? '' })
      else if (arg.startsWith('--file=')) parts.push({ file: arg.slice('--file='.length) })
      else if (/^-[a-zA-Z]+/.test(arg) && !arg.startsWith('--')) {
        // A short cluster: the first value option takes the rest of the cluster, or the next word.
        for (let at = 1; at < arg.length; at++) {
          const letter = arg[at]
          if (letter !== 'm' && letter !== 'F' && letter !== 'C' && letter !== 'c' && letter !== 't') continue
          const value = at + 1 < arg.length ? arg.slice(at + 1) : (args[++i] ?? '')
          if (letter === 'm') parts.push({ text: unwrapMessage(value) })
          if (letter === 'F') parts.push({ file: value })
          if (letter === 'C' || letter === 'c') return undefined
          break
        }
      }
    }
    return parts
  }
  return undefined
}

// The `gh pr create` or `gh pr edit` in this command, with the title, body and base it gives.
export function planPr(command: string): PrPlan | undefined {
  let dir: string | undefined
  for (const words of segments(command)) {
    if (words[0] === 'cd' && words[1] !== undefined) {
      dir = dir !== undefined && !words[1].startsWith('/') && !words[1].startsWith('~') ? `${dir}/${words[1]}` : words[1]
      continue
    }
    let i = 0
    while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i] ?? '')) i++
    const sub = words[i + 2]
    if (words[i] !== 'gh' || words[i + 1] !== 'pr' || (sub !== 'create' && sub !== 'edit')) continue
    const plan: PrPlan = { ...(dir !== undefined ? { dir } : {}), sub }
    const args = words.slice(i + 3)
    for (let a = 0; a < args.length; a++) {
      const arg = args[a] ?? ''
      const [name, inline] = arg.startsWith('--') && arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined]
      const value = () => inline ?? args[++a] ?? ''
      if (name === '-t' || name === '--title') plan.title = unwrapMessage(value())
      else if (name === '-b' || name === '--body') plan.body = { text: unwrapMessage(value()) }
      else if (name === '-F' || name === '--body-file') plan.body = { file: value() }
      else if (name === '-B' || name === '--base') plan.base = value()
    }
    return plan
  }
  return undefined
}

// What `gh pr create` needs to open the PR as a draft: `ok` when it already does (or there is no
// create), the command with `--draft` added after `gh pr create`, or `refuse` when it asks for a ready
// PR outright (`--draft=false`) or the create cannot be found in the text to add the flag.
export type DraftPlan = { kind: 'ok' } | { kind: 'rewrite'; command: string } | { kind: 'refuse'; reason: string }

// Where the `gh pr create` that runs sits in the text: outside quotes and at the start of a command
// (after a separator and any `VAR=value` words), so a mention in a quoted message or an `echo` before
// it is passed over and `--draft` lands on the real one.
function createAt(command: string): { start: number; end: number } | undefined {
  let quote: string | undefined
  let start = 0
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]
    if (quote === "'") {
      if (ch === "'") quote = undefined
      continue
    }
    if (quote === '"') {
      if (ch === '\\') i++
      else if (ch === '"') quote = undefined
      continue
    }
    if (ch === '\\') {
      i++
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }
    if (ch === ';' || ch === '\n' || ch === '|' || ch === '&' || ch === '(') {
      start = i + 1
      continue
    }
    const at = /^gh\s+pr\s+create\b/.exec(command.slice(i))
    if (at === null) continue
    const before = command.slice(start, i).trim()
    if (before === '' || before.split(/\s+/).every(word => /^[A-Za-z_][A-Za-z0-9_]*=\S*$/.test(word))) {
      return { start: i, end: i + at[0].length }
    }
  }
  return undefined
}

export function draftPr(command: string): DraftPlan {
  for (const words of segments(command)) {
    let i = 0
    while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i] ?? '')) i++
    if (words[i] !== 'gh' || words[i + 1] !== 'pr' || words[i + 2] !== 'create') continue
    const args = words.slice(i + 3)
    if (args.some(arg => arg === '--draft=false')) return { kind: 'refuse', reason: 'it asks for a ready PR (--draft=false)' }
    // --web hands the form to the browser, where gh does not take --draft; the person picks there.
    if (args.some(arg => arg === '--draft' || arg === '-d' || arg === '--draft=true' || arg === '--web' || arg === '-w')) {
      return { kind: 'ok' }
    }
    const at = createAt(command)
    if (at === undefined) return { kind: 'refuse', reason: 'the gh pr create in it could not be found to add --draft' }
    return { kind: 'rewrite', command: `${command.slice(0, at.end)} --draft${command.slice(at.end)}` }
  }
  return { kind: 'ok' }
}

type LineRule ={ kind: 'ai' | 'style'; pattern: RegExp; label: (match: string) => string; only?: 'commit' | 'pr' }

// Always flagged: the message says or shows that an AI wrote it.
const ATTRIBUTION: LineRule[] = [
  { kind: 'ai', pattern: /co-authored-by:.*(claude|anthropic|chatgpt|openai|copilot|gemini|\bgpt|\bai\b)/i, label: () => 'AI co-author trailer' },
  {
    kind: 'ai',
    pattern: /\b(generated|written|drafted|created|authored|assisted)\s+(with|by|using)\s+(an?\s+)?(\[?claude( code)?\]?|anthropic|chatgpt|openai|copilot|gemini|gpt[\w.-]*|llms?|ai)(?!\w)/i,
    label: m => `Authorship line: "${m}"`,
  },
  { kind: 'ai', pattern: /🤖/u, label: () => 'Robot emoji' },
  { kind: 'ai', pattern: /\bas an ai\b/i, label: () => '"As an AI"' },
  { kind: 'ai', pattern: /claude\.(ai|com)\S*/i, label: m => `Link to ${m}` },
]

// Flagged outside repositories where AI is the subject.
const MENTION: LineRule = {
  kind: 'ai',
  pattern: /\b(claude|anthropic|chatgpt|openai|copilot|gpt-?\d[\w.]*|llms?|gemini)\b|\bAI\b/i,
  label: m => `Mentions AI: "${m}"`,
}

// Typography and structure AI writing leaves behind.
const TRACES: LineRule[] = [
  { kind: 'style', pattern: /—/, label: () => 'Em dash' },
  { kind: 'style', pattern: /–/, label: () => 'En dash' },
  { kind: 'style', pattern: /[“”‘’]/, label: () => 'Curly quotes' },
  { kind: 'style', pattern: /…/, label: () => 'Ellipsis character' },
  { kind: 'style', pattern: /[→⇒⟶]/, label: () => 'Arrow character' },
  { kind: 'style', pattern: /(?!🤖)\p{Extended_Pictographic}/u, label: m => `Emoji ${m}` },
  { kind: 'style', pattern: /\*\*[^*]+:\*\*|\*\*[^*]+\*\*:/, label: m => `Bold label ${m}` },
  { kind: 'style', pattern: /^#{1,3}\s*(summary|test plan|testing|changes|overview|motivation|context)\b.*$/i, label: m => `Template heading "${m.trim()}"`, only: 'pr' },
  { kind: 'style', pattern: /^\s*[-*]\s\[[ xX]\]\s.*$/, label: () => 'Checkbox test plan' },
]

// Stock wording AI writing leans on.
const PHRASES =
  /\b(delv(e|es|ed|ing)|seamless(ly)?|robust|comprehensive(ly)?|leverag(e|es|ed|ing)|utili[sz](e|es|ed|ing|ation)|streamlin(e|es|ed|ing)|facilitat(e|es|ed|ing)|furthermore|moreover|additionally|notably|it'?s worth noting|in summary|in conclusion|to summari[sz]e|holistic|pivotal|meticulous(ly)?|underscor(e|es|ed|ing)|showcas(e|es|ed|ing)|empower(s|ed|ing)?|cutting-edge|game-?changer|ensur(e|es|ing) that|this (commit|pr|pull request|change) (introduces|adds|ensures|aims|implements|enhances))\b/gi

function lineFindings(path: string, line: string, number: number, options: MessageOptions): Finding[] {
  const found: Finding[] = []
  const add = (rule: LineRule) => {
    if (rule.only !== undefined && rule.only !== options.action) return false
    const match = rule.pattern.exec(line)
    if (match === null) return false
    found.push({ path, line: number, kind: rule.kind, label: rule.label(match[0]), value: match[0] })
    return true
  }
  const isAttributed = ATTRIBUTION.map(add).some(Boolean)
  if (options.flagMentions && !isAttributed) add(MENTION)
  TRACES.forEach(add)
  const phrases = new Set([...line.matchAll(PHRASES)].map(match => match[0].toLowerCase()))
  for (const phrase of phrases) found.push({ path, line: number, kind: 'style', label: `AI-style wording: "${phrase}"`, value: phrase })
  return found
}

// Words a message of this kind may run to for a change this size; it grows with the change, gently.
export function wordBudget(action: 'commit' | 'pr', size: ChangeSize): number {
  const weight = Math.sqrt(size.files + size.lines / 50)
  return Math.round(action === 'commit' ? 15 + 12 * weight : 40 + 25 * weight)
}

// How far past the budget a message may run before it is flagged: a nudge, not a word count to hit.
const SLACK = 1.25

// A change big enough that a message without a body says too little.
const NEEDS_BODY = 8

const words = (text: string) => text.split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length

// What to flag in a commit message (its subject is the first line) or a PR's title and body (the
// title is the first line, as `prText` lays it out).
export function checkMessage(path: string, text: string, options: MessageOptions): Finding[] {
  const lines = text.split('\n')
  const findings = lines.flatMap((line, index) => lineFindings(path, line, index + 1, options))
  if (options.size === undefined) return findings

  // The subject or title stands apart; the length rule weighs the body.
  const body = lines.slice(1).join('\n')
  const count = words(body)
  const budget = wordBudget(options.action, options.size)
  const change = `${options.size.files} file${options.size.files === 1 ? '' : 's'}, ${options.size.lines} changed line${options.size.lines === 1 ? '' : 's'}`
  if (count > budget * SLACK) {
    findings.push({ path, kind: 'length', label: `Longer than this change needs: ${count} words where about ${budget} covers ${change}` })
  } else if (count === 0 && options.size.files + options.size.lines / 50 >= NEEDS_BODY) {
    findings.push({ path, kind: 'length', label: `No ${options.action === 'commit' ? 'body' : 'description'} for a change this size (${change}): add a line or two on what and why` })
  }
  return findings
}

// A PR's title and body as one text to check and show: the title on the first line.
export function prText(title: string | undefined, body: string): string {
  return `${title ?? ''}\n${body === '' ? '' : `\n${body}`}`
}

// Sums `git diff --numstat` output: files touched and lines added plus removed (binary files count as files only).
export function numstatSize(output: string): ChangeSize {
  let files = 0
  let lines = 0
  for (const row of output.split('\n')) {
    const [added, removed] = row.split('\t')
    if (added === undefined || removed === undefined || row.trim() === '') continue
    files++
    lines += (Number(added) || 0) + (Number(removed) || 0)
  }
  return { files, lines }
}
