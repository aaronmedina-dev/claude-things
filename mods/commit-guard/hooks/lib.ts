// What a commit would add, and what in it should not be committed: secrets, personal information and
// config files. Pure functions; register.tsx runs git and asks the person.
import type { FileDecision, Outcome, Review, ReviewAction, ReviewFile, Visibility } from '../types'

export type CommitPlan = {
  // The folder the commit runs in, as the command names it (`cd x &&`, `git -C x`), else the session's.
  dir?: string
  // `git commit -a`: every modified tracked file is committed too.
  commitAll: boolean
  // `git commit <paths>`: those files are committed as they are in the working tree.
  commitPaths: string[]
  // A `git add -A` / `git add .` / `git add -u` earlier in the same command.
  addAll: boolean
  // `git add <paths>` earlier in the same command.
  addPaths: string[]
}

// secret, personal, config: in a file's content. ai, style, length: in a commit message or PR description.
export type FindingKind = 'secret' | 'personal' | 'config' | 'ai' | 'style' | 'length'

export type Finding = {
  path: string
  // 1-based line in the version being committed; absent for a finding about the file itself.
  line?: number
  kind: FindingKind
  label: string
  // The flagged text, as it appears in the file.
  value?: string
}

const SEPARATORS = new Set(['&&', '||', ';', '|', '&', '\n'])

// Splits a shell command into words and the separators between commands, keeping quoted text whole
// (a heredoc commit message inside "$(cat <<'EOF' … EOF)" stays one word).
export function shellWords(command: string): string[] {
  const words: string[] = []
  let current = ''
  let hasWord = false
  let quote: '"' | "'" | undefined
  const flush = () => {
    if (hasWord) words.push(current)
    current = ''
    hasWord = false
  }
  for (let i = 0; i < command.length; i++) {
    const char = command[i] ?? ''
    if (quote !== undefined) {
      if (char === quote) quote = undefined
      else if (char === '\\' && quote === '"' && i + 1 < command.length) current += command[++i]
      else current += char
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      hasWord = true
    } else if (char === '\\' && i + 1 < command.length) {
      current += command[++i]
      hasWord = true
    } else if (char === ' ' || char === '\t') {
      flush()
    } else if (char === '\n' || char === ';') {
      flush()
      words.push(char)
    } else if (char === '&' || char === '|') {
      flush()
      const pair = command[i + 1] === char ? `${char}${char}` : char
      words.push(pair)
      i += pair.length - 1
    } else {
      current += char
      hasWord = true
    }
  }
  flush()
  return words
}

// The command's simple commands, each as its words.
export function segments(command: string): string[][] {
  const list: string[][] = [[]]
  for (const word of shellWords(command)) {
    if (SEPARATORS.has(word)) list.push([])
    else list[list.length - 1]?.push(word)
  }
  return list.filter(words => words.length > 0)
}

// git's own options before the subcommand that take a value.
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path'])
// `git commit` options that take a value as the next word.
const COMMIT_VALUE_OPTIONS = new Set([
  '-m', '--message', '-F', '--file', '-C', '--reuse-message', '-c', '--reedit-message', '--author', '--date',
  '-t', '--template', '--fixup', '--squash', '--cleanup', '--trailer', '--pathspec-from-file',
])
const COMMIT_VALUE_SHORT = new Set(['m', 'F', 'C', 'c', 't'])

export type GitCall = { dir?: string; sub: string; args: string[] }

// A git command's -C folder, subcommand and the arguments after it; undefined when the words run no git.
export function gitCall(words: string[]): GitCall | undefined {
  let i = 0
  while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i] ?? '')) i++
  if (words[i] !== 'git') return undefined
  i++
  let dir: string | undefined
  while (i < words.length && (words[i] ?? '').startsWith('-')) {
    const option = words[i] ?? ''
    if (option === '-C') dir = words[i + 1]
    i += GIT_VALUE_OPTIONS.has(option) ? 2 : 1
  }
  const sub = words[i]
  return sub === undefined ? undefined : { ...(dir !== undefined ? { dir } : {}), sub, args: words.slice(i + 1) }
}

