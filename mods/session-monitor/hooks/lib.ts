import type {
  AgentActivity,
  AgentReport,
  AttentionReport,
  LimitWindow,
  MonitoredSession,
  PendingCall,
  PendingCalls,
  PendingQuestion,
  PendingRequest,
  PreviewBlock,
  RateLimitReading,
  RemoteAnswer,
  RepoInfo,
  RepoNode,
  RequestPreview,
  SessionPhase,
  SessionTask,
  TaskStatus,
  ToolStatus,
  TranscriptRow,
  UsageReading,
  ViewerHeader,
  WorkflowAgent,
  WorkflowRun,
  WorktreeNode,
} from '../types'

const SUMMARY_MAX = 200
const INPUT_MAX = 200_000

export function summarizeToolInput(tool: string, input: unknown): string {
  const fields = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
  const preferred = ['command', 'file_path', 'notebook_path', 'url', 'pattern', 'path', 'prompt']
  const key = preferred.find(name => typeof fields[name] === 'string')
  const text = key !== undefined ? String(fields[key]) : JSON.stringify(input ?? {})
  const line = oneLine(text)
  return line.length > SUMMARY_MAX ? `${line.slice(0, SUMMARY_MAX - 1)}…` : line || tool
}

// A text drawn on one line: cleaned as cleanText does, its whitespace runs one space.
export function oneLine(text: string): string {
  return cleanText(text).replace(/\s+/g, ' ').trim()
}

function clipStrings(value: unknown, max: number): unknown {
  if (typeof value === 'string') {
    return value.length > max ? `${value.slice(0, max)}… [${value.length - max} more characters]` : value
  }
  if (Array.isArray(value)) return value.map(item => clipStrings(item, max))
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clipStrings(item, max)]))
  }
  return value
}

// The tool input as written to a request file: whole when its JSON fits in INPUT_MAX, else with its
// longest strings clipped (keeping its shape, so a diff still reads), else its JSON text cut short.
export function capToolInput(input: unknown, limit = INPUT_MAX): { input: unknown; inputTruncated?: true } {
  const whole = JSON.stringify(input ?? {})
  if (whole.length <= limit) return { input: input ?? {} }
  for (let max = Math.floor(limit / 4); max >= 256; max = Math.floor(max / 4)) {
    const clipped = clipStrings(input, max)
    if (JSON.stringify(clipped).length <= limit) return { input: clipped, inputTruncated: true }
  }
  return { input: `${whole.slice(0, limit)}…`, inputTruncated: true }
}

export function parseQuestions(input: unknown): PendingQuestion[] | undefined {
  const raw = typeof input === 'object' && input !== null ? (input as { questions?: unknown }).questions : undefined
  if (!Array.isArray(raw)) return undefined
  const questions: PendingQuestion[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const { question, header, options, multiSelect } = item as Record<string, unknown>
    if (typeof question !== 'string' || !Array.isArray(options)) continue
    const labels = options
      .map(option =>
        typeof option === 'string'
          ? option
          : typeof option === 'object' && option !== null
            ? (option as { label?: unknown }).label
            : undefined,
      )
      .filter((label): label is string => typeof label === 'string')
    // Labels and the question are kept as asked: an answer is matched back to them by their text.
    questions.push({
      question,
      header: typeof header === 'string' ? oneLine(header) : '',
      options: labels,
      multiSelect: multiSelect === true,
    })
  }
  return questions.length > 0 ? questions : undefined
}

export function parsePendingRequest(text: string): PendingRequest | undefined {
  const value = JSON.parse(text) as Partial<PendingRequest>
  if (
    typeof value.requestId !== 'string' ||
    typeof value.sessionId !== 'string' ||
    typeof value.tool !== 'string'
  ) {
    return undefined
  }
  return {
    requestId: value.requestId,
    sessionId: value.sessionId,
    tool: value.tool,
    // Written by another session, possibly an older mod that did not clean it.
    summary: typeof value.summary === 'string' ? oneLine(value.summary) : value.tool,
    createdAt: typeof value.createdAt === 'number' ? value.createdAt : 0,
    questions: parseQuestions({ questions: value.questions }),
    // A request from a mod before previews carries neither; it is shown by its summary alone.
    ...(value.input !== undefined ? { input: value.input } : {}),
    ...(value.inputTruncated === true ? { inputTruncated: true } : {}),
  }
}

// What a request card shows instead of Allow/Deny: remote approve turned off in /config, or bypassed
// by another plugin's permission check within BYPASS_RECENT_MS.
export type ApproveMode = 'buttons' | 'off' | 'bypassed'

export const BYPASS_RECENT_MS = 24 * 60 * 60 * 1000

export function approveMode(isEnabled: boolean, bypassedAt: number, now: number): ApproveMode {
  if (!isEnabled) return 'off'
  return bypassedAt > 0 && now - bypassedAt < BYPASS_RECENT_MS ? 'bypassed' : 'buttons'
}

/*
 * A call allowed from the monitor while it is run again; `isSeen` once this mod's tool.check let it
 * through. Matched by its exact signature first, else by tool alone: the check may read the input
 * normalized, and only this mod's own re-issued calls are ever matched, each one approved.
 */
export type RemoteAllow = { tool: string; signature: string; isSeen: boolean }

// Whether a call would stop at a permission prompt. A tool the session does not list (a harness tool
// such as SubagentHandback or StructuredOutput) never asks, and the check throws for it rather than
// answering, so a throw counts as "does not ask": remote approve has nothing to offer for it.
export async function asksPermission(check: () => Promise<{ decision: string }>): Promise<boolean> {
  try {
    return (await check()).decision === 'ask'
  } catch {
    return false
  }
}

export function pickRemoteAllow<T extends RemoteAllow>(allows: Iterable<T>, tool: string, signature: string): T | undefined {
  const open = [...allows].filter(allow => !allow.isSeen && allow.tool === tool)
  return open.find(allow => allow.signature === signature) ?? open[0]
}

/*
 * What a re-issued call says of the bypass record. Seen by this mod's tool.check: the record no longer
 * holds. Not seen yet carried out (no deny): the permission chain ran without this mod, a bypass. Refused
 * or failed before running: it says nothing, since a tool.call guard can refuse before any check.
 */
export function bypassOutcome(isSeen: boolean, ran: { deny?: string } | undefined): 'clear' | 'record' | 'none' {
  if (isSeen) return 'clear'
  return ran !== undefined && ran.deny === undefined ? 'record' : 'none'
}

// The bypass record: { at } in milliseconds. Anything else reads as no record.
export function parseBypassRecord(text: string): number | undefined {
  try {
    const { at } = fieldsOf(JSON.parse(text))
    return typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : undefined
  } catch {
    return undefined
  }
}

export function parseRemoteAnswer(text: string): RemoteAnswer | undefined {
  try {
    const value = JSON.parse(text) as { behavior?: unknown; answers?: unknown }
    if (value.behavior !== 'allow' && value.behavior !== 'deny') return undefined
    if (typeof value.answers !== 'object' || value.answers === null) return { behavior: value.behavior }
    const answers: Record<string, string> = {}
    for (const [question, label] of Object.entries(value.answers)) {
      if (typeof label === 'string') answers[question] = label
    }
    return { behavior: value.behavior, answers }
  } catch {
    return undefined
  }
}

export type RegistryEntry = {
  pid?: number
  sessionId?: string
  cwd?: string
  name?: string
  status?: string
  waitingFor?: string
  startedAt?: number
  statusUpdatedAt?: number
  updatedAt?: number
}

const PHASE_ORDER: Record<SessionPhase, number> = { waiting: 0, working: 1, done: 2 }

export function phaseOf(status: string | undefined): SessionPhase {
  if (status === 'waiting') return 'waiting'
  // 'shell': the turn ended but a background shell is still running, so the session is not done yet.
  if (status === 'busy' || status === 'shell') return 'working'
  return 'done'
}

export function toSession(entry: RegistryEntry, selfId: string): MonitoredSession | undefined {
  if (typeof entry.pid !== 'number' || typeof entry.sessionId !== 'string') return undefined
  const cwd = entry.cwd ?? '?'
  const phase = phaseOf(entry.status)
  const name = entry.name !== undefined ? oneLine(entry.name) : ''
  return {
    pid: entry.pid,
    sessionId: entry.sessionId,
    cwd,
    name: name !== '' ? name : baseName(cwd),
    phase,
    waitingFor: phase === 'waiting' && entry.waitingFor !== undefined ? oneLine(entry.waitingFor) : undefined,
    ...(entry.status === 'shell' ? { activity: 'shell running' } : {}),
    since: entry.statusUpdatedAt ?? entry.updatedAt ?? entry.startedAt ?? 0,
    startedAt: entry.startedAt ?? 0,
    isSelf: entry.sessionId === selfId,
    agentCount: 0,
    tasks: [],
    agents: [],
    workflows: [],
  }
}

export function parseLivePids(psOutput: string): Set<number> {
  const pids = new Set<number>()
  for (const line of psOutput.split('\n')) {
    const pid = Number.parseInt(line.trim(), 10)
    if (Number.isFinite(pid)) pids.add(pid)
  }
  return pids
}

export function baseName(path: string): string {
  const parts = path.split('/').filter(Boolean)
  return parts[parts.length - 1] ?? path
}

/*
 * Labels for groups whose names clash: each clashing place gains parent folders, one at a time, until
 * no two in the clash read the same; a place that runs out of folders shows whole.
 */
export function distinctLabels(groups: readonly { label: string; place: string }[]): string[] {
  const labels = groups.map(group => group.label)
  const partsOf = groups.map(group => group.place.split('/').filter(Boolean))
  for (let depth = 2; ; depth += 1) {
    const counts = new Map<string, number>()
    for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1)
    const clashing = labels.flatMap((label, index) => ((counts.get(label) ?? 0) > 1 ? [index] : []))
    if (clashing.length === 0) return labels
    let isLonger = false
    for (const index of clashing) {
      const parts = partsOf[index] ?? []
      const place = groups[index]?.place ?? ''
      labels[index] = depth > parts.length ? place : parts.slice(-depth).join('/')
      if (depth < parts.length) isLonger = true
    }
    if (!isLonger) return labels
  }
}

export function countPhases(sessions: readonly MonitoredSession[]): Record<SessionPhase, number> {
  const counts: Record<SessionPhase, number> = { waiting: 0, working: 0, done: 0 }
  for (const session of sessions) counts[session.phase] += 1
  return counts
}

function bySessionOrder(a: MonitoredSession, b: MonitoredSession): number {
  return PHASE_ORDER[a.phase] - PHASE_ORDER[b.phase] || b.since - a.since
}

