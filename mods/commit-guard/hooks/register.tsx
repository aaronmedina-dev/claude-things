import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { FileDecision, Outcome, Review, ReviewAction, Visibility } from '../types'

import {
  addedLines,
  configFinding,
  denyReason,
  globToRegExp,
  isAllDecided,
  isAllIncluded,
  isContentSkipped,
  listOption,
  messageRows,
  parseVisibility,
  planCommit,
  previewText,
  reviewFiles,
  reviewReason,
  scanLines,
  summary,
  unaskedReason,
} from './lib'
import type { CommitPlan, FileReport, Finding } from './lib'
import { checkMessage, commitMessage, draftPr, numstatSize, planPr, prText } from './message'
import type { ChangeSize, MessagePart, PrPlan } from './message'

const MAX_FILES = 400
const CANCEL = 'Cancel commit'
const PROCEED = 'Commit anyway'
const CANCEL_PR = 'Cancel PR'
const PROCEED_PR = 'Go ahead with the PR'
const RETRY = 'Retry the scan'
const UNCHECKED = 'Commit unchecked'
const PANE = 'commit-guard'
const TITLE = 'Commit check'
// A card waiting for a decision: the yellow of a pending mark in the other panes.
const PENDING = '#D9A520'
const ACCENT = '#14B8A6'
const BADGE_TEXT = '#1E1E1E'
const KIND_COLOR = { secret: '#E06C75', config: '#E5C07B', personal: '#C678DD', ai: '#61AFEF', style: '#56B6C2', length: '#ABB2BF' } as const
const KIND_NAME = { secret: 'secret', config: 'config file', personal: 'personal info', ai: 'AI trace', style: 'style', length: 'length' } as const
const DECISIONS: { value: FileDecision; label: string; color: string }[] = [
  { value: 'include', label: '✓ Include', color: 'green' },
  { value: 'exclude', label: '✗ Leave out', color: '#E06C75' },
  { value: 'fix', label: '✎ Fix first', color: '#E5C07B' },
]

const review = atom({ plugin: 'commit-guard', key: 'review' } as const, null)
const decisions = atom({ plugin: 'commit-guard', key: 'decisions' } as const, {})
const notes = atom({ plugin: 'commit-guard', key: 'notes' } as const, {})
const generalNote = atom({ plugin: 'commit-guard', key: 'generalNote' } as const, '')
const collapsed = atom({ plugin: 'commit-guard', key: 'collapsed' } as const, {})
const outcome = atom({ plugin: 'commit-guard', key: 'outcome' } as const, null)
const editing = atom({ plugin: 'commit-guard', key: 'editing' } as const, {})

// The commit message or PR description is kept or rewritten, never left out.
const MESSAGE_DECISIONS: { value: FileDecision; label: string; color: string }[] = [
  { value: 'include', label: '✓ Keep as is', color: 'green' },
  { value: 'fix', label: '✎ Rewrite', color: '#E5C07B' },
]
const MESSAGE_HELP: Partial<Record<FileDecision, string>> = {
  include: 'Used as written, flagged items included.',
  fix: 'Claude rewrites it without the flagged items (and as your note says), then tries again (checked again).',
}

const DECISION_HELP: Record<FileDecision, string> = {
  include: 'Committed as it is, flagged content included.',
  exclude: 'Not committed: Claude commits the other files without it.',
  fix: 'Claude changes the flagged lines as your note says, then commits again (checked again).',
}
const GENERAL = ''

// The review as the person changes it, read by the hook holding the commit. $.state reads within
// one hook run all see the moment it started, so the waiting loop could never see a press; the
// pane's handlers write here as well as to state (which draws the pane).
const live: {
  decisions: Record<string, FileDecision>
  notes: Record<string, string>
  generalNote: string
  outcome: Outcome | null
} = { decisions: {}, notes: {}, generalNote: '', outcome: null }

async function decide($: EngineInterface, chosen: Record<string, FileDecision>): Promise<void> {
  live.decisions = { ...live.decisions, ...chosen }
  await update($, decisions, () => live.decisions)
}

async function saveNote($: EngineInterface, path: string, text: string): Promise<void> {
  if (path === GENERAL) {
    live.generalNote = text
    await update($, generalNote, () => text)
  } else {
    live.notes = { ...live.notes, [path]: text }
    await update($, notes, () => live.notes)
  }
}

async function finishReview($: EngineInterface, value: Outcome): Promise<void> {
  live.outcome = value
  await update($, outcome, () => value)
}

type Options = {
  allowedDomains: string[]
  ignore: RegExp[]
  checkMessages: boolean
  // Repositories (absolute, ~ allowed) where AI is the subject, so bare mentions of it are not flagged.
  aiTopicRepos: string[]
}
// How the file reaches the commit: as staged now, or as it is in the working tree (added or -a).
type Source = 'index' | 'worktree'