// The positional words of a command's arguments, skipping options (and the values of those that take one).
function positionals(args: string[], takesValue: (option: string) => boolean): string[] {
  const found: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (arg === '--') return [...found, ...args.slice(i + 1)]
    if (!arg.startsWith('-') || arg === '-') {
      found.push(arg)
      continue
    }
    if (!arg.includes('=') && takesValue(arg)) i++
  }
  return found
}

function commitTakesValue(option: string): boolean {
  if (COMMIT_VALUE_OPTIONS.has(option)) return true
  // A short cluster like -am takes the next word when it ends in a value option.
  return /^-[a-zA-Z]+$/.test(option) && COMMIT_VALUE_SHORT.has(option.slice(-1))
}

function isCommitAll(args: string[]): boolean {
  for (const arg of args) {
    if (arg === '--') return false
    if (arg === '--all') return true
    if (/^-[a-zA-Z]+$/.test(arg)) {
      // In a cluster, letters after a value option are its value (-mall is a message).
      for (const letter of arg.slice(1)) {
        if (letter === 'a') return true
        if (COMMIT_VALUE_SHORT.has(letter)) break
      }
    }
  }
  return false
}

// The commit a shell command would make, or undefined when it makes none (or only a dry run).
export function planCommit(command: string): CommitPlan | undefined {
  let dir: string | undefined
  let addAll = false
  const addPaths: string[] = []
  for (const words of segments(command)) {
    if (words[0] === 'cd' && words[1] !== undefined) {
      dir = dir !== undefined && !words[1].startsWith('/') && !words[1].startsWith('~') ? `${dir}/${words[1]}` : words[1]
      continue
    }
    const git = gitCall(words)
    if (git === undefined) continue
    const where = git.dir !== undefined ? (dir !== undefined && !git.dir.startsWith('/') ? `${dir}/${git.dir}` : git.dir) : dir
    if (git.sub === 'add') {
      if (git.args.some(arg => ['-A', '--all', '-u', '--update'].includes(arg))) addAll = true
      for (const path of positionals(git.args, option => option === '--chmod' || option === '--pathspec-from-file')) {
        if (path === '.' || path === ':/' || path === '*') addAll = true
        else addPaths.push(path)
      }
      continue
    }
    if (git.sub === 'commit') {
      if (git.args.includes('--dry-run')) continue
      return {
        ...(where !== undefined ? { dir: where } : {}),
        commitAll: isCommitAll(git.args),
        commitPaths: positionals(git.args, commitTakesValue),
        addAll,
        addPaths,
      }
    }
  }
  return undefined
}

// The 1-based new-file line numbers a `git diff -U0` adds, and whether git called the file binary.
export function addedLines(diff: string): { lines: number[]; isBinary: boolean } {
  const lines: number[] = []
  let next = 0
  let isBinary = false
  for (const row of diff.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row)
    if (hunk !== null) {
      next = Number.parseInt(hunk[1] ?? '0', 10)
      continue
    }
    if (row.startsWith('Binary files ')) isBinary = true
    else if (row.startsWith('+++') || row.startsWith('---')) continue
    else if (row.startsWith('+') && next > 0) lines.push(next++)
    else if (row.startsWith(' ') && next > 0) next++
  }
  return { lines, isBinary }
}

export function globToRegExp(glob: string): RegExp {
  let source = ''
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i] ?? ''
    if (char === '*' && glob[i + 1] === '*') {
      source += '.*'
      i++
      if (glob[i + 1] === '/') i++
    } else if (char === '*') source += '[^/]*'
    else if (char === '?') source += '[^/]'
    else source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  // A glob without a slash matches the file name in any folder, as .gitignore does.
  return new RegExp(glob.includes('/') ? `^${source}$` : `(^|/)${source}$`)
}

export function listOption(value: unknown): string[] {
  return typeof value === 'string'
    ? value
        .split(',')
        .map(item => item.trim())
        .filter(Boolean)
    : []
}