function byUrgency(a: { counts: Record<SessionPhase, number> }, b: { counts: Record<SessionPhase, number> }): number {
  return b.counts.waiting - a.counts.waiting || b.counts.working - a.counts.working
}

/*
 * Repository > worktree > session. Sessions in one repository share its git dir whatever subfolder they
 * run in, and sessions in one worktree share its root; a session outside git (or not looked up yet) is
 * grouped by its folder, as one worktree of its own. Repositories whose names clash are labelled with
 * as many parent folders as tell them apart.
 */
export function groupByRepo(sessions: readonly MonitoredSession[]): RepoNode[] {
  const repos = new Map<string, { place: string; label: string; isRepo: boolean; trees: Map<string, MonitoredSession[]> }>()
  for (const session of sessions) {
    const repo = session.repo ?? undefined
    const key = repo !== undefined ? repo.key : `cwd:${session.cwd}`
    const node = repos.get(key) ?? {
      place: repo !== undefined ? repo.key.replace(/\/\.git$/, '') : session.cwd,
      label: repo !== undefined ? repo.label : baseName(session.cwd),
      isRepo: repo !== undefined,
      trees: new Map<string, MonitoredSession[]>(),
    }
    const tree = repo !== undefined ? repo.worktreePath : session.cwd
    node.trees.set(tree, [...(node.trees.get(tree) ?? []), session])
    repos.set(key, node)
  }

  const labels = distinctLabels([...repos.values()])

  const nodes: RepoNode[] = [...repos.entries()].map(([key, node], index) => {
    const worktrees: WorktreeNode[] = [...node.trees.entries()].map(([path, list]) => {
      const repo = list.find(session => session.repo != null)?.repo ?? undefined
      return {
        path,
        branch: repo?.branch ?? null,
        ...(repo?.shortSha !== undefined ? { shortSha: repo.shortSha } : {}),
        isPrimary: repo?.isPrimary ?? false,
        sessions: [...list].sort(bySessionOrder),
        counts: countPhases(list),
      }
    })
    worktrees.sort(
      (a, b) =>
        Number(b.isPrimary) - Number(a.isPrimary) ||
        byUrgency(a, b) ||
        (a.branch ?? '').localeCompare(b.branch ?? '') ||
        a.path.localeCompare(b.path),
    )
    const all = worktrees.flatMap(tree => tree.sessions)
    return {
      key,
      label: labels[index] ?? node.label,
      isRepo: node.isRepo,
      isCollapsed: !node.isRepo || worktrees.length === 1,
      worktrees,
      sessionCount: all.length,
      counts: countPhases(all),
    }
  })

  return nodes.sort((a, b) => byUrgency(a, b) || a.label.localeCompare(b.label))
}

// What a worktree row names: its branch, the commit a detached HEAD is on, or that it has no commit yet.
export function branchLabel(tree: Pick<WorktreeNode, 'branch' | 'shortSha'>): string {
  if (tree.branch !== null) return tree.branch
  return tree.shortSha !== undefined ? `detached ${tree.shortSha}` : 'no commits'
}

const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']

export const SPINNER_FRAMES = SPINNER.length

export function spinnerGlyph(frame: number): string {
  return SPINNER[((Math.floor(frame) % SPINNER.length) + SPINNER.length) % SPINNER.length] ?? '⠋'
}

export function shortPath(path: string, home: string): string {
  if (home !== '' && (path === home || path.startsWith(`${home}/`))) return `~${path.slice(home.length)}`
  return path
}

export function openFolderArgv(command: string, folder: string): string[] {
  const parts = command.trim().split(/\s+/).filter(Boolean)
  return parts.length === 0 ? ['open', folder] : [...parts, folder]
}