// Raised when the folder a command commits from does not exist yet as the check runs: the command
// makes it (a worktree added in the same command), or a relative cd that resolves elsewhere.
class MissingDir extends Error {
  constructor(readonly dir: string) {
    super(`${dir} does not exist`)
  }
}

function missingDirReason(dir: string, noun: string): string {
  return (
    `commit-guard checks a ${noun} before the command runs, and the folder it would run in (${dir}) does not exist yet, ` +
    `so the ${noun} was not made. If this command creates that folder, run that part first as its own command. ` +
    `Then run the ${noun} on its own with an absolute path (cd /absolute/path && ...), so commit-guard can check it.`
  )
}

async function git($: EngineInterface, cwd: string, args: string[]): Promise<{ ok: boolean; out: string }> {
  const run = await $.process.run(['git', '--no-pager', ...args], { cwd, timeoutMs: 20000 })
  return { ok: run.exitCode === 0, out: run.stdout }
}

function names(output: string): string[] {
  return output.split('\0').filter(Boolean)
}

function resolveDir(dir: string | undefined, cwd: string, home: string | undefined): string {
  if (dir === undefined) return cwd
  if (dir === '~' || dir.startsWith('~/')) return home === undefined ? cwd : `${home}${dir.slice(1)}`
  return dir.startsWith('/') ? dir : `${cwd}/${dir}`
}

// Every file the commit would include, relative to the repository root, with where its content comes from.
async function filesToCommit($: EngineInterface, top: string, dir: string, plan: CommitPlan): Promise<Map<string, Source>> {
  const files = new Map<string, Source>()
  for (const path of names((await git($, top, ['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR'])).out)) {
    files.set(path, 'index')
  }
  const worktree = (paths: string[]) => paths.forEach(path => files.set(path, 'worktree'))
  if (plan.commitAll) worktree(names((await git($, top, ['diff', '--name-only', '-z', '--diff-filter=ACMR'])).out))
  if (plan.addAll) worktree(names((await git($, top, ['ls-files', '-m', '-o', '--exclude-standard', '-z'])).out))
  if (plan.addPaths.length > 0) {
    worktree(names((await git($, dir, ['ls-files', '-m', '-o', '--exclude-standard', '--full-name', '-z', '--', ...plan.addPaths])).out))
  }
  if (plan.commitPaths.length > 0) {
    worktree(names((await git($, dir, ['ls-files', '-m', '--full-name', '-z', '--', ...plan.commitPaths])).out))
  }
  return files
}

async function scanFile(
  $: EngineInterface,
  top: string,
  path: string,
  source: Source,
  hasHead: boolean,
  untracked: Set<string>,
  options: Options,
): Promise<FileReport | undefined> {
  const findings: Finding[] = []
  const named = configFinding(path)
  if (named !== undefined) findings.push(named)
  let lines: string[] = []

  if (!isContentSkipped(path)) {
    const content =
      source === 'index'
        ? (await git($, top, ['show', `:${path}`])).out
        : await $.fs.read(`${top}/${path}`).catch(() => '')
    if (!content.includes('\0')) {
      lines = content.split('\n')
      let numbers: number[]
      if (!hasHead || untracked.has(path)) {
        numbers = lines.map((_, index) => index + 1)
      } else {
        const diffArgs = source === 'index' ? ['diff', '--cached'] : ['diff', 'HEAD']
        const diff = await git($, top, [...diffArgs, '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--', path])
        const added = addedLines(diff.out)
        numbers = added.isBinary ? [] : added.lines
      }
      findings.push(...scanLines(path, lines, numbers, options.allowedDomains))
    }
  }
  return findings.length === 0 ? undefined : { path, findings, lines }
}

async function scan(
  $: EngineInterface,
  plan: CommitPlan,
  options: Options,
): Promise<{ reports: FileReport[]; checked: number; top: string; size: ChangeSize } | undefined> {
  const cwd = await $.session.cwd()
  const dir = resolveDir(plan.dir, cwd, await $.env.get('HOME').catch(() => undefined))
  if (!(await $.fs.exists(dir))) throw new MissingDir(dir)
  const root = await git($, dir, ['rev-parse', '--show-toplevel'])
  // Not a repository: git itself will say so when the command runs.
  if (!root.ok) return undefined
  const top = root.out.trim()
  const hasHead = (await git($, top, ['rev-parse', '--verify', '-q', 'HEAD'])).ok
  const untracked = new Set(names((await git($, top, ['ls-files', '-o', '--exclude-standard', '-z'])).out))

  const files = [...(await filesToCommit($, top, dir, plan)).entries()]
    .filter(([path]) => !options.ignore.some(glob => glob.test(path)))
    .slice(0, MAX_FILES)
  const reports: FileReport[] = []
  for (const [path, source] of files) {
    const report = await scanFile($, top, path, source, hasHead, untracked, options)
    if (report !== undefined) reports.push(report)
  }
  return { reports, checked: files.length, top, size: await commitSize($, top, files, hasHead, untracked) }
}