const CONFIG_FILES: { pattern: RegExp; label: string; unless?: RegExp }[] = [
  { pattern: /(^|\/)\.env(\.[^/]+)?$/, label: 'Environment file (.env)', unless: /\.(example|sample|template|dist|defaults)$/ },
  { pattern: /\.(pem|key|p12|pfx|jks|keystore|ppk|asc)$/, label: 'Key or certificate store' },
  { pattern: /(^|\/)id_(rsa|dsa|ecdsa|ed25519)$/, label: 'SSH private key' },
  { pattern: /(^|\/)auth\.json$/, label: 'Composer auth.json (repository credentials)' },
  { pattern: /(^|\/)app\/etc\/env\.php$/, label: 'Magento env.php (database and service credentials)' },
  { pattern: /(^|\/)wp-config\.php$/, label: 'WordPress wp-config.php (database credentials)' },
  { pattern: /(^|\/)(\.npmrc|\.pypirc|\.netrc|\.git-credentials|\.dockercfg)$/, label: 'Credentials file' },
  { pattern: /(^|\/)(credentials|credentials\.json|service[-_]account[^/]*\.json)$/, label: 'Cloud credentials file' },
  { pattern: /\.tfstate(\.backup)?$/, label: 'Terraform state (can hold secrets)' },
  { pattern: /(^|\/)(kubeconfig|\.kube\/config)$/, label: 'Kubernetes config' },
  { pattern: /(^|\/)\.claude\/settings\.local\.json$/, label: 'Personal Claude Code settings' },
  { pattern: /\.(sql|sql\.gz|dump|bak)$/, label: 'Database dump or backup' },
]

// Files whose contents are generated or vendored: names are still checked, contents are not.
const SKIP_CONTENT = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|Gemfile\.lock|poetry\.lock|Cargo\.lock)$|\.(min\.js|min\.css|map|svg)$/

export function isContentSkipped(path: string): boolean {
  return SKIP_CONTENT.test(path)
}

export function configFinding(path: string): Finding | undefined {
  const rule = CONFIG_FILES.find(one => one.pattern.test(path) && !(one.unless?.test(path) ?? false))
  return rule === undefined ? undefined : { path, kind: 'config', label: rule.label }
}