export function groupPhase(counts: Record<SessionPhase, number>): SessionPhase {
  if (counts.waiting > 0) return 'waiting'
  if (counts.working > 0) return 'working'
  return 'done'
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

// The expanded row's model and permission mode. No getter gives a session's mode, so it is the last one
// its transcript recorded.
export function identityLine(session: Pick<MonitoredSession, 'model' | 'modelSource' | 'permissionMode'>): string {
  const parts: string[] = []
  if (session.model !== undefined) {
    parts.push(`model ${session.model}${session.modelSource === 'transcript' ? ' (from its transcript)' : ''}`)
  }
  if (session.permissionMode !== undefined) parts.push(`mode ${session.permissionMode} (as its transcript last recorded)`)
  return parts.join(' · ')
}

export function summaryLine(counts: Record<SessionPhase, number>): string {
  return `${counts.waiting} need you · ${counts.working} working · ${counts.done} done`
}

export type HostApp = 'iterm' | 'terminal' | 'vscode' | 'unknown'

export function hostAppOf(command: string): HostApp | undefined {
  if (command.includes('iTerm')) return 'iterm'
  if (command.includes('Terminal.app')) return 'terminal'
  if (command.includes('Visual Studio Code') || command.includes('Code Helper')) return 'vscode'
  return undefined
}

export function parentLine(line: string): { ppid: number; command: string } | undefined {
  const match = /^\s*(\d+)\s+(.*)$/.exec(line)
  if (match === null) return undefined
  return { ppid: Number.parseInt(match[1] ?? '', 10), command: (match[2] ?? '').trim() }
}

export function parseCustomTitles(output: string): Map<string, string> {
  const titles = new Map<string, string>()
  for (const line of output.split('\n')) {
    const tab = line.indexOf('\t')
    if (tab <= 0) continue
    try {
      const entry = JSON.parse(line.slice(tab + 1)) as { type?: unknown; customTitle?: unknown }
      if (entry.type === 'custom-title' && typeof entry.customTitle === 'string' && oneLine(entry.customTitle) !== '') {
        titles.set(line.slice(0, tab), oneLine(entry.customTitle))
      }
    } catch {
      // A line cut mid-write is ignored; the next refresh reads it whole.
    }
  }
  return titles
}

// A v2 field that does not have its shape is left out rather than failing the whole report, so one bad
// field from another version of the mod still leaves its agents and tasks in view.
export function parseAgentReport(text: string): AgentReport | undefined {
  const value = JSON.parse(text) as Partial<Record<keyof AgentReport, unknown>>
  if (typeof value.sessionId !== 'string' || typeof value.running !== 'number') return undefined
  const nonEmpty = (field: unknown) => (typeof field === 'string' && field !== '' ? field : undefined)
  const model = nonEmpty(value.model)
  const cwd = nonEmpty(value.cwd)
  const root = nonEmpty(value.root)
  const repo = value.repo === null ? null : toRepoInfo(value.repo)
  const usage = toUsageReading(value.usage)
  return {
    sessionId: value.sessionId,
    running: Math.max(0, Math.floor(value.running)),
    updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : 0,
    agents: Array.isArray(value.agents) ? value.agents.flatMap(item => toAgentActivity(item) ?? []) : [],
    tasks: Array.isArray(value.tasks) ? value.tasks.flatMap(item => toTask(item) ?? []) : [],
    ...(typeof value.modVersion === 'number' ? { modVersion: value.modVersion } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(cwd !== undefined ? { cwd } : {}),
    ...(root !== undefined ? { root } : {}),
    ...(repo !== undefined ? { repo } : {}),
    ...(usage !== undefined ? { usage } : {}),
  }
}

function toRepoInfo(value: unknown): RepoInfo | undefined {
  const { key, label, worktreePath, gitDir, isPrimary, branch, shortSha } = fieldsOf(value)
  if (
    typeof key !== 'string' ||
    typeof label !== 'string' ||
    typeof worktreePath !== 'string' ||
    typeof gitDir !== 'string' ||
    typeof isPrimary !== 'boolean' ||
    (branch !== null && typeof branch !== 'string')
  ) {
    return undefined
  }
  return {
    key,
    label,
    worktreePath,
    gitDir,
    isPrimary,
    branch,
    ...(typeof shortSha === 'string' && shortSha !== '' ? { shortSha } : {}),
  }
}

function toRateLimit(value: unknown): RateLimitReading | undefined {
  const { kind, percentUsed, resetsAt } = fieldsOf(value)
  if (typeof kind !== 'string' || typeof percentUsed !== 'number' || !Number.isFinite(percentUsed)) return undefined
  return typeof resetsAt === 'string' && resetsAt !== '' ? { kind, percentUsed, resetsAt } : { kind, percentUsed }
}

// Copies what a report needs from a `session.measure` reading (or a report's own `usage`), dropping
// every other field the engine may add to a rate-limit window.
export function usageReading(rateLimits: unknown, contextPercent: unknown, measuredAt: number): UsageReading {
  return {
    rateLimits: Array.isArray(rateLimits) ? rateLimits.flatMap(item => toRateLimit(item) ?? []) : [],
    ...(typeof contextPercent === 'number' && Number.isFinite(contextPercent) ? { contextPercent } : {}),
    measuredAt,
  }
}

function toUsageReading(value: unknown): UsageReading | undefined {
  const { rateLimits, contextPercent, measuredAt } = fieldsOf(value)
  if (!Array.isArray(rateLimits) || typeof measuredAt !== 'number') return undefined
  return usageReading(rateLimits, contextPercent, measuredAt)
}

const LIMIT_ORDER = ['five_hour', 'seven_day', 'spend_limit']
const LIMIT_LABELS: Record<string, string> = { five_hour: '5h', seven_day: '7d', spend_limit: '$' }

// A window the newest reading does not list is still shown from an older one for this long, so a
// window that has left the account's responses does not linger.
export const LIMIT_CARRY_MS = 10 * 60 * 1000

/*
 * The windows to show across every reading given (each live session's report, and this session's own).
 * The newest reading says which windows there are; a window it leaves out is taken from an older
 * reading only while that is under LIMIT_CARRY_MS old and its reset has not passed. Each window comes
 * from the newest reading that lists it. Known kinds come first in a fixed order, others by name.
 */
export function pickFreshestLimits(readings: readonly (UsageReading | undefined)[], now: number): LimitWindow[] {
  const given = readings.filter((reading): reading is UsageReading => reading !== undefined)
  const newest = given.reduce<UsageReading | undefined>(
    (best, reading) => (best === undefined || reading.measuredAt > best.measuredAt ? reading : best),
    undefined,
  )
  const listed = new Set(newest?.rateLimits.map(limit => limit.kind) ?? [])
  const freshest = new Map<string, LimitWindow>()
  for (const reading of given) {
    for (const limit of reading.rateLimits) {
      if (!listed.has(limit.kind)) {
        const resetsAt = limit.resetsAt !== undefined ? Date.parse(limit.resetsAt) : Number.NaN
        if (now - reading.measuredAt > LIMIT_CARRY_MS || (Number.isFinite(resetsAt) && resetsAt <= now)) continue
      }
      const held = freshest.get(limit.kind)
      if (held === undefined || reading.measuredAt > held.measuredAt) {
        freshest.set(limit.kind, { ...limit, measuredAt: reading.measuredAt })
      }
    }
  }
  const rank = (kind: string) => {
    const at = LIMIT_ORDER.indexOf(kind)
    return at === -1 ? LIMIT_ORDER.length : at
  }
  return [...freshest.values()].sort((a, b) => rank(a.kind) - rank(b.kind) || a.kind.localeCompare(b.kind))
}

// Time left as its two largest units: '45s', '12m', '2h48m', '4d6h'.
export function formatCountdown(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return minutes % 60 === 0 ? `${hours}h` : `${hours}h${minutes % 60}m`
  const days = Math.floor(hours / 24)
  return hours % 24 === 0 ? `${days}d` : `${days}d${hours % 24}h`
}

export type LimitText = { text: string; color?: 'yellow' | 'red'; isRolledOver: boolean }

/*
 * One window as the footer shows it: '5h 42% ↺2h48m'. Yellow from 80% used, red from 95%. Once its
 * reset time has passed the reading no longer holds, so it shows '--' until a session measures again.
 * `withReset` false leaves the countdown out (the band shows it only for a window running hot).
 */
export function formatLimit(limit: RateLimitReading, now: number, withReset = true): LimitText {
  const label = LIMIT_LABELS[limit.kind] ?? limit.kind
  const resetsAt = limit.resetsAt !== undefined ? Date.parse(limit.resetsAt) : Number.NaN
  if (Number.isFinite(resetsAt) && resetsAt <= now) return { text: `${label} --`, isRolledOver: true }
  const percent = Math.round(limit.percentUsed * 10) / 10
  const color = percent >= 95 ? 'red' : percent >= 80 ? 'yellow' : undefined
  const reset = withReset && Number.isFinite(resetsAt) ? ` ↺${formatCountdown(resetsAt - now)}` : ''
  return { text: `${label} ${percent}%${reset}`, ...(color !== undefined ? { color } : {}), isRolledOver: false }
}

/*
 * Sessions whose turn ended with a background shell still running (the registry marks them 'shell').
 * Nothing that runs beneath another plugin's classic hooks says how many shells a session holds, or
 * any it started mid-turn, so each such session counts once.
 */
export function shellCount(sessions: readonly Pick<MonitoredSession, 'activity'>[]): number {
  return sessions.filter(session => session.activity === 'shell running').length
}

/*
 * Reads the port scan's output: `@@ps` lines (pid, parent pid) for every process, then lsof's listening
 * TCP sockets in its field format as `@@l` lines ('p<pid>' starts a process, 'n<address>' is a socket).
 * Counts the distinct ports held by the given session processes or anything they started. Without the
 * `@@lsof` line that says lsof was found, there is no count: no sockets read is not the same as none.
 */
export function parsePortScan(output: string, roots: readonly number[]): number | undefined {
  if (!output.split('\n').includes('@@lsof')) return undefined
  const children = new Map<number, number[]>()
  const sockets: { pid: number; port: string }[] = []
  let pid: number | undefined
  for (const line of output.split('\n')) {
    if (line.startsWith('@@ps ')) {
      const [child, parent] = line.slice(5).trim().split(/\s+/).map(part => Number.parseInt(part, 10))
      if (child !== undefined && parent !== undefined && Number.isFinite(child) && Number.isFinite(parent)) {
        children.set(parent, [...(children.get(parent) ?? []), child])
      }
    } else if (line.startsWith('@@l p')) {
      const value = Number.parseInt(line.slice(5), 10)
      pid = Number.isFinite(value) ? value : undefined
    } else if (line.startsWith('@@l n') && pid !== undefined) {
      const port = /:(\d+)$/.exec(line.slice(5))?.[1]
      if (port !== undefined) sockets.push({ pid, port })
    }
  }
  const tree = new Set<number>()
  const queue = [...roots]
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    if (tree.has(next)) continue
    tree.add(next)
    queue.push(...(children.get(next) ?? []))
  }
  return new Set(sockets.filter(socket => tree.has(socket.pid)).map(socket => socket.port)).size
}

// One git call answers everything a report says about the repository: the worktree's root, the git dir
// its worktrees share, its own git dir, HEAD's commit, then HEAD's branch ('HEAD' when detached).
// `--abbrev-ref` applies to every revision after it, so the plain HEAD comes first.
export function revParseArgv(cwd: string): string[] {
  return [
    'git',
    '-C',
    cwd,
    'rev-parse',
    '--path-format=absolute',
    '--show-toplevel',
    '--git-common-dir',
    '--git-dir',
    'HEAD',
    '--abbrev-ref',
    'HEAD',
  ]
}

function repoLabel(commonDir: string): string {
  const parts = commonDir.split('/').filter(Boolean)
  const last = parts[parts.length - 1] ?? commonDir
  if (last === '.git') return parts[parts.length - 2] ?? commonDir
  return last.replace(/\.git$/, '') || last
}

// Outside a repository git prints nothing and exits 128. On a branch with no commit yet it prints the
// three paths, then fails on HEAD: still a repository, its branch unknown.
export function parseRevParse(stdout: string, exitCode: number): RepoInfo | null {
  const [top, common, gitDir, sha, ref] = stdout.split('\n').map(line => line.replace(/\r$/, ''))
  if (!top?.startsWith('/') || !common?.startsWith('/') || !gitDir?.startsWith('/')) return null
  const hasCommit = exitCode === 0 && sha !== undefined && /^[0-9a-f]{7,64}$/.test(sha)
  const branch = hasCommit && ref !== undefined && ref !== '' && ref !== 'HEAD' ? ref : null
  return {
    key: common,
    label: repoLabel(common),
    worktreePath: top,
    gitDir,
    isPrimary: gitDir === common,
    branch,
    // A branch's commit moves without HEAD's file changing, so only a detached HEAD names one.
    ...(hasCommit && branch === null ? { shortSha: sha.slice(0, 7) } : {}),
  }
}

const GIT_REFUSED = /safe\.directory|dubious ownership/i

// As parseRevParse, but a repository git refused to read (not owned by this user, until safe.directory
// names it) is unknown, not outside git, so it is asked again later.
export function revParseOutcome(stdout: string, exitCode: number, stderr: string): RepoInfo | null | undefined {
  const info = parseRevParse(stdout, exitCode)
  return info === null && GIT_REFUSED.test(stderr) ? undefined : info
}

// A repository with no commit yet: its first commit writes only the branch's ref, never HEAD's file.
export function isUnborn(info: RepoInfo): boolean {
  return info.branch === null && info.shortSha === undefined
}

/*
 * Whether git must be asked again about a folder although nothing it watches changed: an answer that
 * git could not give, a folder outside git (a repository made in a parent folder leaves no trace in it)
 * and a repository with no commit yet are all asked again once `every` has passed.
 */
export function isRepoRecheckDue(info: RepoInfo | null | undefined, checkedAt: number, now: number, every: number): boolean {
  if (info != null && !isUnborn(info)) return false
  return now - checkedAt >= every
}

const MODEL_FAMILIES = 'opus|sonnet|haiku'
const FAMILY_THEN_VERSION = new RegExp(`\\b(${MODEL_FAMILIES})\\b(?:[\\s-]+(\\d+)(?:[.-](\\d{1,2}))?(?!\\d))?`)
const VERSION_THEN_FAMILY = new RegExp(`\\bclaude-(\\d+)(?:-(\\d))?-(${MODEL_FAMILIES})\\b`)

/*
 * A short model label from whatever names the model: an id ('claude-opus-5-5', a dated or Bedrock
 * one, the older 'claude-3-5-sonnet'), what /model shows ('Opus 5.5', 'Sonnet 4.6 (1M context)') or
 * an alias ('opus'). Anything else is kept as given, lower-cased; `<synthetic>` and empty give undefined.
 */
export function shortModel(model: string): string | undefined {
  const text = model.trim().toLowerCase()
  if (text === '' || text === '<synthetic>') return undefined
  const older = VERSION_THEN_FAMILY.exec(text)
  if (older !== null) return `${older[3]}-${older[1]}${older[2] !== undefined ? `.${older[2]}` : ''}`
  const named = FAMILY_THEN_VERSION.exec(text)
  if (named === null) return text
  if (named[2] === undefined) return named[1]
  return `${named[1]}-${named[2]}${named[3] !== undefined ? `.${named[3]}` : ''}`
}

const TRANSCRIPT_MODEL = /"model":"([^"]*)"/
const TRANSCRIPT_MODE = /"permissionMode":"([^"]*)"/

export type TranscriptFacts = { path: string; size: number; model?: string; mode?: string }

/*
 * Reads the transcript scan's output: per session found, an `@@m` line (session id, transcript size,
 * transcript path, then the last model line and the last permission-mode record in its tail, each
 * empty when the tail has none).
 */
export function parseTranscriptScan(output: string): Map<string, TranscriptFacts> {
  const found = new Map<string, TranscriptFacts>()
  for (const line of output.split('\n')) {
    const [tag, sessionId, sizeText, path, modelLine = '', modeLine = ''] = line.split('\t')
    if (tag !== '@@m') continue
    const size = Number.parseInt(sizeText ?? '', 10)
    if (!sessionId || !path || !Number.isFinite(size)) continue
    const named = TRANSCRIPT_MODEL.exec(modelLine)?.[1]
    const model = named !== undefined && shortModel(named) !== undefined ? named : undefined
    const mode = oneLine(TRANSCRIPT_MODE.exec(modeLine)?.[1] ?? '')
    found.set(sessionId, {
      path,
      size,
      ...(model !== undefined ? { model } : {}),
      ...(mode !== '' ? { mode } : {}),
    })
  }
  return found
}

// A report from a version of the mod that says which model and repository its session is in.
export function isSelfReport(report: AgentReport | undefined): report is AgentReport {
  return (report?.modVersion ?? 0) >= 2
}

// What the fallback scan still has to find for a session: what its own report does not say.
export function fallbackNeeds(report: AgentReport | undefined): { model: boolean; repo: boolean } {
  if (!isSelfReport(report)) return { model: true, repo: true }
  return { model: report.model === undefined, repo: report.repo === undefined }
}

export type SessionIdentity = Pick<MonitoredSession, 'model' | 'modelSource' | 'repo' | 'permissionMode'> & {
  cwd?: string
}