// How big the commit is: its files, and the lines they add and remove (a new file's lines all count).
async function commitSize(
  $: EngineInterface,
  top: string,
  files: [string, Source][],
  hasHead: boolean,
  untracked: Set<string>,
): Promise<ChangeSize> {
  const staged = files.filter(([path, source]) => source === 'index' && !untracked.has(path)).map(([path]) => path)
  const worktree = files.filter(([path, source]) => source === 'worktree' && !untracked.has(path)).map(([path]) => path)
  let lines = 0
  if (staged.length > 0) lines += numstatSize((await git($, top, ['diff', '--cached', '--numstat', '--', ...staged])).out).lines
  if (worktree.length > 0 && hasHead) lines += numstatSize((await git($, top, ['diff', 'HEAD', '--numstat', '--', ...worktree])).out).lines
  for (const [path] of files.filter(([path]) => untracked.has(path))) {
    lines += (await $.fs.read(`${top}/${path}`).catch(() => '')).split('\n').length
  }
  return { files: files.length, lines }
}

// The message the parts make, as git joins several -m: blank-line separated. Undefined when a file
// cannot be read (stdin, a missing path), so nothing is checked rather than half of it.
async function readParts($: EngineInterface, dir: string, parts: MessagePart[]): Promise<string | undefined> {
  const texts: string[] = []
  for (const part of parts) {
    if ('text' in part) {
      texts.push(part.text)
      continue
    }
    if (part.file === '-' || part.file === '') return undefined
    const path = part.file.startsWith('/') ? part.file : `${dir}/${part.file}`
    const text = await $.fs.read(path).catch(() => undefined)
    if (text === undefined) return undefined
    texts.push(text.replace(/\n+$/, ''))
  }
  return texts.join('\n\n')
}

function isAiTopicRepo(top: string, repos: string[], home: string | undefined): boolean {
  return repos.some(repo => resolveDir(repo, '/', home).replace(/\/+$/, '') === top)
}

// The commit message or PR description as a card of its own, or undefined when nothing in it is flagged.
function messageReport(path: string, text: string, flagMentions: boolean, action: ReviewAction, size?: ChangeSize): FileReport | undefined {
  const findings = checkMessage(path, text, { action, flagMentions, ...(size !== undefined ? { size } : {}) })
  return findings.length === 0 ? undefined : { path, findings, lines: text.split('\n'), isMessage: true }
}

// The change a PR carries: this branch against its base (named, or the remote's default branch).
async function prSize($: EngineInterface, top: string, base: string | undefined): Promise<ChangeSize | undefined> {
  const candidates = base !== undefined ? [`origin/${base}`, base] : []
  if (base === undefined) {
    const head = await git($, top, ['rev-parse', '--abbrev-ref', 'origin/HEAD'])
    candidates.push(...(head.ok ? [head.out.trim()] : []), 'origin/main', 'origin/master', 'main', 'master')
  }
  for (const ref of candidates) {
    const diff = await git($, top, ['diff', '--numstat', `${ref}...HEAD`])
    if (diff.ok) return numstatSize(diff.out)
  }
  return undefined
}

// The PR's title and description, checked as one card, or undefined when there is nothing to check
// (no title or body given, as with --fill) or nothing flagged.
async function checkPr($: EngineInterface, pr: PrPlan, options: Options): Promise<{ report?: FileReport; top: string } | undefined> {
  const home = await $.env.get('HOME').catch(() => undefined)
  const dir = resolveDir(pr.dir, await $.session.cwd(), home)
  if (!(await $.fs.exists(dir))) throw new MissingDir(dir)
  const root = await git($, dir, ['rev-parse', '--show-toplevel'])
  if (!root.ok) return undefined
  const top = root.out.trim()
  const body = pr.body === undefined ? '' : await readParts($, dir, [pr.body])
  if (body === undefined || (pr.title === undefined && body === '')) return { top }
  const size = pr.sub === 'create' ? await prSize($, top, pr.base) : undefined
  const report = messageReport('PR title and description', prText(pr.title, body), !isAiTopicRepo(top, options.aiTopicRepos, home), 'pr', size)
  return { ...(report !== undefined ? { report } : {}), top }
}

type Decision = { kind: 'proceed' } | { kind: 'cancel' } | { kind: 'dismissed' } | { kind: 'unasked'; reason: string }

// $.ui.ask rejects both when the person dismisses the dialog (Esc) and when no one can be asked;
// the engine words a dismissal as a rejected tool use.
function isDismissal(message: string): boolean {
  return /doesn't want to proceed|was rejected|dismiss/i.test(message)
}