const PLACEHOLDER = /example|changeme|change_me|your[_-]|xxx|dummy|placeholder|redacted|\*\*\*|<|\$\{|\{\{|process\.env|getenv|env\(|^test$|^password$|^secret$/i

type ContentRule = {
  pattern: RegExp
  kind: FindingKind
  label: string
  // The part of the match to show; the whole match by default.
  group?: number
  accept?: (match: RegExpExecArray) => boolean
}

function luhn(digits: string): boolean {
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let digit = Number(digits[digits.length - 1 - i])
    if (i % 2 === 1) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
  }
  return sum % 10 === 0
}

// Published test numbers from the card networks' sandboxes.
const TEST_CARDS = new Set([
  '4111111111111111', '4242424242424242', '4000056655665556', '5555555555554444', '2223003122003222',
  '5105105105105100', '378282246310005', '371449635398431', '6011111111111117', '3530111333300000',
])

const ALWAYS_ALLOWED_DOMAINS = ['example.com', 'example.org', 'example.net', 'test.com', 'localhost', 'users.noreply.github.com']

function isAllowedEmail(email: string, allowedDomains: readonly string[]): boolean {
  const [local = '', domain = ''] = email.toLowerCase().split('@')
  if (/^(no-?reply|donotreply|do-not-reply|git)$/.test(local)) return true
  if (/\.(test|example|invalid|local|localhost)$/.test(domain)) return true
  return [...ALWAYS_ALLOWED_DOMAINS, ...allowedDomains.map(d => d.toLowerCase().replace(/^@/, ''))].some(
    allowed => domain === allowed || domain.endsWith(`.${allowed}`),
  )
}

function contentRules(allowedDomains: readonly string[]): ContentRule[] {
  return [
    { pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, kind: 'secret', label: 'Private key' },
    { pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, kind: 'secret', label: 'AWS access key' },
    { pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/, kind: 'secret', label: 'GitHub token' },
    { pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/, kind: 'secret', label: 'Slack token' },
    { pattern: /\b[sr]k_live_[A-Za-z0-9]{16,}/, kind: 'secret', label: 'Stripe live key' },
    { pattern: /\bAIza[0-9A-Za-z_-]{35}\b/, kind: 'secret', label: 'Google API key' },
    { pattern: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}/, kind: 'secret', label: 'AI provider API key' },
    {
      pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
      kind: 'secret',
      label: 'JSON web token',
    },
    {
      pattern: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@'"]+:([^\s@/'"]+)@[^\s'"]+/i,
      kind: 'secret',
      label: 'Password in a connection URL',
      group: 1,
      accept: match => !PLACEHOLDER.test(match[1] ?? ''),
    },
    {
      pattern:
        /\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key|secret[_-]?key)\b["']?\s*(?:=>|[:=])\s*["']([^"'\s]{8,})["']/i,
      kind: 'secret',
      label: 'Hard-coded password or key',
      group: 1,
      accept: match => !PLACEHOLDER.test(match[1] ?? ''),
    },
    {
      // Not straight after ':' or '/' (credentials in a URL) or mid-word.
      pattern: /(?<![\w.%+:/-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
      kind: 'personal',
      label: 'Email address',
      accept: match => !isAllowedEmail(match[0], allowedDomains),
    },
    {
      // Any country: +<code> then 7-14 digits in groups, or a national number written in groups
      // ((0N) NNNN NNNN, 04NN NNN NNN, NNN-NNN-NNNN, 0NN NNNN NNNN), or an Australian mobile run
      // together. Never part of a longer run of digits, so card numbers, IPs and dates are left out.
      pattern:
        /(?<![\w+.]|\d[\s.-])(?:\+\d{1,3}[\s.-]?(?:\(\d{1,4}\)[\s.-]?)?\d{1,4}(?:[\s.-]?\d{2,4}){1,4}|(?:\(\d{2,4}\)|\d{2,4})[\s.-]?\d{3,4}[\s.-]\d{3,4}|04\d{8})(?![\s.-]?\d)(?!\w)/,
      kind: 'personal',
      label: 'Phone number',
      accept: match => {
        const digits = match[0].replace(/\D/g, '')
        return digits.length >= 8 && digits.length <= 15 && !/^(\d)\1+$/.test(digits)
      },
    },
    {
      pattern: /(?<![\d-])[3456]\d{3}(?:[ -]?\d{2,4}){2,4}(?![\d-])/,
      kind: 'personal',
      label: 'Payment card number',
      accept: match => {
        const digits = match[0].replace(/\D/g, '')
        return digits.length >= 13 && digits.length <= 19 && !TEST_CARDS.has(digits) && !/^(\d)\1+$/.test(digits) && luhn(digits)
      },
    },
  ]
}

const ALLOW_MARKER = /commit-guard:\s*allow/

// Findings in the given lines of one file. `lines` holds the whole file; `only` the 1-based numbers
// of the lines being committed (the rest are already in the repository).
export function scanLines(
  path: string,
  lines: readonly string[],
  only: readonly number[],
  allowedDomains: readonly string[] = [],
): Finding[] {
  const rules = contentRules(allowedDomains)
  const findings: Finding[] = []
  for (const number of only) {
    const text = lines[number - 1]
    if (text === undefined || ALLOW_MARKER.test(text)) continue
    for (const rule of rules) {
      const flags = rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`
      const pattern = new RegExp(rule.pattern.source, flags)
      for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
        if (rule.accept === undefined || rule.accept(match)) {
          findings.push({ path, line: number, kind: rule.kind, label: rule.label, value: match[rule.group ?? 0] ?? match[0] })
          break
        }
      }
    }
  }
  return findings
}

const MAX_LINE = 160

// The lines around `line`, numbered, the flagged one marked.
export function snippet(lines: readonly string[], line: number, context = 2): string[] {
  const first = Math.max(1, line - context)
  const last = Math.min(lines.length, line + context)
  const width = String(last).length
  const rows: string[] = []
  for (let n = first; n <= last; n++) {
    const raw = (lines[n - 1] ?? '').replace(/\t/g, '  ')
    const text = raw.length > MAX_LINE ? `${raw.slice(0, MAX_LINE - 1)}…` : raw
    rows.push(`${n === line ? '>' : ' '} ${String(n).padStart(width)} │ ${text}`)
  }
  return rows
}

// A message card's lines as the pane shows them: numbered, the flagged ones marked, and whether
// anything follows the subject (or PR title) at all.
export type MessageRow = { gutter: string; text: string; isFlagged: boolean; isLead: boolean }

export function messageRows(file: ReviewFile): { rows: MessageRow[]; hasBody: boolean } {
  const text = file.text ?? []
  const flagged = new Set(file.findings.flatMap(finding => (finding.line !== undefined ? [finding.line] : [])))
  const width = String(text.length).length
  const rows = text.map((line, index) => {
    const isFlagged = flagged.has(index + 1)
    return { gutter: `${isFlagged ? '›' : ' '} ${String(index + 1).padStart(width)} │ `, text: line.replace(/\t/g, '  '), isFlagged, isLead: index === 0 }
  })
  return { rows, hasBody: text.slice(1).some(line => line.trim() !== '') }
}

// `gh repo view --json visibility` output, or a failed run, as the pane's visibility.
export function parseVisibility(ok: boolean, output: string): Visibility {
  const value = output.trim().toLowerCase()
  return ok && (value === 'public' || value === 'private' || value === 'internal') ? value : 'unknown'
}

// A flagged file's findings and its lines; with isMessage, the commit message or PR description instead.
export type FileReport = { path: string; findings: Finding[]; lines: readonly string[]; isMessage?: boolean }

const NOUN: Record<ReviewAction, string> = { commit: 'commit', pr: 'PR' }
const VERB: Record<ReviewAction, string> = { commit: 'commit', pr: 'go ahead with the PR' }
const GOING_AHEAD: Record<ReviewAction, string> = { commit: 'committing', pr: 'going ahead with the PR' }

const KIND_ORDER: Record<FindingKind, number> = { secret: 0, config: 1, personal: 2, ai: 3, style: 4, length: 5 }

// The dialog's preview: per file, what was flagged and the snippet around each flagged line.
export function previewText(reports: readonly FileReport[], maxRows = 80): string {
  const rows: string[] = []
  let shown = 0
  const total = reports.reduce((sum, report) => sum + report.findings.length, 0)
  for (const report of reports) {
    if (rows.length >= maxRows) break
    rows.push(report.path)
    for (const finding of [...report.findings].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.line ?? 0) - (b.line ?? 0))) {
      if (rows.length >= maxRows) break
      shown++
      if (finding.line === undefined) {
        rows.push(`  ⚠ ${finding.label}`)
        continue
      }
      rows.push(`  ⚠ ${finding.label}, line ${finding.line}${finding.value !== undefined ? `: ${finding.value}` : ''}`)
      rows.push(...snippet(report.lines, finding.line).map(row => `    ${row}`))
    }
    rows.push('')
  }
  if (shown < total) rows.push(`… and ${total - shown} more not shown`)
  return rows.join('\n').trimEnd()
}

// What the model reads when the person cancels: where and what, never the values.
export function denyReason(reports: readonly FileReport[], action = 'cancelled', what: ReviewAction = 'commit'): string {
  const items = reports.flatMap(report =>
    report.findings.map(f => `${f.path}${f.line !== undefined ? `:${f.line}` : ''} (${f.label})`),
  )
  const listed = items.slice(0, 20).join('; ')
  return (
    `The person ${action} this ${NOUN[what]} after commit-guard flagged ${items.length} item${items.length === 1 ? '' : 's'}: ${listed}` +
    `${items.length > 20 ? `; and ${items.length - 20} more` : ''}. ` +
    `Do not retry the ${NOUN[what]} unchanged: ask the person how they want to handle the flagged content.`
  )
}

// What the model reads when no one could be asked: the findings, and that nothing was decided.
export function unaskedReason(reports: readonly FileReport[], why: string, what: ReviewAction = 'commit'): string {
  const items = reports.flatMap(report => report.findings.map(f => `${f.path}${f.line !== undefined ? `:${f.line}` : ''} (${f.label})`))
  return (
    `commit-guard flagged ${items.length} item${items.length === 1 ? '' : 's'} (${items.slice(0, 20).join('; ')}) ` +
    `but could not ask the person whether to ${VERB[what]} (${why}), so the ${NOUN[what]} was not made. ` +
    `Tell the person what was flagged and that the confirmation dialog failed; do not retry the ${NOUN[what]} unchanged.`
  )
}

export function summary(reports: readonly FileReport[]): string {
  const count = reports.reduce((sum, report) => sum + report.findings.length, 0)
  const files = reports.filter(report => report.isMessage !== true).length
  const message = reports.find(report => report.isMessage === true)
  const where = [
    ...(files > 0 ? [`${files} file${files === 1 ? '' : 's'}`] : []),
    ...(message !== undefined ? [`the ${message.path.replace(/^[A-Z](?=[a-z])/, first => first.toLowerCase())}`] : []),
  ]
  return `${count} item${count === 1 ? '' : 's'} in ${where.join(' and ')}`
}

// The pane's cards: each flagged file with its findings in order and the code around each line. A
// message card carries the whole message instead of snippets, since the pane shows it in full.
export function reviewFiles(reports: readonly FileReport[]): ReviewFile[] {
  return reports.map(report => ({
    path: report.path,
    ...(report.isMessage === true ? { isMessage: true, text: [...report.lines] } : {}),
    findings: [...report.findings]
      .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.line ?? 0) - (b.line ?? 0))
      .map(f => ({
        kind: f.kind,
        label: f.label,
        ...(f.line !== undefined ? { line: f.line } : {}),
        ...(f.value !== undefined ? { value: f.value } : {}),
        snippet: f.line === undefined || report.isMessage === true ? [] : snippet(report.lines, f.line),
      })),
  }))
}

export function isAllIncluded(files: readonly ReviewFile[], decisions: Readonly<Record<string, FileDecision>>): boolean {
  return files.length > 0 && files.every(file => decisions[file.path] === 'include')
}

export function isAllDecided(files: readonly ReviewFile[], decisions: Readonly<Record<string, FileDecision>>): boolean {
  return files.every(file => decisions[file.path] !== undefined)
}

const DECISION_TEXT: Record<FileDecision, string> = {
  include: 'keep it in the commit as it is',
  exclude: 'leave it out of the commit (do not stage it)',
  fix: 'fix the flagged content before committing it',
}

const MESSAGE_DECISION_TEXT: Record<FileDecision, string> = {
  include: 'keep it as written',
  exclude: 'keep it as written',
  fix: 'rewrite it without the flagged items: no AI mentions or attribution, plain ASCII punctuation (no em or en dashes, curly quotes or emoji), plain wording, short but complete for the change',
}

// What Claude reads when the person sends their review or cancels from the pane: per file what to
// do and their notes, never the flagged values.
export function reviewReason(
  review: Review,
  outcome: Exclude<Outcome, 'commit'>,
  decisions: Readonly<Record<string, FileDecision>>,
  notes: Readonly<Record<string, string>>,
  generalNote: string,
): string {
  const rows = review.files.map(file => {
    const where = file.findings.map(f => `${f.line !== undefined ? `line ${f.line} ` : ''}${f.label}`).join(', ')
    const decision = decisions[file.path]
    const note = (notes[file.path] ?? '').trim()
    const text = file.isMessage === true ? MESSAGE_DECISION_TEXT : DECISION_TEXT
    return `- ${file.path} (${where}): ${decision === undefined ? 'no decision' : text[decision]}${note === '' ? '' : `. Note: "${note}"`}`
  })
  const general = generalNote.trim()
  const noun = NOUN[review.action]
  const head =
    outcome === 'send'
      ? `The person reviewed this ${noun} in commit-guard and sent these instructions instead of ${GOING_AHEAD[review.action]}:`
      : `The person cancelled this ${noun} in commit-guard. Their review so far:`
  const tail =
    outcome === 'send'
      ? review.action === 'pr'
        ? 'Apply them, then run the gh command again with the rewritten title and description (commit-guard checks it again).'
        : 'Apply them, then make the commit again with only the files to keep (commit-guard checks it again).'
      : `Do not retry the ${noun} unchanged: ask the person how they want to proceed.`
  return [head, ...rows, ...(general === '' ? [] : [`General note: "${general}"`]), tail].join('\n')
}