/*
 * A session's model, directory and repository: its own report's where it says them, else what the
 * fallback scan found (a transcript's raw model id, the repository of its registry folder). The
 * permission mode is always its transcript's: no getter gives it, and the classic hooks that carry it
 * are passed by when a policy plugin above answers them. A report's cwd follows the session's moves,
 * where the registry keeps the folder it started in.
 */
export function sessionIdentity(
  report: AgentReport | undefined,
  transcript: Pick<TranscriptFacts, 'model' | 'mode'> | undefined,
  folderRepo: RepoInfo | null | undefined,
): SessionIdentity {
  const own = isSelfReport(report) ? report : undefined
  const reported = own?.model !== undefined ? shortModel(own.model) : undefined
  const found = transcript?.model !== undefined ? shortModel(transcript.model) : undefined
  const repo = own?.repo !== undefined ? own.repo : folderRepo
  return {
    ...(reported !== undefined
      ? { model: reported, modelSource: 'report' as const }
      : found !== undefined
        ? { model: found, modelSource: 'transcript' as const }
        : {}),
    ...(repo !== undefined ? { repo } : {}),
    ...(own?.cwd !== undefined ? { cwd: own.cwd } : {}),
    ...(transcript?.mode !== undefined ? { permissionMode: transcript.mode } : {}),
  }
}

function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

const TASK_STATUSES: readonly TaskStatus[] = ['pending', 'in_progress', 'completed']

function isTaskStatus(value: unknown): value is TaskStatus {
  return TASK_STATUSES.includes(value as TaskStatus)
}

function toTask(value: unknown): SessionTask | undefined {
  const { id, title, status, activeForm } = fieldsOf(value)
  if (typeof id !== 'string' || typeof title !== 'string' || !isTaskStatus(status)) return undefined
  const form = typeof activeForm === 'string' ? oneLine(activeForm) : ''
  return form !== '' ? { id, title: oneLine(title), status, activeForm: form } : { id, title: oneLine(title), status }
}

function toAgentActivity(value: unknown): AgentActivity | undefined {
  const { id, description, type, toolUses, lastActivity, startedAt } = fieldsOf(value)
  if (typeof id !== 'string' || typeof description !== 'string' || typeof type !== 'string') return undefined
  const activity = typeof lastActivity === 'string' ? oneLine(lastActivity) : ''
  return {
    id,
    description: oneLine(description),
    type: oneLine(type),
    toolUses: typeof toolUses === 'number' ? Math.max(0, Math.floor(toolUses)) : 0,
    startedAt: typeof startedAt === 'number' ? startedAt : 0,
    ...(activity !== '' ? { lastActivity: activity } : {}),
  }
}

// TodoWrite sends the whole list each time, so its input replaces what was there.
export function tasksFromTodoWrite(input: unknown): SessionTask[] | undefined {
  const { todos } = fieldsOf(input)
  if (!Array.isArray(todos)) return undefined
  return todos.flatMap((todo, index) => {
    const { content, status, activeForm } = fieldsOf(todo)
    return toTask({ id: `todo-${index}`, title: content, status, activeForm }) ?? []
  })
}

export function tasksAfterCreate(tasks: readonly SessionTask[], input: unknown, result: unknown): SessionTask[] {
  const { subject, activeForm } = fieldsOf(input)
  const { id } = fieldsOf(fieldsOf(result).task)
  const task = toTask({ id, title: subject, status: 'pending', activeForm })
  return task === undefined ? [...tasks] : [...tasks.filter(t => t.id !== task.id), task]
}

export function tasksAfterUpdate(tasks: readonly SessionTask[], input: unknown): SessionTask[] {
  const { taskId, status, subject, activeForm } = fieldsOf(input)
  if (typeof taskId !== 'string') return [...tasks]
  if (status === 'deleted') return tasks.filter(task => task.id !== taskId)
  return tasks.map(task =>
    task.id !== taskId
      ? task
      : {
          ...task,
          ...(isTaskStatus(status) ? { status } : {}),
          ...(typeof subject === 'string' && oneLine(subject) !== '' ? { title: oneLine(subject) } : {}),
          ...(typeof activeForm === 'string' && oneLine(activeForm) !== '' ? { activeForm: oneLine(activeForm) } : {}),
        },
  )
}

export type NumberedTask = SessionTask & { number: number }

export type TaskWindow = { shown: NumberedTask[]; hidden: number; done: number; total: number }

// Long lists drop the oldest finished tasks first, so what is in progress and queued stays in view;
// each task keeps its place number in the full list.
export function taskWindow(tasks: readonly SessionTask[], max: number): TaskWindow {
  const done = tasks.filter(task => task.status === 'completed').length
  let shown: NumberedTask[] = tasks.map((task, index) => ({ ...task, number: index + 1 }))
  while (shown.length > max) {
    const finished = shown.findIndex(task => task.status === 'completed')
    if (finished === -1) break
    shown.splice(finished, 1)
  }
  shown = shown.slice(0, max)
  return { shown, hidden: tasks.length - shown.length, done, total: tasks.length }
}

export function parseAttentionReport(text: string): AttentionReport | undefined {
  const value = JSON.parse(text) as Partial<AttentionReport>
  if (typeof value.sessionId !== 'string' || typeof value.reason !== 'string' || oneLine(value.reason) === '') {
    return undefined
  }
  return {
    sessionId: value.sessionId,
    reason: oneLine(value.reason),
    since: typeof value.since === 'number' ? value.since : 0,
  }
}

// A message the web monitor left in this session's inbox: { text, sentAt }.
export function parseInboxMessage(text: string): string | undefined {
  try {
    const value = JSON.parse(text) as { text?: unknown }
    return typeof value.text === 'string' && value.text.trim() !== '' ? value.text.trim() : undefined
  } catch {
    return undefined
  }
}

export function withAttention(session: MonitoredSession, report: AttentionReport | undefined): MonitoredSession {
  if (report === undefined || session.phase !== 'done') return session
  return { ...session, phase: 'waiting', waitingFor: report.reason, isFlagged: true, since: report.since || session.since }
}

export function totalAgents(sessions: readonly MonitoredSession[]): number {
  return sessions.reduce((sum, session) => sum + session.agentCount, 0)
}

const META_NAME = /\bname:\s*(['"`])(.*?)\1/
const META_TITLE = /\btitle:\s*(['"`])(.*?)\1/g
const JOURNAL_STARTED = /"key":"([^"]*)","agentId":"[^"]*","label":"([^"]*)"(?:,"phase":"([^"]*)")?/
const JOURNAL_RESULT = /"type":"result","key":"([^"]*)"/

/*
 * Reads the workflow scan's output: per running run a `@@run` line (session id, run id), then its
 * script's `meta` block as `@@meta` lines and its journal's started/result entries as `@@j` lines.
 */
export function parseWorkflowScan(output: string): Map<string, WorkflowRun[]> {
  const bySession = new Map<string, WorkflowRun[]>()
  let run: { sessionId: string; runId: string; meta: string[]; started: Map<string, WorkflowAgent>; done: Set<string> } | undefined
  const finish = () => {
    if (run === undefined) return
    const meta = run.meta.join('\n')
    const phasesAt = meta.search(/\bphases\s*:/)
    const phases = phasesAt === -1 ? [] : [...meta.slice(phasesAt).matchAll(META_TITLE)].map(match => oneLine(match[2] ?? ''))
    const done = run.done
    const agents = [...run.started.values()].map(agent => ({ ...agent, isDone: done.has(agent.key) }))
    const entry: WorkflowRun = { runId: run.runId, name: oneLine(META_NAME.exec(meta)?.[2] ?? run.runId), phases, agents }
    bySession.set(run.sessionId, [...(bySession.get(run.sessionId) ?? []), entry])
    run = undefined
  }
  for (const line of output.split('\n')) {
    const [tag, ...rest] = line.split('\t')
    const value = rest.join('\t')
    if (tag === '@@run') {
      finish()
      const [sessionId, runId] = rest
      if (sessionId && runId) run = { sessionId, runId, meta: [], started: new Map(), done: new Set() }
    } else if (run !== undefined && tag === '@@meta') {
      run.meta.push(value)
    } else if (run !== undefined && tag === '@@j') {
      const result = JOURNAL_RESULT.exec(value)
      if (result?.[1] !== undefined) {
        run.done.add(result[1])
        continue
      }
      const started = JOURNAL_STARTED.exec(value)
      if (started?.[1] === undefined || started[2] === undefined) continue
      // A resumed run starts the same step again under a new agent id; the step's key keeps it one row.
      run.started.set(started[1], {
        key: started[1],
        label: oneLine(started[2]),
        isDone: false,
        ...(started[3] !== undefined && started[3] !== '' ? { phase: oneLine(started[3]) } : {}),
      })
    }
  }
  finish()
  return bySession
}

export type PhaseRow = { number: number; title: string; status: TaskStatus; done: number; total: number }

export type WorkflowView = { phases: PhaseRow[]; phasesDone: number; current?: PhaseRow; currentAgents: WorkflowAgent[] }

// A phase is done once a later phase has started; the furthest started phase is the one in progress.
export function workflowView(run: WorkflowRun): WorkflowView {
  const titles = [...run.phases]
  for (const agent of run.agents) {
    if (agent.phase !== undefined && !titles.includes(agent.phase)) titles.push(agent.phase)
  }
  const furthest = titles.reduce((at, title, index) => (run.agents.some(a => a.phase === title) ? index : at), -1)
  const phases = titles.map((title, index): PhaseRow => {
    const inPhase = run.agents.filter(agent => agent.phase === title)
    const done = inPhase.filter(agent => agent.isDone).length
    const status: TaskStatus = index < furthest ? 'completed' : index === furthest ? 'in_progress' : 'pending'
    return { number: index + 1, title, status, done, total: inPhase.length }
  })
  const current = furthest === -1 ? undefined : phases[furthest]
  const currentAgents =
    current === undefined ? run.agents.filter(agent => agent.phase === undefined) : run.agents.filter(a => a.phase === current.title)
  return {
    phases,
    phasesDone: phases.filter(phase => phase.status === 'completed').length,
    ...(current !== undefined ? { current } : {}),
    currentAgents,
  }
}

// Where a session's transcript lives: ~/.claude/projects/<cwd with every other character than a letter
// or digit as '-'>/<id>.jsonl. A very long cwd is shortened differently, so a miss is looked up by id.
export function transcriptPath(home: string, cwd: string, sessionId: string): string {
  return `${home}/.claude/projects/${cwd.replace(/[^A-Za-z0-9]/g, '-')}/${sessionId}.jsonl`
}