// Asks in Claude Code's question dialog, the findings (each file, the flagged lines and the code
// around them) in the question itself: a mod's dialog has no preview box. Only an explicit "Commit
// anyway" lets the commit run.
async function confirm($: EngineInterface, reports: FileReport[], top: string, action: ReviewAction): Promise<Decision> {
  const [cancel, proceed] = action === 'pr' ? [CANCEL_PR, PROCEED_PR] : [CANCEL, PROCEED]
  const question = `Commit check flagged ${summary(reports)} (${VISIBILITY[await repoVisibility($, top)].label}):\n\n${previewText(reports, 40)}\n\n${proceed}?`
  try {
    const answer = await $.ui.ask(question, { header: 'Commit check', options: [cancel, proceed] })
    return answer === proceed ? { kind: 'proceed' } : { kind: 'cancel' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (isDismissal(message)) return { kind: 'dismissed' }
    $.ui.log(`commit-guard: could not ask about this commit (${message}); it was not made`)
    return { kind: 'unasked', reason: message }
  }
}

// After a scan fails: retry it, commit without a check, or cancel. Dismissing the dialog, or a run
// with no one to ask, cancels; a failed scan never lets the commit through on its own.
async function afterFailure($: EngineInterface, reason: string): Promise<'retry' | 'proceed' | 'cancel'> {
  const answer = await $.ui
    .ask(`Commit check could not scan this commit (${reason}). What should happen?`, {
      header: 'Commit check',
      options: [RETRY, UNCHECKED, CANCEL],
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      if (!isDismissal(message)) $.ui.log(`commit-guard: could not ask after the failed scan (${message}); the commit was not made`)
      return CANCEL
    })
  return answer === RETRY ? 'retry' : answer === UNCHECKED ? 'proceed' : 'cancel'
}

type ReviewResult = {
  outcome: Outcome
  decisions: Record<string, FileDecision>
  notes: Record<string, string>
  generalNote: string
  review: Review
}

const VISIBILITY: Record<Visibility, { label: string; color: string; hint: string }> = {
  public: { label: '▲ PUBLIC REPO', color: '#E06C75', hint: 'Anyone can read what lands here once it is pushed. Check secrets and personal info twice.' },
  private: { label: '■ PRIVATE REPO', color: '#98C379', hint: 'Only people with access to the repository can read it.' },
  internal: { label: '◆ INTERNAL REPO', color: '#E5C07B', hint: 'Everyone in the organisation can read it.' },
  local: { label: '○ NO REMOTE', color: '#ABB2BF', hint: 'Not pushed anywhere yet.' },
  unknown: { label: '? VISIBILITY UNKNOWN', color: '#ABB2BF', hint: 'gh could not say who can see this repository.' },
}

const GH_PATHS = ['gh', '/opt/homebrew/bin/gh', '/usr/local/bin/gh'] as const

// Known per repository for the session: asking GitHub takes a moment and the answer rarely changes.
const visibilities = new Map<string, Visibility>()

async function repoVisibility($: EngineInterface, top: string): Promise<Visibility> {
  const known = visibilities.get(top)
  if (known !== undefined) return known
  if (!(await git($, top, ['remote'])).out.trim()) return 'local'
  // The mod's PATH may lack Homebrew's bin, so gh is also tried where it is usually installed.
  let visibility: Visibility = 'unknown'
  for (const gh of GH_PATHS) {
    const run = await $.process
      .run([gh, 'repo', 'view', '--json', 'visibility', '--jq', '.visibility'], { cwd: top, timeoutMs: 8000 })
      .catch(() => undefined)
    // Not installed at this path: a failed spawn, or the shell's 127.
    if (run === undefined || run.exitCode === 127) continue
    visibility = parseVisibility(run.exitCode === 0, run.stdout)
    break
  }
  if (visibility !== 'unknown') visibilities.set(top, visibility)
  return visibility
}

async function isPaneOpen($: EngineInterface): Promise<boolean> {
  return (await $.ui.panes()).some(pane => pane.id === PANE)
}

// Holds the commit while the person reviews it in the pane. The wait sleeps in a child process,
// which (unlike $.clock.sleep) does not count against the hook's time budget. Closing the pane, or
// interrupting the turn, cancels. Undefined when the pane could not be placed or another review is
// open, so the caller asks in the dialog instead.
async function reviewInPane(
  $: EngineInterface,
  reports: FileReport[],
  repo: string,
  command: string,
  signal: AbortSignal,
  action: ReviewAction,
): Promise<ReviewResult | undefined> {
  if ((await read($, review)) !== null) return undefined
  const visibility = await repoVisibility($, repo)
  const current: Review = { id: `${Date.now().toString(36)}`, action, repo, command, files: reviewFiles(reports), visibility }
  live.decisions = {}
  live.notes = {}
  live.generalNote = ''
  live.outcome = null
  await update($, decisions, () => ({}))
  await update($, notes, () => ({}))
  await update($, generalNote, () => '')
  await update($, collapsed, () => ({}))
  await update($, editing, () => ({}))
  await update($, outcome, () => null)
  await update($, review, () => current)
  const opened = await $.ui.open({ id: PANE, title: TITLE, focus: true })
  if (!opened.isPlaced) {
    await $.ui.close({ id: PANE })
    await update($, review, () => null)
    return undefined
  }

  let chosen: Outcome | null = null
  try {
    while (chosen === null && !signal.aborted) {
      chosen = live.outcome
      if (chosen !== null) break
      if (!(await isPaneOpen($))) {
        chosen = 'cancel'
        break
      }
      await $.process.run(['sleep', '0.25'], { timeoutMs: 5000 })
    }
    return {
      outcome: chosen ?? 'cancel',
      decisions: live.decisions,
      notes: live.notes,
      generalNote: live.generalNote,
      review: current,
    }
  } finally {
    await update($, review, () => null)
    if (await isPaneOpen($)) await $.ui.close({ id: PANE })
  }
}

// Asks about flagged content in the pane (the dialog when the pane cannot open). Undefined is the
// person's go-ahead to run the command; otherwise the deny that tells Claude what they decided.
async function hold(
  $: EngineInterface,
  command: string,
  signal: AbortSignal,
  reports: FileReport[],
  top: string,
  action: ReviewAction,
): Promise<{ deny: string } | undefined> {
  const reviewed = await reviewInPane($, reports, top, command, signal, action)
  if (reviewed !== undefined) {
    if (reviewed.outcome === 'commit') {
      const kept = reviewed.review.files.reduce((sum, file) => sum + file.findings.length, 0)
      $.ui.toast(action === 'pr' ? 'Going ahead with the PR as you chose' : `Committing: you kept all ${kept} flagged item${kept === 1 ? '' : 's'}`)
      return undefined
    }
    return { deny: reviewReason(reviewed.review, reviewed.outcome, reviewed.decisions, reviewed.notes, reviewed.generalNote) }
  }
  const decision = await confirm($, reports, top, action)
  if (decision.kind === 'proceed') {
    $.ui.toast(`Going ahead with ${summary(reports)} flagged, as you chose`)
    return undefined
  }
  if (decision.kind === 'unasked') return { deny: unaskedReason(reports, decision.reason, action) }
  return { deny: denyReason(reports, decision.kind === 'dismissed' ? 'dismissed the confirmation for' : 'cancelled', action) }
}

export const register: Register = (on, config) => {
  const isEnabled = config.enabled !== false
  const isDraftOnly = config.draftPrs !== false
  const options: Options = {
    allowedDomains: listOption(config.allowedEmailDomains),
    ignore: listOption(config.ignorePaths).map(globToRegExp),
    checkMessages: config.checkMessages !== false,
    aiTopicRepos: listOption(config.aiTopicRepos),
  }

  on('tool.call', { tool: 'Bash' }, async ($, original, next) => {
    // Every PR Claude opens starts as a draft: the flag goes in before the PR check, so what is held
    // and what runs are the same command.
    const draft = isDraftOnly ? draftPr(original.command) : { kind: 'ok' as const }
    if (draft.kind === 'refuse') {
      return { deny: `commit-guard opens every PR as a draft, and ${draft.reason}. Run gh pr create with --draft.` }
    }
    const e = draft.kind === 'rewrite' ? { ...original, command: draft.command } : original
    if (draft.kind === 'rewrite') $.ui.toast('Opening the PR as a draft (--draft added)')

    const plan = isEnabled ? planCommit(e.command) : undefined
    const pr = isEnabled && plan === undefined && options.checkMessages ? planPr(e.command) : undefined

    if (pr !== undefined) {
      let checked: Awaited<ReturnType<typeof checkPr>>
      try {
        checked = await checkPr($, pr, options)
      } catch (error) {
        if (error instanceof MissingDir) return { deny: missingDirReason(error.dir, 'PR') }
        throw error
      }
      if (checked?.report === undefined) return next(e)
      const held = await hold($, e.command, next.signal, [checked.report], checked.top, 'pr')
      return held ?? next(e)
    }
    if (plan === undefined) return next(e)

    let result: Awaited<ReturnType<typeof scan>>
    for (;;) {
      try {
        result = await scan($, plan, options)
        break
      } catch (error) {
        if (error instanceof MissingDir) return { deny: missingDirReason(error.dir, 'commit') }
        const reason = error instanceof Error ? error.message : String(error)
        const choice = await afterFailure($, reason)
        if (choice === 'retry') continue
        if (choice === 'proceed') {
          $.ui.toast('Committing without a check, as you chose')
          return next(e)
        }
        return {
          deny:
            `commit-guard could not scan this commit (${reason}) and the person chose not to commit it unchecked. ` +
            'Do not retry the commit unchanged: tell the person and ask how to proceed.',
        }
      }
    }
    if (result === undefined) return next(e)

    const reports = [...result.reports]
    const parts = options.checkMessages ? commitMessage(e.command) : undefined
    if (parts !== undefined && parts.length > 0) {
      const home = await $.env.get('HOME').catch(() => undefined)
      const text = await readParts($, resolveDir(plan.dir, await $.session.cwd(), home), parts)
      const flagMentions = !isAiTopicRepo(result.top, options.aiTopicRepos, home)
      const report = text === undefined ? undefined : messageReport('Commit message', text, flagMentions, 'commit', result.size)
      if (report !== undefined) reports.unshift(report)
    }
    if (reports.length === 0) {
      $.ui.toast(`Commit check: ${result.checked} file${result.checked === 1 ? '' : 's'}${parts !== undefined && parts.length > 0 ? ' and the message' : ''}, nothing flagged`)
      return next(e)
    }
    const held = await hold($, e.command, next.signal, reports, result.top, 'commit')
    return held ?? next(e)
  }).catch(async ($, e, next) => {
    // A hook that throws or overruns is skipped and the command runs as if unchecked; for a commit
    // this hook had not yet let through, that would be a commit nobody approved, so it is refused.
    const isHeld = isEnabled && (planCommit(e.command) !== undefined || (options.checkMessages && planPr(e.command) !== undefined))
    if (next.called) return next(e)
    if (!isHeld) {
      const draft = isDraftOnly ? draftPr(e.command) : { kind: 'ok' as const }
      if (draft.kind === 'refuse') return { deny: `commit-guard opens every PR as a draft, and ${draft.reason}.` }
      return next(draft.kind === 'rewrite' ? { ...e, command: draft.command } : e)
    }
    live.outcome = 'cancel'
    await update($, review, () => null).catch(() => undefined)
    if (await isPaneOpen($).catch(() => false)) await $.ui.close({ id: PANE }).catch(() => undefined)
    const why = next.error.kind === 'timeout' ? 'it ran out of time' : `it failed: ${next.error.message ?? 'no reason given'}`
    const noun = planCommit(e.command) !== undefined ? 'commit' : 'PR'
    $.ui.log(`commit-guard: the ${noun} check stopped (${why}); the ${noun} was not made`)
    return {
      deny:
        `commit-guard could not finish checking this ${noun} (${why}), so it was not made. ` +
        `Tell the person; do not retry the ${noun} unchanged unless they ask.`,
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const Input = 'Input' in ui ? ui.Input : undefined
    const current = await read($, review)
    if (current === null) {
      return (
        <Text dimColor>No commit is waiting for review.</Text>
      )
    }
    const chosen = await read($, decisions)
    const written = await read($, notes)
    const general = await read($, generalNote)
    const folded = await read($, collapsed)
    const open = await read($, editing)
    const total = current.files.reduce((sum, file) => sum + file.findings.length, 0)
    const decided = current.files.filter(file => chosen[file.path] !== undefined).length
    const allIncluded = isAllIncluded(current.files, chosen)
    const allDecided = isAllDecided(current.files, chosen)
    // Leaving all out applies to files only: the message has no such choice.
    const decideAll = (value: FileDecision) =>
      void decide($, Object.fromEntries(current.files.filter(file => value !== 'exclude' || file.isMessage !== true).map(file => [file.path, value])))
    const finish = (value: Outcome) => void finishReview($, value)
    // The bulk choices show as chosen, like a card's, once every card they apply to has that decision.
    const files = current.files.filter(file => file.isMessage !== true)
    const allExcluded = files.length > 0 && files.every(file => chosen[file.path] === 'exclude')
    const bulk: { value: FileDecision; label: string; hotkey: string; color: string; isActive: boolean }[] = [
      { value: 'include', label: files.length > 0 ? 'Include all' : 'Keep as is', hotkey: 'i', color: 'green', isActive: allIncluded },
      ...(files.length > 0 ? [{ value: 'exclude' as const, label: 'Leave all out', hotkey: 'l', color: '#E06C75', isActive: allExcluded }] : []),
    ]
    const isPr = current.action === 'pr'
    const noun = isPr ? 'PR' : 'commit'
    const fileCount = current.files.filter(file => file.isMessage !== true).length
    const message = current.files.find(file => file.isMessage === true)
    const choiceButton = (key: string, label: string, color: string, isChosen: boolean, isOtherChosen: boolean, onPress: () => void, hotkey?: string) => (
      <Button key={key} variant="secondary" {...(hotkey ? { hotkey } : {})} {...(isOtherChosen ? { dimColor: true } : {})} onPress={onPress}>
        <Text color={isChosen ? color : undefined} bold={isChosen}>
          {label}
        </Text>
      </Button>
    )
    const where = [
      ...(fileCount > 0 ? [`${fileCount} file${fileCount === 1 ? '' : 's'}`] : []),
      ...(message !== undefined ? [`the ${message.path.replace(/^[A-Z](?=[a-z])/, first => first.toLowerCase())}`] : []),
    ].join(' and ')

    // A saved note reads as text with an Edit button; an empty one, or one being edited, is a box.
    // The box counts as being edited from the first keystroke until Enter, so typing never swaps it
    // for the saved view; each Edit opens a fresh box (a new key) filled with the saved text.
    const noteEditor = (path: string, keyBase: string, text: string, placeholder: string) => {
      const round = open[path]
      if (text.trim() !== '' && round === undefined) {
        return (
          <Box flexDirection="row" gap="sm">
            <Box flexGrow={1} flexShrink={1}>
              <Text color={ACCENT} wrap="wrap">
                ✎ {text}
              </Text>
            </Box>
            <Button
              key={`${keyBase}-edit`}
              label="Edit note"
              variant="secondary"
              onPress={() => void update($, editing, all => ({ ...all, [path]: Date.now() }))}
            />
          </Box>
        )
      }
      if (Input === undefined) return null
      // The field alone in a column box, as assumption-review draws it: there it wraps long text and
      // grows to fit, where beside other text in a row it is held to one cut-off line.
      return (
        <Box flexDirection="column">
          <Input
            key={`${keyBase}-${round ?? 0}`}
            value={text}
            placeholder={placeholder}
            submitLabel="save"
            rows={2}
            onInput={value =>
              void (async () => {
                if (round === undefined) await update($, editing, all => ({ ...all, [path]: all[path] ?? 0 }))
                await saveNote($, path, value)
              })()
            }
            onSubmit={value => {
              void saveNote($, path, value.trim())
              void update($, editing, all => {
                const { [path]: _closed, ...rest } = all
                return rest
              })
            }}
          />
        </Box>
      )
    }

    // The message as written, numbered, flagged lines marked: the basis for keeping or rewriting it.
    // The first line is the subject (or PR title); a message that stops there says so.
    const messageView = (file: Review['files'][number], index: number) => {
      const { rows, hasBody } = messageRows(file)
      return (
        <Box flexDirection="column" borderStyle="round" borderDimColor paddingX="sm">
          <Text dimColor>
            {isPr ? 'PR title and description' : 'Commit message'} as written · {rows.length} line{rows.length === 1 ? '' : 's'}
          </Text>
          {rows.map((row, li) => (
            <Text key={`msg-${current.id}-${index}-${li}`} wrap="wrap" mono>
              <Text color={row.isFlagged ? 'yellow' : undefined} dimColor={!row.isFlagged}>
                {row.gutter}
              </Text>
              <Text color={row.isFlagged ? 'yellow' : undefined} bold={row.isLead || row.isFlagged}>
                {row.text === '' ? ' ' : row.text}
              </Text>
              {row.isLead && <Text dimColor>{isPr ? '  (title)' : '  (subject)'}</Text>}
            </Text>
          ))}
          {!hasBody && (
            <Text color="yellow" wrap="wrap">
              {isPr ? 'No description: only the title is given.' : 'No body: the message is the subject line only.'}
            </Text>
          )}
        </Box>
      )
    }

    const card = (file: Review['files'][number], index: number) => {
      const isFolded = folded[file.path] === true
      const decision = chosen[file.path]
      const choices = file.isMessage === true ? MESSAGE_DECISIONS : DECISIONS
      const style = choices.find(one => one.value === decision)
      return (
        <Box
          key={`file-${current.id}-${index}`}
          flexDirection="column"
          gap="sm"
          borderStyle="round"
          borderColor={style?.color ?? PENDING}
          paddingX="sm"
          paddingTop="xs"
          paddingBottom="sm"
        >
          <Box flexDirection="row" gap="sm" alignItems="center">
            <Button
              key={`fold-${current.id}-${index}`}
              label={`${isFolded ? '▸' : '▾'} ${file.path}`}
              plain
              onPress={() => void update($, collapsed, all => ({ ...all, [file.path]: !isFolded }))}
            />
            <Text dimColor>
              {file.findings.length} item{file.findings.length === 1 ? '' : 's'} ·{' '}
              {style !== undefined ? (
                <Text color={style.color} bold>
                  {style.label}
                </Text>
              ) : (
                <Text color={PENDING}>○ needs a decision</Text>
              )}
            </Text>
          </Box>
          {!isFolded && (
            <Box flexDirection="column" gap="sm">
              {file.isMessage === true && messageView(file, index)}
              {file.findings.map((finding, fi) => (
                <Box key={`finding-${current.id}-${index}-${fi}`} flexDirection="column">
                  <Text wrap="wrap">
                    <Text backgroundColor={KIND_COLOR[finding.kind]} color={BADGE_TEXT} bold>
                      {` ${KIND_NAME[finding.kind]} `}
                    </Text>
                    <Text bold> {finding.label}</Text>
                    {finding.line !== undefined && <Text dimColor> · line {finding.line}</Text>}
                  </Text>
                  {finding.value !== undefined && file.isMessage !== true && (
                    <Text color={KIND_COLOR[finding.kind]} wrap="truncate-end" mono>
                      {finding.value}
                    </Text>
                  )}
                  {finding.snippet.map((row, ri) =>
                    row.startsWith('>') ? (
                      <Text key={`row-${current.id}-${index}-${fi}-${ri}`} color="yellow" bold wrap="truncate-end" mono>
                        {row}
                      </Text>
                    ) : (
                      <Text key={`row-${current.id}-${index}-${fi}-${ri}`} dimColor wrap="truncate-end" mono>
                        {row}
                      </Text>
                    ),
                  )}
                </Box>
              ))}
              <Box flexDirection="column" gap="xs">
                <Box flexDirection="row" gap="sm">
                  {choices.map(option =>
                    choiceButton(
                      `decide-${current.id}-${index}-${option.value}`,
                      option.label,
                      option.color,
                      decision === option.value,
                      decision !== undefined && decision !== option.value,
                      () => void decide($, { [file.path]: option.value }),
                    ),
                  )}
                </Box>
                <Text dimColor wrap="wrap">
                {decision === undefined
                  ? file.isMessage === true
                    ? `Keep the ${isPr ? 'title and description' : 'message'} as written above, or have Claude rewrite it.`
                    : 'Choose what happens to this file.'
                  : file.isMessage === true
                    ? MESSAGE_HELP[decision]
                    : DECISION_HELP[decision]}
                </Text>
              </Box>
              {noteEditor(
                file.path,
                `note-${current.id}-${index}`,
                written[file.path] ?? '',
                file.isMessage === true
                  ? file.findings.some(finding => finding.kind === 'length' && finding.label.startsWith('No '))
                    ? 'What should the body cover? (optional, e.g. why the schema changed), Enter saves'
                    : 'How should Claude reword it? (optional, e.g. keep the subject, trim the body), Enter saves'
                  : decision === 'fix'
                    ? 'How should Claude fix it? (e.g. read the key from an env var), Enter saves'
                    : 'Note for Claude (optional); Enter saves',
              )}
            </Box>
          )}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap="md">
        {current.visibility !== undefined && (
          <Box flexDirection="column" borderStyle="round" borderColor={VISIBILITY[current.visibility].color} paddingX="sm" paddingTop="xs" paddingBottom="sm">
            <Text wrap="wrap">
              <Text backgroundColor={VISIBILITY[current.visibility].color} color={BADGE_TEXT} bold>
                {` ${VISIBILITY[current.visibility].label} `}
              </Text>
              <Text bold> {current.repo.split('/').pop() ?? current.repo}</Text>
            </Text>
            <Text color={VISIBILITY[current.visibility].color} wrap="wrap">
              {VISIBILITY[current.visibility].hint}
            </Text>
          </Box>
        )}
        <Box flexDirection="column" gap="xs">
          <Text wrap="wrap">
            <Text color="yellow" bold>
              ⚠ {total} item{total === 1 ? '' : 's'} in {where}
            </Text>
            <Text>{isPr ? ' held before the PR in ' : ' held before committing to '}</Text>
            <Text bold>{current.repo.split('/').pop() ?? current.repo}</Text>
          </Text>
          <Text dimColor wrap="truncate-end" mono>
            $ {current.command.split('\n')[0]}
          </Text>
          <Text dimColor wrap="wrap">
            Decide each {fileCount > 0 ? 'file' : 'card'} below and leave Claude a note if it should change something.
          </Text>
        </Box>
        <Box flexDirection="row" gap="sm">
          {bulk.map(option =>
            choiceButton(
              `all-${option.value}-${current.id}`,
              option.isActive ? `✓ ${option.label}` : option.label,
              option.color,
              option.isActive,
              bulk.some(other => other.isActive && other.value !== option.value),
              () => decideAll(option.value),
              option.hotkey,
            ),
          )}
        </Box>
        {current.files.map(card)}
        {Input !== undefined && (
          <Box flexDirection="column" gap="xs">
            <Text color={ACCENT} bold>
              Note for Claude about this {noun}
            </Text>
            {noteEditor(GENERAL, `general-${current.id}`, general, 'Optional, e.g. split this into two commits; Enter saves')}
          </Box>
        )}
        <Box flexDirection="column" gap="sm">
          <Text dimColor>
            {decided} of {current.files.length} decided
            {allDecided ? '' : ': decide each one to continue'}
          </Text>
          <Box flexDirection="row" gap="sm">
            {allIncluded && (
              <Button key={`commit-${current.id}`} label={isPr ? 'Go ahead' : 'Commit'} hotkey="c" variant="primary" onPress={() => finish('commit')} />
            )}
            {allDecided && !allIncluded && (
              <Button key={`send-${current.id}`} label="Send to Claude" hotkey="s" variant="primary" onPress={() => finish('send')} />
            )}
            <Button key={`cancel-${current.id}`} label={`Cancel ${noun}`} hotkey="x" variant="secondary" onPress={() => finish('cancel')} />
          </Box>
          <Text dimColor wrap="wrap">
            {allIncluded
              ? `${isPr ? 'Go ahead runs the gh command' : 'Commit runs it'} as it is, flagged content included.`
              : allDecided
                ? `Send to Claude: it applies your decisions and notes, then tries the ${noun} again (checked again).`
                : `Cancel ${noun} stops it; Claude is told your decisions and notes so far.`}
          </Text>
        </Box>
      </Box>
    )
  })
}