// Each text a viewer keeps is clipped to this; it keeps at most TRANSCRIPT_ROWS_MAX rows.
export const TRANSCRIPT_BLOCK_MAX = 2000
export const TRANSCRIPT_ROWS_MAX = 200

// Another session's text as the engine takes it: terminal colour and title sequences go, CRLF turns
// to LF, and any other control character than tab and newline is dropped (the tree is refused otherwise).
// A title sequence goes only when it is terminated on its line, so a stray ESC ] cannot swallow the rest.
export function cleanText(text: string): string {
  return text
    .replace(/\x1b\[[0-?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b\n]*(?:\x07|\x1b\\)/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
}

export function clipText(text: string, max = TRANSCRIPT_BLOCK_MAX): string {
  const clean = cleanText(text)
  return clean.length > max ? `${clean.slice(0, max)}… [${clean.length - max} more characters]` : clean
}

/*
 * The tail's unfinished line. One longer than TRANSCRIPT_LINE_MAX characters is not kept: only its
 * bytes are counted (`skipped`), so the read offset stays right, and it ends as an empty line.
 */
export const TRANSCRIPT_LINE_MAX = 8_388_608
export type LineCarry = { text: string; skipped: number }
export const NO_CARRY: LineCarry = { text: '', skipped: 0 }

function carryOn(carry: LineCarry, text: string, max: number): LineCarry {
  if (carry.skipped > 0) return { text: '', skipped: carry.skipped + utf8Bytes(text) }
  const next = carry.text + text
  return next.length > max ? { text: '', skipped: utf8Bytes(next) } : { text: next, skipped: 0 }
}

/*
 * A piece of the tail's output as whole lines (empty ones kept, so their bytes are counted), their
 * UTF-8 size with each newline, and the unfinished line it ended on. Only the new piece is split, so a
 * long line arriving in many pieces costs its length once.
 */
export function splitLines(
  carry: LineCarry,
  text: string,
  max = TRANSCRIPT_LINE_MAX,
): { lines: string[]; carry: LineCarry; bytes: number } {
  const end = text.lastIndexOf('\n')
  if (end === -1) return { lines: [], carry: carryOn(carry, text, max), bytes: 0 }
  const parts = text.slice(0, end).split('\n')
  const first = carryOn(carry, parts[0] ?? '', max)
  const lines = [first.skipped > 0 ? '' : first.text]
  let bytes = (first.skipped > 0 ? first.skipped : utf8Bytes(first.text)) + 1
  for (const part of parts.slice(1)) {
    lines.push(part.length > max ? '' : part)
    bytes += utf8Bytes(part) + 1
  }
  return { lines, carry: carryOn(NO_CARRY, text.slice(end + 1), max), bytes }
}

/*
 * Where a shown viewer's tail starts. A fresh viewer, a rewritten transcript and one that grew more
 * than `initial` bytes while the viewer was hidden all start `initial` bytes from the end, one byte
 * early, dropping through the first newline: that byte is the newline before a whole line, or part of
 * the line it cuts. Otherwise the tail goes on from the bytes already read.
 */
export function tailStart(
  size: number,
  offset: number,
  rowCount: number,
  initial: number,
): { from: number; skipsPartial: boolean; reset: 'none' | 'rewritten' | 'gap' } {
  const isFresh = rowCount === 0 && offset === 0
  const reset = isFresh ? 'none' : offset > size ? 'rewritten' : size - offset > initial ? 'gap' : 'none'
  if (!isFresh && reset === 'none') return { from: offset, skipsPartial: false, reset }
  const from = Math.max(0, size - initial - 1)
  return { from, skipsPartial: from > 0, reset }
}

/*
 * How many bytes too many utf8Bytes counts for the first text a tail gives, when that tail starts at a
 * byte it chose (not a line's start): a start inside a character leaves up to three continuation bytes,
 * each decoded as its own U+FFFD, one byte read but three counted.
 */
export function strayLeadBytes(text: string): number {
  let count = 0
  while (count < 3 && text.charCodeAt(count) === 0xfffd) count += 1
  return count * 2
}

// The UTF-8 size of a text, so the read offset counts bytes as tail does.
export function utf8Bytes(text: string): number {
  let bytes = 0
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      bytes += 4
      i += 1
    } else bytes += 3
  }
  return bytes
}

// Under a minute '4s'; under an hour '1m 12s'; else '2h 5m'.
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

function firstLine(text: string, max = 80): string {
  const line = (text.split('\n').find(part => part.trim() !== '') ?? '').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

// A tool call as the viewer's row names it: 'Read lib.ts', 'Edited lib.ts', 'Ran pnpm test'; a call
// still going reads in the present tense ('Running pnpm test') until settledLabel turns it.
export function rowLabel(tool: string, input: unknown, isRunning: boolean): string {
  const fields = fieldsOf(input)
  const text = (key: string) => (typeof fields[key] === 'string' ? (fields[key] as string) : '')
  const file = baseName(text('file_path') || text('notebook_path') || text('path'))
  switch (tool) {
    case 'Read':
      return `${isRunning ? 'Reading' : 'Read'} ${file}`
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return `${isRunning ? 'Editing' : 'Edited'} ${file}`
    case 'Write':
      return `${isRunning ? 'Writing' : 'Wrote'} ${file}`
    case 'Bash':
      return `${isRunning ? 'Running' : 'Ran'} ${firstLine(text('command'))}`
    case 'Grep':
    case 'Glob':
      return `${isRunning ? 'Searching' : 'Searched'} ${firstLine(text('pattern'))}`
    case 'WebSearch':
      return `${isRunning ? 'Searching the web for' : 'Searched the web for'} ${firstLine(text('query'))}`
    case 'WebFetch':
      return `${isRunning ? 'Fetching' : 'Fetched'} ${firstLine(text('url'))}`
    case 'Agent':
    case 'Task':
      return `Started agent ${firstLine(text('description') || text('subagent_type'))}`
    case 'SendMessage':
      return `Sent to ${firstLine(text('to') || text('recipient'))}`
    default:
      return `${tool} ${summarizeToolInput(tool, input)}`.trim()
  }
}

const PAST_TENSE: readonly (readonly [string, string])[] = [
  ['Reading ', 'Read '],
  ['Editing ', 'Edited '],
  ['Writing ', 'Wrote '],
  ['Running ', 'Ran '],
  ['Searching the web for ', 'Searched the web for '],
  ['Searching ', 'Searched '],
  ['Fetching ', 'Fetched '],
]

// A finished call's label; a write that made its file reads 'Created'.
export function settledLabel(label: string, created = false): string {
  if (created && (label.startsWith('Writing ') || label.startsWith('Wrote '))) {
    return `Created ${label.slice(label.indexOf(' ') + 1)}`
  }
  const tense = PAST_TENSE.find(([present]) => label.startsWith(present))
  return tense === undefined ? label : `${tense[1]}${label.slice(tense[0].length)}`
}

type PatchHunk = { oldStart: number; newStart: number; lines: string[] }

function toHunk(value: unknown): PatchHunk | undefined {
  const { oldStart, newStart, lines } = fieldsOf(value)
  if (typeof oldStart !== 'number' || typeof newStart !== 'number' || !Array.isArray(lines)) return undefined
  return { oldStart, newStart, lines: lines.filter((line): line is string => typeof line === 'string') }
}

// The '\ No newline at end of file' marker belongs to neither side, so it is left out of both counts.
function hunkText(hunk: PatchHunk): string {
  const oldLines = hunk.lines.filter(line => !line.startsWith('+') && !line.startsWith('\\')).length
  const newLines = hunk.lines.filter(line => !line.startsWith('-') && !line.startsWith('\\')).length
  return [`@@ -${hunk.oldStart},${oldLines} +${hunk.newStart},${newLines} @@`, ...hunk.lines].join('\n')
}

/*
 * An edit's structuredPatch as counts and unified-diff hunks. Whole hunks are kept while they fit in
 * `max`; a first hunk too long alone is cut by lines with its header recounted, so it still parses.
 */
export function patchView(patch: unknown, max = TRANSCRIPT_BLOCK_MAX): { added: number; removed: number; diff?: string } {
  const hunks = (Array.isArray(patch) ? patch : []).map(toHunk).filter((hunk): hunk is PatchHunk => hunk !== undefined)
  const all = hunks.flatMap(hunk => hunk.lines)
  const added = all.filter(line => line.startsWith('+')).length
  const removed = all.filter(line => line.startsWith('-')).length
  const kept: string[] = []
  let size = 0
  for (const hunk of hunks) {
    const text = hunkText(hunk)
    if (size + text.length > max) break
    kept.push(text)
    size += text.length + 1
  }
  const first = hunks[0]
  if (kept.length === 0 && first !== undefined) {
    const lines: string[] = []
    let room = max - 40
    for (const line of first.lines) {
      if (line.length + 1 > room) break
      lines.push(line)
      room -= line.length + 1
    }
    if (lines.length > 0) kept.push(hunkText({ ...first, lines }))
  }
  return { added, removed, ...(kept.length > 0 ? { diff: kept.join('\n') } : {}) }
}

// A request's preview is cut to this, which with a viewer's rows keeps the pane under its tree cap.
export const PREVIEW_LINES_MAX = 200
export const PREVIEW_CHARS_MAX = 20_000
const PREVIEW_LINE_CHARS = 1_000
// Each name in a preview's title (a path, a url, a description, a tool) is cut to this.
const TITLE_PART_MAX = 300
// Past this many cells the changed middle of an edit is shown as all removed, then all added.
const DIFF_CELLS_MAX = 250_000

// What a terminal would act on or hide rather than draw: C0 (but tab and newline), DEL, C1, and the
// zero-width and bidirectional marks.
const HIDDEN_CHAR = /[\x00-\x08\x0b-\x1f\x7f-\x9f​-‏‪-‮⁦-⁩﻿]/
const HIDDEN_CHARS = new RegExp(HIDDEN_CHAR.source, 'g')

/*
 * Text as a preview draws it: CRLF read as LF, and every hidden character shown as a symbol rather
 * than dropped (C0 as its control picture, ESC as ␛, DEL as ␡, the rest as [U+XXXX]), so no part of
 * what would run is left out of what the person approves.
 */
export function showControls(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(HIDDEN_CHARS, char => {
    const code = char.charCodeAt(0)
    if (code < 0x20) return String.fromCharCode(0x2400 + code)
    if (code === 0x7f) return '␡'
    return `[U+${code.toString(16).toUpperCase().padStart(4, '0')}]`
  })
}

function hasHiddenChars(value: unknown): boolean {
  if (typeof value === 'string') return HIDDEN_CHAR.test(value.replace(/\r\n/g, '\n'))
  if (Array.isArray(value)) return value.some(hasHiddenChars)
  if (typeof value === 'object' && value !== null) return Object.entries(value).some(([key, item]) => hasHiddenChars(key) || hasHiddenChars(item))
  return false
}

function textLines(text: string): string[] {
  const lines = showControls(text).split('\n')
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

// The lines of the changed middle, by their longest common subsequence.
function lcsLines(before: readonly string[], after: readonly string[]): string[] {
  const width = after.length + 1
  const lengths = new Uint32Array((before.length + 1) * width)
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      lengths[i * width + j] =
        before[i] === after[j]
          ? (lengths[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(lengths[(i + 1) * width + j] ?? 0, lengths[i * width + j + 1] ?? 0)
    }
  }
  const lines: string[] = []
  let i = 0
  let j = 0
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      lines.push(` ${before[i]}`)
      i += 1
      j += 1
    } else if ((lengths[(i + 1) * width + j] ?? 0) >= (lengths[i * width + j + 1] ?? 0)) {
      lines.push(`-${before[i]}`)
      i += 1
    } else {
      lines.push(`+${after[j]}`)
      j += 1
    }
  }
  return [...lines, ...before.slice(i).map(line => `-${line}`), ...after.slice(j).map(line => `+${line}`)]
}

// Two texts as unified-diff body lines (' ', '-' or '+' and the line), drawn as showControls does.
export function lineDiff(before: string, after: string): string[] {
  const a = before === '' ? [] : textLines(before)
  const b = after === '' ? [] : textLines(after)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1
  const oldMiddle = a.slice(start, a.length - end)
  const newMiddle = b.slice(start, b.length - end)
  const middle =
    oldMiddle.length * newMiddle.length > DIFF_CELLS_MAX
      ? [...oldMiddle.map(line => `-${line}`), ...newMiddle.map(line => `+${line}`)]
      : lcsLines(oldMiddle, newMiddle)
  return [...a.slice(0, start).map(line => ` ${line}`), ...middle, ...a.slice(a.length - end).map(line => ` ${line}`)]
}

// What is left of the preview's line and character budget, and what was cut to keep to it.
type PreviewRoom = { lines: number; chars: number; linesLeftOut: number; isLineClipped: boolean; isTitleClipped: boolean }

function fitLines(lines: readonly string[], room: PreviewRoom): string[] {
  const kept: string[] = []
  for (const [index, line] of lines.entries()) {
    const clipped = line.length > PREVIEW_LINE_CHARS ? `${line.slice(0, PREVIEW_LINE_CHARS)}…` : line
    if (room.lines <= 0 || clipped.length + 1 > room.chars) {
      room.linesLeftOut += lines.length - index
      break
    }
    if (clipped !== line) room.isLineClipped = true
    kept.push(clipped)
    room.lines -= 1
    room.chars -= clipped.length + 1
  }
  return kept
}

// One name in a title: on one line, hidden characters shown, cut to TITLE_PART_MAX.
function titlePart(text: string, room: PreviewRoom): string {
  const line = showControls(text).replace(/\s+/g, ' ').trim()
  if (line.length <= TITLE_PART_MAX) return line
  room.isTitleClipped = true
  return `${line.slice(0, TITLE_PART_MAX)}…`
}

// A title is drawn too, so it is paid for from the same character budget as the code under it.
function titled(title: string, room: PreviewRoom): string {
  room.chars -= title.length + 1
  return title
}

// Diff body lines as one hunk, its header counted from the lines kept, so a cut hunk still parses.
function diffHunk(lines: readonly string[]): string | undefined {
  if (lines.length === 0) return undefined
  const oldLines = lines.filter(line => !line.startsWith('+')).length
  const newLines = lines.filter(line => !line.startsWith('-')).length
  return [`@@ -${oldLines > 0 ? 1 : 0},${oldLines} +${newLines > 0 ? 1 : 0},${newLines} @@`, ...lines].join('\n')
}

/*
 * A changed line that itself starts '--' or '++' becomes '---' or '+++', which the diff drawing may
 * read past as a file header; such a hunk is drawn as plain source, its markers still in place.
 */
function diffBlock(title: string, before: string, after: string, room: PreviewRoom): PreviewBlock {
  const lines = fitLines(lineDiff(before, after), room)
  const diff = diffHunk(lines)
  if (diff === undefined) return { title }
  const isHeaderLike = lines.some(line => line.startsWith('---') || line.startsWith('+++'))
  return isHeaderLike ? { title, code: diff, format: 'source', language: 'diff' } : { title, code: diff, format: 'diff' }
}

function sourceBlock(title: string, source: string, room: PreviewRoom, extra: Partial<PreviewBlock> = {}): PreviewBlock {
  const kept = fitLines(textLines(source), room)
  return kept.length === 0 ? { title, ...extra } : { title, ...extra, code: kept.join('\n'), format: 'source' }
}

function proseBlock(title: string, text: string, room: PreviewRoom): PreviewBlock {
  const kept = fitLines(textLines(text), room)
  return kept.length === 0 ? { title } : { title, text: kept.join('\n') }
}

function lineCount(text: string): number {
  return text === '' ? 0 : textLines(text).length
}

const SHAPED_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Bash', 'WebFetch'])

/*
 * What a permission request shows above its Allow/Deny: an edit as the diff of its strings, a write as
 * its new content, a command, a fetch, or else the input as JSON; any field a shaped preview does not
 * draw follows as JSON, so no argument of the call goes unseen. Hidden characters are shown as
 * symbols, and all of it is cut to PREVIEW_LINES_MAX lines and PREVIEW_CHARS_MAX characters with a line
 * saying what was left out. Undefined for a request that carries no input (one from an older mod).
 */
export function requestPreview(request: Pick<PendingRequest, 'tool' | 'input' | 'inputTruncated'>): RequestPreview | undefined {
  if (request.input === undefined) return undefined
  const room: PreviewRoom = { lines: PREVIEW_LINES_MAX, chars: PREVIEW_CHARS_MAX, linesLeftOut: 0, isLineClipped: false, isTitleClipped: false }
  const fields = fieldsOf(request.input)
  const drawn = new Set<string>()
  const text = (key: string, from: Record<string, unknown> = fields) => {
    if (typeof from[key] !== 'string') return ''
    if (from === fields) drawn.add(key)
    return from[key] as string
  }
  const flag = (key: string) => {
    if (typeof fields[key] !== 'boolean') return false
    drawn.add(key)
    return fields[key] === true
  }
  const part = (value: string) => titlePart(value, room)
  const path = part(text('file_path') || text('notebook_path'))
  const blocks: PreviewBlock[] = []
  // A request cut to a JSON string by capToolInput has no fields left to read.
  const isShaped = typeof request.input === 'object' && request.input !== null
  const tool = isShaped ? request.tool : ''
  switch (tool) {
    case 'Edit':
      blocks.push(
        diffBlock(titled(`Edit ${path}${flag('replace_all') ? ' (every occurrence)' : ''}`, room), text('old_string'), text('new_string'), room),
      )
      break
    case 'MultiEdit': {
      const edits = Array.isArray(fields.edits) ? fields.edits.map(fieldsOf) : []
      if (Array.isArray(fields.edits)) drawn.add('edits')
      blocks.push({ title: titled(`MultiEdit ${path} (${edits.length} edit${edits.length === 1 ? '' : 's'})`, room) })
      edits.forEach((edit, index) =>
        blocks.push(
          diffBlock(
            titled(`Edit ${index + 1} of ${edits.length}${edit.replace_all === true ? ' (every occurrence)' : ''}`, room),
            text('old_string', edit),
            text('new_string', edit),
            room,
          ),
        ),
      )
      break
    }
    case 'Write': {
      const content = text('content')
      const lines = lineCount(content)
      blocks.push(
        sourceBlock(titled(`Write ${path} (${lines} line${lines === 1 ? '' : 's'}, creates or replaces the file)`, room), content, room, {
          ...(path !== '' ? { path } : {}),
          startLine: 1,
        }),
      )
      break
    }
    case 'NotebookEdit': {
      const mode = part(text('edit_mode')) || 'replace'
      const cell = part(text('cell_id'))
      const type = part(text('cell_type'))
      const title = titled(`NotebookEdit ${path} · ${mode}${cell !== '' ? ` cell ${cell}` : ' (new cell)'}${type !== '' ? ` · ${type}` : ''}`, room)
      const source = text('new_source')
      blocks.push(mode === 'delete' ? { title } : sourceBlock(title, source, room, type === 'markdown' ? { language: 'markdown' } : {}))
      break
    }
    case 'Bash': {
      const description = part(text('description'))
      const isUnsandboxed = flag('dangerouslyDisableSandbox')
      const timeout = typeof fields.timeout === 'number' ? fields.timeout : undefined
      if (timeout !== undefined) drawn.add('timeout')
      const notes = [
        ...(flag('run_in_background') ? ['in the background'] : []),
        ...(isUnsandboxed ? ['sandbox DISABLED'] : []),
        ...(timeout !== undefined ? [`timeout ${timeout} ms`] : []),
      ]
      blocks.push(
        sourceBlock(
          titled(`Bash${notes.length > 0 ? ` (${notes.join(', ')})` : ''}${description !== '' ? `: ${description}` : ''}`, room),
          text('command'),
          room,
          { language: 'bash', ...(isUnsandboxed ? { warning: 'Runs outside the sandbox (dangerouslyDisableSandbox)' } : {}) },
        ),
      )
      break
    }
    case 'WebFetch':
      blocks.push(proseBlock(titled(`WebFetch ${part(text('url'))}`, room), text('prompt'), room))
      break
    default: {
      const json = typeof request.input === 'string' ? request.input : JSON.stringify(request.input, null, 2)
      const name = request.tool !== '' ? part(request.tool) : 'Tool input'
      blocks.push(sourceBlock(titled(name, room), json ?? '', room, { language: 'json' }))
    }
  }
  if (SHAPED_TOOLS.has(tool)) {
    const rest = Object.fromEntries(Object.entries(fields).filter(([key]) => !drawn.has(key)))
    if (Object.keys(rest).length > 0) {
      blocks.push(sourceBlock(titled('Other input', room), JSON.stringify(rest, null, 2), room, { language: 'json' }))
    }
  }
  const cut = [
    ...(room.linesLeftOut > 0 ? [`${room.linesLeftOut} more line${room.linesLeftOut === 1 ? '' : 's'} not shown`] : []),
    ...(room.isLineClipped ? [`lines over ${PREVIEW_LINE_CHARS} characters cut`] : []),
    ...(room.isTitleClipped ? [`names over ${TITLE_PART_MAX} characters cut`] : []),
  ]
  const size = blocks.reduce(
    (sum, block) => sum + block.title.length + (block.code?.length ?? 0) + (block.text?.length ?? 0) + (block.warning?.length ?? 0) + 40,
    0,
  )
  return {
    blocks,
    ...(cut.length > 0 ? { cut: `… preview truncated: ${cut.join('; ')}` } : {}),
    isInputTruncated: request.inputTruncated === true,
    hasHiddenChars: hasHiddenChars(request.input),
    size,
  }
}

function blockText(value: unknown): string {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return ''
  return value
    .map(part => {
      const { type, text } = fieldsOf(part)
      if (type === 'text' && typeof text === 'string') return text
      return type === 'image' ? '[image]' : ''
    })
    .filter(part => part !== '')
    .join('\n')
}

const TAG = (name: string) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`)

// A typed prompt's words, a slash command as '/name args'; undefined for text the engine put in the
// conversation (reminders, command output, caveats), which starts with a tag.
export function promptText(text: string): string | undefined {
  const command = TAG('command-name').exec(text)?.[1]?.trim()
  if (command !== undefined && command !== '') {
    const args = TAG('command-args').exec(text)?.[1]?.trim() ?? ''
    return `${command.startsWith('/') ? command : `/${command}`}${args !== '' ? ` ${args}` : ''}`
  }
  const trimmed = text.trim()
  return trimmed === '' || trimmed.startsWith('<') ? undefined : trimmed
}

// A background task's notification as one line: 'Task completed: <summary>'.
function taskNotice(text: string): string | undefined {
  if (!text.includes('<task-notification>')) return undefined
  const status = TAG('status').exec(text)?.[1]?.trim()
  const summary = TAG('summary').exec(text)?.[1]?.trim()
  return `Task ${status || 'update'}${summary ? `: ${firstLine(summary, 200)}` : ''}`
}

// A message another session sent, written before origin carried it: '<cross-session-message from-name="x">'.
function crossSessionMessage(text: string): { from: string; text: string } | undefined {
  const match = /^\s*<cross-session-message\b([^>]*)>([\s\S]*?)<\/cross-session-message>/.exec(text)
  if (match === null) return undefined
  const from = /\bfrom-name="([^"]*)"/.exec(match[1] ?? '')?.[1] ?? 'another session'
  return { from, text: (match[2] ?? '').trim() }
}

// Every text a row draws, cleaned once as the row is made.
function cleanRow(row: TranscriptRow): TranscriptRow {
  switch (row.kind) {
    case 'tool':
      return {
        ...row,
        label: cleanText(row.label),
        ...(row.diff !== undefined ? { diff: cleanText(row.diff) } : {}),
        ...(row.detail !== undefined ? { detail: cleanText(row.detail) } : {}),
      }
    case 'peer':
      return { ...row, from: cleanText(row.from), text: cleanText(row.text) }
    case 'worked':
      return row
    default:
      return { ...row, text: cleanText(row.text) }
  }
}

function upsert(rows: TranscriptRow[], at: Map<string, number>, original: TranscriptRow): void {
  const row = cleanRow(original)
  const index = at.get(row.key)
  if (index !== undefined) rows[index] = row
  else {
    at.set(row.key, rows.length)
    rows.push(row)
  }
}


// A tool_result settles the row its call made, when that row is still kept. The record's toolUseResult
// is that call's own only when the record answers one call.
function settleTool(rows: TranscriptRow[], block: Record<string, unknown>, outcome: Record<string, unknown>): void {
  const id = block.tool_use_id
  if (typeof id !== 'string') return
  const index = rows.findLastIndex(row => row.kind === 'tool' && row.toolUseId === id)
  const row = rows[index]
  if (row === undefined || row.kind !== 'tool') return
  const status: ToolStatus = block.is_error === true ? 'error' : 'done'
  const created = outcome.type === 'create'
  const patch = patchView(outcome.structuredPatch)
  const counts =
    created && typeof outcome.content === 'string'
      ? { added: outcome.content.split('\n').length }
      : patch.added + patch.removed > 0
        ? { added: patch.added, removed: patch.removed }
        : {}
  const error = status === 'error' ? clipText(blockText(block.content).trim()) : ''
  // A settled call can no longer be what a prompt asks about, so its input is let go.
  const { input: _input, inputTruncated: _truncated, startedAt: _startedAt, ...kept } = row
  rows[index] = cleanRow({
    ...kept,
    status,
    label: settledLabel(row.label, created),
    ...counts,
    ...(patch.diff !== undefined ? { diff: patch.diff } : {}),
    ...(error !== '' ? { detail: error } : {}),
  })
}

function userRows(record: Record<string, unknown>, uuid: string): { rows: TranscriptRow[]; results: Record<string, unknown>[] } {
  const origin = fieldsOf(record.origin)
  const message = fieldsOf(record.message)
  const content = message.content
  const rows: TranscriptRow[] = []
  const results: Record<string, unknown>[] = []
  if (origin.kind === 'peer') {
    const from = typeof origin.name === 'string' && origin.name !== '' ? origin.name : 'another session'
    const body = typeof origin.body === 'string' ? origin.body : (crossSessionMessage(blockText(content))?.text ?? '')
    return { rows: [{ kind: 'peer', key: `${uuid}:0`, from, text: clipText(body) }], results }
  }
  const whole = blockText(content)
  if (origin.kind === 'task-notification' || whole.startsWith('<task-notification>')) {
    const notice = taskNotice(whole)
    return { rows: notice === undefined ? [] : [{ kind: 'notice', key: `${uuid}:0`, text: notice }], results }
  }
  const peer = crossSessionMessage(whole)
  if (peer !== undefined) return { rows: [{ kind: 'peer', key: `${uuid}:0`, from: peer.from, text: clipText(peer.text) }], results }
  // A compaction's summary is the engine's words for the model, shown after the compaction notice.
  if (record.isMeta === true || record.isCompactSummary === true || record.isVisibleInTranscriptOnly === true) {
    return { rows, results }
  }
  const isPlugin = origin.kind === 'plugin'
  if (typeof content === 'string') {
    const text = promptText(content)
    if (text !== undefined) rows.push({ kind: 'prompt', key: `${uuid}:0`, text: clipText(text), ...(isPlugin ? { isPlugin } : {}) })
    return { rows, results }
  }
  if (!Array.isArray(content)) return { rows, results }
  const typed = content.map(fieldsOf).filter(block => block.type === 'text' || block.type === 'image')
  if (typed.length > 0) {
    const text = promptText(blockText(typed))
    if (text !== undefined) rows.push({ kind: 'prompt', key: `${uuid}:0`, text: clipText(text), ...(isPlugin ? { isPlugin } : {}) })
  }
  for (const block of content.map(fieldsOf)) if (block.type === 'tool_result') results.push(block)
  return { rows, results }
}

function assistantRows(record: Record<string, unknown>, uuid: string): TranscriptRow[] {
  const message = fieldsOf(record.message)
  if (message.model === '<synthetic>' || !Array.isArray(message.content)) return []
  const at = typeof record.timestamp === 'string' ? Date.parse(record.timestamp) : Number.NaN
  const rows: TranscriptRow[] = []
  message.content.forEach((value, index) => {
    const block = fieldsOf(value)
    const key = `${uuid}:${index}`
    if (block.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '') {
      rows.push({ kind: 'text', key, text: clipText(block.text.trim()) })
    } else if (block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking.trim() !== '') {
      // Transcripts mostly keep a thinking block's signature alone; such a block, like a redacted one,
      // has nothing to open, so it gets no row.
      rows.push({ kind: 'thinking', key, text: clipText(block.thinking.trim()) })
    } else if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
      rows.push({
        kind: 'tool',
        key,
        toolUseId: block.id,
        tool: block.name,
        label: rowLabel(block.name, block.input, true),
        status: 'running',
        detail: summarizeToolInput(block.name, block.input),
        ...capToolInput(block.input),
        ...(Number.isFinite(at) ? { startedAt: at } : {}),
      })
    }
  })
  return rows
}

// A prompt typed while the session was busy: the engine keeps it as a queued_command attachment, which
// no user record repeats.
function queuedRows(record: Record<string, unknown>, uuid: string): TranscriptRow[] {
  const attachment = fieldsOf(record.attachment)
  if (attachment.type !== 'queued_command') return []
  const text = typeof attachment.prompt === 'string' ? attachment.prompt : blockText(attachment.prompt)
  const key = `${uuid}:0`
  const origin = fieldsOf(attachment.origin)
  if (origin.kind === 'peer') {
    const from = typeof origin.name === 'string' && origin.name !== '' ? origin.name : 'another session'
    const body = typeof origin.body === 'string' ? origin.body : (crossSessionMessage(text)?.text ?? text)
    return [{ kind: 'peer', key, from, text: clipText(body) }]
  }
  const peer = crossSessionMessage(text)
  if (peer !== undefined) return [{ kind: 'peer', key, from: peer.from, text: clipText(peer.text) }]
  const prompt = promptText(text)
  return prompt === undefined ? [] : [{ kind: 'prompt', key, text: clipText(prompt), ...(origin.kind === 'plugin' ? { isPlugin: true } : {}) }]
}

function systemRows(record: Record<string, unknown>, uuid: string): TranscriptRow[] {
  const key = `${uuid}:0`
  if (record.subtype === 'turn_duration' && typeof record.durationMs === 'number') {
    return [{ kind: 'worked', key, ms: record.durationMs }]
  }
  if (record.subtype === 'compact_boundary') return [{ kind: 'notice', key, text: 'Conversation compacted' }]
  if (record.subtype === 'informational' && typeof record.content === 'string' && record.content.trim() !== '') {
    const isWarning = record.level === 'warning' || record.level === 'error'
    return [{ kind: 'notice', key, text: clipText(record.content.trim(), 400), ...(isWarning ? { isWarning } : {}) }]
  }
  return []
}

/*
 * Adds a batch of transcript lines to a viewer's rows. Only the main conversation is drawn: a
 * subagent's line (isSidechain), a line that is not JSON and a record type it does not know (the
 * format is the CLI's own and grows) are passed over. A record seen again replaces its rows. Past
 * TRANSCRIPT_ROWS_MAX the oldest rows go, counted in `dropped`.
 */
export function applyTranscriptLines(
  previous: readonly TranscriptRow[],
  lines: readonly string[],
  max = TRANSCRIPT_ROWS_MAX,
): { rows: TranscriptRow[]; dropped: number } {
  const rows = [...previous]
  const at = new Map(rows.map((row, index) => [row.key, index]))
  for (const line of lines) {
    let record: Record<string, unknown>
    try {
      record = fieldsOf(JSON.parse(line))
    } catch {
      continue
    }
    const uuid = record.uuid
    if (typeof uuid !== 'string' || record.isSidechain === true) continue
    if (record.type === 'user') {
      const found = userRows(record, uuid)
      for (const row of found.rows) upsert(rows, at, row)
      const outcome = found.results.length === 1 ? fieldsOf(record.toolUseResult) : {}
      for (const block of found.results) settleTool(rows, block, outcome)
    } else if (record.type === 'assistant') {
      for (const row of assistantRows(record, uuid)) upsert(rows, at, row)
    } else if (record.type === 'system') {
      for (const row of systemRows(record, uuid)) upsert(rows, at, row)
    } else if (record.type === 'attachment') {
      for (const row of queuedRows(record, uuid)) upsert(rows, at, row)
    }
  }
  const dropped = Math.max(0, rows.length - max)
  return { rows: dropped > 0 ? rows.slice(dropped) : rows, dropped }
}

// Calls that are never what a prompt asks about while they run: Agent and Task run their own
// conversation (a prompt raised inside one is the subagent's), and TaskOutput only waits on a task.
const NON_ASKING_TOOLS = new Set(['Agent', 'Task', 'TaskOutput'])

// How long before the session began waiting a call may have started and still be the one asking: its
// prompt shows right after its tool_use is written, give or take its PreToolUse hooks.
export const PENDING_START_SLACK_MS = 30_000

// A call in a few words: the tool and its file's name, or its summarizeToolInput ('Edit icon.svg').
export function callSummary(tool: string, input: unknown): string {
  const fields = fieldsOf(input)
  const file = [fields.file_path, fields.notebook_path].find((value): value is string => typeof value === 'string' && value !== '')
  const line = oneLine(`${tool} ${file !== undefined ? baseName(file) : summarizeToolInput(tool, input)}`)
  return line.length > 80 ? `${line.slice(0, 79)}…` : line
}

type PreviewMaker = (call: { toolUseId: string; tool: string; input: unknown; inputTruncated?: boolean }) => RequestPreview | undefined

/*
 * The main-thread calls a viewer's rows show still running in the current turn (after the last
 * 'worked' row), oldest first, each with its preview as a request card would draw it. The transcript
 * has each call's tool_use before its permission prompt shows, so these are what a waiting session can
 * be asking about; which one, when several run at once, it does not say. NON_ASKING_TOOLS are left out.
 * Given when the wait began (`waitingSince`, ms; 0 unknown), a call that started well before it already
 * passed its permission check, so it is dropped; when every call did, all are kept as unconfirmed.
 * `preview` is passed so a caller can reuse previews it already made.
 */
export function pendingCalls(rows: readonly TranscriptRow[], preview: PreviewMaker = requestPreview, waitingSince = 0): PendingCall[] {
  const turnStart = rows.findLastIndex(row => row.kind === 'worked') + 1
  const running = rows
    .slice(turnStart)
    .filter((row): row is Extract<TranscriptRow, { kind: 'tool' }> => row.kind === 'tool' && row.status === 'running' && !NON_ASKING_TOOLS.has(row.tool))
  const isEarly = (row: { startedAt?: number }) =>
    waitingSince > 0 && row.startedAt !== undefined && row.startedAt < waitingSince - PENDING_START_SLACK_MS
  const fresh = running.filter(row => !isEarly(row))
  const isUnconfirmed = fresh.length === 0
  return (isUnconfirmed ? running : fresh).map(row => {
    const made =
      row.input === undefined
        ? undefined
        : preview({ toolUseId: row.toolUseId, tool: row.tool, input: row.input, ...(row.inputTruncated ? { inputTruncated: true } : {}) })
    return {
      toolUseId: row.toolUseId,
      tool: row.tool,
      summary: callSummary(row.tool, row.input),
      ...(made !== undefined ? { preview: made } : {}),
      ...(isUnconfirmed ? { isUnconfirmed: true as const } : {}),
    }
  })
}

// Whether a cut-off first line of a read is the end of an assistant record (whose calls went unread).
export function isAssistantFragment(text: string): boolean {
  return text.includes('"type":"assistant"')
}

/*
 * pendingCalls for rows read from a transcript's end. When none is found but the read began inside an
 * assistant record (`isStartCut`) and nothing the model wrote, nor a turn's end, follows it, that record
 * may hold the asking call: 'unreadable', not a guess that a subagent or hook asks.
 */
export function pendingFromRows(
  rows: readonly TranscriptRow[],
  isStartCut: boolean,
  preview: PreviewMaker = requestPreview,
  waitingSince = 0,
): PendingCalls {
  const calls = pendingCalls(rows, preview, waitingSince)
  if (calls.length > 0 || !isStartCut) return calls
  const isLater = rows.some(row => row.kind === 'tool' || row.kind === 'text' || row.kind === 'thinking' || row.kind === 'worked')
  return isLater ? calls : 'unreadable'
}

// pendingFromRows for a read of a transcript's last bytes; `isCut` when it began inside the file.
export function pendingFromTail(text: string, isCut: boolean, preview: PreviewMaker = requestPreview, waitingSince = 0): PendingCalls {
  const lines = text.split('\n')
  const { rows } = applyTranscriptLines([], isCut ? lines.slice(1) : lines)
  return pendingFromRows(rows, isCut && isAssistantFragment(lines[0] ?? ''), preview, waitingSince)
}

/*
 * Whether a waiting session waits on a permission prompt. A flagged session's waitingFor is the reason
 * it wrote itself, free text that may mention permission without being a prompt.
 */
export function isPermissionWait(waitingFor: string | undefined, isFlagged = false): boolean {
  return !isFlagged && waitingFor !== undefined && /permission/i.test(waitingFor)
}

/*
 * Pending calls as a card draws them in `budget` characters: previews are kept, newest first, while
 * they fit; an older one past it is drawn as its summary alone (`leftOut` its tool_use id). `size` is
 * what the kept previews cost, which the caller takes from its rows' budget.
 */
export function fitPendingCalls(calls: readonly PendingCall[], budget: number): { calls: PendingCall[]; leftOut: string[]; size: number } {
  const kept: PendingCall[] = []
  let size = 0
  const leftOut: string[] = []
  for (let index = calls.length - 1; index >= 0; index -= 1) {
    const call = calls[index]
    if (call === undefined) continue
    const cost = call.preview?.size ?? 0
    if (call.preview !== undefined && size + cost > budget) {
      const { preview: _preview, ...rest } = call
      kept.unshift(rest)
      leftOut.push(call.toolUseId)
      continue
    }
    size += cost
    kept.unshift(call)
  }
  return { calls: kept, leftOut, size }
}

// The few words a band or row says for a waiting session's pending calls; undefined when none is known.
export function pendingLabel(calls: PendingCalls | undefined): string | undefined {
  if (calls === undefined || calls === 'unreadable') return undefined
  const last = calls[calls.length - 1]
  if (last === undefined) return undefined
  const label = calls.length === 1 ? last.summary : `${last.summary} or ${calls.length - 1} other call${calls.length === 2 ? '' : 's'}`
  return last.isUnconfirmed ? `maybe ${label}` : label
}

// What a row costs the drawing, roughly: its texts and a little for its marks.
function rowSize(row: TranscriptRow): number {
  switch (row.kind) {
    case 'tool':
      return row.label.length + (row.detail?.length ?? 0) + (row.diff?.length ?? 0) + 40
    case 'worked':
      return 40
    case 'peer':
      return row.from.length + row.text.length + 40
    default:
      return row.text.length + 40
  }
}

// What a row costs as drawn: a closed tool row still draws a failed call's error beneath its label.
function drawnSize(row: TranscriptRow, expanded: Readonly<Record<string, true>>): number {
  if (row.kind === 'tool' && expanded[row.key] !== true) {
    return row.label.length + (row.status === 'error' ? (row.detail?.length ?? 0) : 0) + 40
  }
  return row.kind === 'thinking' && expanded[row.key] !== true ? 40 : rowSize(row)
}

/*
 * The rows a viewer draws, in `budget` characters, which keeps its tree well under the engine's
 * 100,000-character cut: the newest that fit, or, while the person reads further up (`pinnedKey`, the
 * row that was first on screen when they scrolled), that row and those after it that fit, so rows
 * arriving below never move what they read. `expanded` rows count what they show open; `hidden` is how
 * many kept rows are left out above, `newer` how many below.
 */
export function windowRows(
  rows: readonly TranscriptRow[],
  budget: number,
  expanded: Readonly<Record<string, true>> = {},
  pinnedKey?: string,
): { shown: TranscriptRow[]; hidden: number; newer: number } {
  const pinned = pinnedKey === undefined ? -1 : rows.findIndex(row => row.key === pinnedKey)
  if (pinned !== -1) {
    let used = 0
    let end = pinned
    for (let index = pinned; index < rows.length; index += 1) {
      const row = rows[index]
      if (row === undefined) continue
      const size = drawnSize(row, expanded)
      if (used + size > budget && end > pinned) break
      used += size
      end = index + 1
    }
    return { shown: rows.slice(pinned, end), hidden: pinned, newer: rows.length - end }
  }
  let used = 0
  let start = rows.length
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]
    if (row === undefined) continue
    const size = drawnSize(row, expanded)
    if (used + size > budget && start < rows.length) break
    used += size
    start = index
  }
  return { shown: rows.slice(start), hidden: start, newer: 0 }
}

// The facts a viewer's header shows, from the session's row in the monitor.
export function viewerHeader(session: MonitoredSession | undefined): ViewerHeader | undefined {
  if (session === undefined) return undefined
  const branch = session.repo == null ? undefined : branchLabel(session.repo)
  return {
    name: session.name,
    phase: session.phase,
    ...(session.waitingFor !== undefined ? { waitingFor: session.waitingFor } : {}),
    ...(session.model !== undefined ? { model: session.model } : {}),
    ...(session.permissionMode !== undefined ? { permissionMode: session.permissionMode } : {}),
    ...(session.repo != null ? { repoLabel: session.repo.label } : {}),
    ...(branch !== undefined ? { branch } : {}),
    startedAt: session.startedAt,
    isSelf: session.isSelf,
    ...(session.phase === 'waiting' ? { waitingSince: session.since } : {}),
    ...(session.isFlagged ? { isFlagged: true as const } : {}),
  }
}
