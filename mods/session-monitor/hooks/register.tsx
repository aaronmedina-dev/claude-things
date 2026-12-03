import { atom, memberOf, read, update } from 'claude-code'
import type { BoxProps, CodeProps, ElementConstructor, EngineInterface, Register, RenderElement, TextProps } from 'claude-code'

import type {
  AgentReport,
  MonitoredSession,
  PendingCall,
  PendingCalls,
  PendingQuestion,
  PendingRequest,
  RemoteAnswer,
  RepoInfo,
  RequestPreview,
  SessionPhase,
  StatusFooter,
  TranscriptRow,
  UsageReading,
  ViewerState,
} from '../types'
import {
  NO_CARRY,
  PREVIEW_CHARS_MAX,
  SPINNER_FRAMES,
  applyTranscriptLines,
  approveMode,
  baseName,
  branchLabel,
  bypassOutcome,
  capToolInput,
  countPhases,
  fallbackNeeds,
  fitPendingCalls,
  formatAge,
  formatDuration,
  formatLimit,
  hostAppOf,
  identityLine,
  isPermissionWait,
  isRepoRecheckDue,
  oneLine,
  openFolderArgv,
  shortPath,
  parentLine,
  groupByRepo,
  groupPhase,
  parseAgentReport,
  parseAttentionReport,
  parseBypassRecord,
  parseCustomTitles,
  parseInboxMessage,
  parseLivePids,
  parseWorkflowScan,
  parsePendingRequest,
  parsePortScan,
  parseQuestions,
  parseRemoteAnswer,
  parseTranscriptScan,
  isAssistantFragment,
  pendingFromRows,
  pendingFromTail,
  pendingLabel,
  pickFreshestLimits,
  pickRemoteAllow,
  requestPreview,
  revParseArgv,
  revParseOutcome,
  sessionIdentity,
  shellCount,
  spinnerGlyph,
  splitLines,
  TRANSCRIPT_LINE_MAX,
  strayLeadBytes,
  tailStart,
  summarizeToolInput,
  taskWindow,
  tasksAfterCreate,
  tasksAfterUpdate,
  tasksFromTodoWrite,
  toSession,
  TRANSCRIPT_ROWS_MAX,
  totalAgents,
  transcriptPath,
  usageReading,
  viewerHeader,
  windowRows,
  withAttention,
  workflowView,
  asksPermission,
} from './lib'
import type { ApproveMode, HostApp, RegistryEntry, RemoteAllow, TranscriptFacts } from './lib'

const PANE = 'session-monitor'
// This plugin's name, as next.origin names the calls it raises.
const PLUGIN = 'session-monitor'
const PANE_BG = '#333333'
const TITLE = 'Sessions'
const POLL_MS = 2000
const REPORT_VERSION = 2
// One timer turns the spinners and, every BLINK_TICKS of it, blinks "need you". Each turn redraws the
// whole pane, so it turns no faster than a reader needs to see that a session is alive.
const TICK_MS = 400
const BLINK_TICKS = 2
const BAND_ICON = '>_'
const MAX_TASKS_SHOWN = 10
const REMOTE_FLAG = 'remote-approve'
// Written by a session whose remote allow never reached this mod's tool.check: { at }.
const BYPASS_FILE = 'remote-approve-bypassed'
const TITLES_REFRESH_MS = 10_000
const TITLES_SCRIPT =
  'home="$1"; shift; for id in "$@"; do for f in "$home"/.claude/projects/*/"$id".jsonl; do ' +
  '[ -f "$f" ] || continue; t=$(grep -F \'"type":"custom-title"\' "$f" | tail -n 1); ' +
  '[ -n "$t" ] && printf \'%s\\t%s\\n\' "$id" "$t"; done; done'
// Per alive session, each workflow run that is still going: its script's meta block and the journal's
// started/result entries (result text left out). A run counts as over once its record exists, except a
// killed record older than the journal: that run was resumed under the same id and is going again.
const WORKFLOWS_SCRIPT =
  'home="$1"; shift; for id in "$@"; do for d in "$home"/.claude/projects/*/"$id"/subagents/workflows/wf_*/; do ' +
  '[ -f "$d/journal.jsonl" ] || continue; run=$(basename "$d"); base="${d%/subagents/workflows/*}"; ' +
  'rec="$base/workflows/$run.json"; if [ -f "$rec" ]; then ' +
  'grep -qE \'"workflowName":"[^"]*","status":"killed"\' "$rec" && [ "$d/journal.jsonl" -nt "$rec" ] || continue; fi; ' +
  'printf \'@@run\t%s\t%s\n\' "$id" "$run"; ' +
  'for s in "$base"/workflows/scripts/*-"$run".js; do [ -f "$s" ] && sed -n \'/export const meta/,/^}/p\' "$s" | sed \'s/^/@@meta\t/\'; done; ' +
  'grep -oE \'"type":"(started","key":"[^"]*","agentId":"[^"]*","label":"[^"]*"(,"phase":"[^"]*")?|result","key":"[^"]*")\' "$d/journal.jsonl" | sed \'s/^/@@j\t/\'; ' +
  'done; done'
// Per session id, its transcript's size, and the last model and permission-mode record its tail names:
// the model for sessions whose own report does not say it (no mod, or an older one), the mode for all.
const TRANSCRIPT_SCRIPT =
  'home="$1"; shift; for id in "$@"; do for f in "$home"/.claude/projects/*/"$id".jsonl; do [ -f "$f" ] || continue; ' +
  's=$(wc -c < "$f"); t=$(tail -c 262144 "$f"); ' +
  'm=$(printf \'%s\\n\' "$t" | grep -o \'"message":{"model":"[^"]*"\' | grep -v \'<synthetic>\' | tail -n 1); ' +
  'p=$(printf \'%s\\n\' "$t" | grep -o \'"type":"permission-mode","permissionMode":"[^"]*"\' | tail -n 1); ' +
  'printf \'@@m\\t%s\\t%s\\t%s\\t%s\\t%s\\n\' "$id" $s "$f" "$m" "$p"; done; done'
// A transcript that grew is read again at most this often; one not found yet (a session before its first
// prompt) is looked for again at most this often.
const MODEL_RECHECK_MS = 10_000
const MISSING_RECHECK_MS = 30_000
// A folder outside git, a repository with no commit yet, or one git refused is asked again this often.
const REPO_RECHECK_MS = 60_000
// Opt-in (showPorts): every process's parent, then every listening TCP socket, so ports held by anything
// a session started count too. Runs at most every PORTS_REFRESH_MS, never on the poll itself.
// `@@lsof` says lsof was found, so a host whose PATH leaves it out shows no count rather than zero.
const PORTS_SCRIPT =
  'PATH="$PATH:/usr/sbin:/usr/bin"; ps -A -o pid=,ppid= | sed \'s/^/@@ps /\'; ' +
  'command -v lsof >/dev/null 2>&1 || exit 0; echo @@lsof; lsof -nP -iTCP -sTCP:LISTEN -F pn 2>/dev/null | sed \'s/^/@@l /\''
const PORTS_REFRESH_MS = 30_000
// A rate-limit window shows its reset countdown in the band only from this much used.
const BAND_RESET_FROM = 80
const AGENT_COLOR = '#14B8A6'
const MODEL_COLOR = '#C792EA'
const BRANCH_COLOR = '#82AAFF'
const SELF_BADGE_TEXT = '#1E1E1E'
const FAINT_TEXT = '#5A5A5A'
const ITERM_FOCUS = [
  'on run argv',
  'set target to item 1 of argv',
  'tell application "iTerm2"',
  'repeat with w in windows',
  'repeat with t in tabs of w',
  'repeat with s in sessions of t',
  'if tty of s is target then',
  'select w',
  'tell t to select',
  'tell s to select',
  'activate',
  'return "focused"',
  'end if',
  'end repeat',
  'end repeat',
  'end repeat',
  'end tell',
  'return "notfound"',
  'end run',
]
const TERMINAL_FOCUS = [
  'on run argv',
  'set target to item 1 of argv',
  'tell application "Terminal"',
  'repeat with w in windows',
  'repeat with t in tabs of w',
  'if tty of t is target then',
  'set selected of t to true',
  'set frontmost of w to true',
  'activate',
  'return "focused"',
  'end if',
  'end repeat',
  'end repeat',
  'end tell',
  'return "notfound"',
  'end run',
]
const VSCODE_RAISE = [
  'on run argv',
  'set folder to item 1 of argv',
  'tell application "Visual Studio Code" to activate',
  'tell application "System Events" to tell process "Code"',
  'set matches to (windows whose name contains folder)',
  'if (count of matches) is 0 then return "app"',
  'perform action "AXRaise" of item 1 of matches',
  'end tell',
  'return "focused"',
  'end run',
]
// Transcript viewers: one pane per session, 'sv-' and its id. A viewer opened afresh reads the last
// VIEWER_INITIAL_BYTES of the transcript, then follows it; it draws the newest rows that fit in
// VIEWER_BUDGET characters of text.
const VIEWER_PREFIX = 'sv-'
// Panes ask to dock as wide as the terminal; the engine gives what the layout spares, and a width the
// person dragged the dock to wins. Until /session-monitor has measured the terminal, this.
const FALLBACK_COLUMNS = 400
const VIEWER_INITIAL_BYTES = 524_288
const VIEWER_BUDGET = 60_000
// A transcript not found where its cwd says, or a tail that ended by itself, is tried again after this.
const VIEWER_RETRY_MS = 30_000
const LOCATE_SCRIPT = 'for f in "$1"/.claude/projects/*/"$2".jsonl; do [ -f "$f" ] && printf \'%s\\n\' "$f" && exit 0; done; exit 1'
const EMPTY_VIEWER: ViewerState = {
  sessionId: '',
  offset: 0,
  rows: [],
  hiddenRows: 0,
  isFollowing: true,
  expanded: {},
  status: 'opening',
  draftRound: 0,
}
// A waiting session with no request file: what of its transcript's end is read to find the calls it
// may be asking about, and how much room their previews may take on a card.
const PENDING_READ_BYTES = 524_288
// Read instead when the first read began inside the record that may hold the asking call.
const PENDING_READ_MAX_BYTES = TRANSCRIPT_LINE_MAX
const PENDING_PREVIEW_BUDGET = 2 * PREVIEW_CHARS_MAX
const MAX_WAIT_MS = 10 * 60 * 1000
const WAIT_SCRIPT =
  'i=0; while [ $i -lt 20 ]; do if [ -f "$1" ]; then cat "$1"; rm -f "$1"; exit 0; fi; sleep 0.25; i=$((i+1)); done; exit 1'

const sessions = atom({ plugin: 'session-monitor', key: 'sessions' } as const, [])
const checkedAt = atom({ plugin: 'session-monitor', key: 'checkedAt' } as const, 0)
const requests = atom({ plugin: 'session-monitor', key: 'requests' } as const, [])
const isRemoteApprove = atom({ plugin: 'session-monitor', key: 'isRemoteApprove' } as const, false)
const bypassedAt = atom({ plugin: 'session-monitor', key: 'bypassedAt' } as const, 0)
const selected = atom({ plugin: 'session-monitor', key: 'selected' } as const, null)
const draftRound = atom({ plugin: 'session-monitor', key: 'draftRound' } as const, 0)
const picks = atom({ plugin: 'session-monitor', key: 'picks' } as const, {})
const tasks = atom({ plugin: 'session-monitor', key: 'tasks' } as const, [])
const agentProgress = atom({ plugin: 'session-monitor', key: 'agentProgress' } as const, {})
const isBlinkOn = atom({ plugin: 'session-monitor', key: 'isBlinkOn' } as const, true)
const spinnerFrame = atom({ plugin: 'session-monitor', key: 'spinnerFrame' } as const, 0)
const footer = atom({ plugin: 'session-monitor', key: 'footer' } as const, { limits: [], shells: 0 } as StatusFooter)
const viewer = atom({ plugin: 'session-monitor', key: 'viewer' } as const, EMPTY_VIEWER)
const pendingCallsAtom = atom({ plugin: 'session-monitor', key: 'pendingCalls' } as const, {})

// As of the last poll: sessions waiting on the person, sessions working, and whether the pane is the one
// shown. The tick reads them to know whether to blink or turn the spinners.
let waitingCount = 0
let workingCount = 0
let isPaneShown = false
let tickCount = 0

// The terminal's width as /session-monitor last measured it. No drawing measures it: a viewport's columns are
// the conversation's, the 24 a full-width dock leaves it, and a viewer asking for those opened that narrow.
let terminalColumns: number | undefined

function fullWidth(): number {
  return terminalColumns !== undefined && terminalColumns > 0 ? terminalColumns : FALLBACK_COLUMNS
}

// Flips the band's "need you" while any session waits; settles it back on (one write) when none do.
async function blink($: EngineInterface): Promise<void> {
  if (waitingCount > 0) await update($, isBlinkOn, on => !on)
  else if (!(await read($, isBlinkOn))) await update($, isBlinkOn, () => true)
}

// Each frame redraws the pane, so the spinners turn only while one is in the pane on screen.
async function tick($: EngineInterface): Promise<void> {
  tickCount = (tickCount + 1) % BLINK_TICKS
  if (tickCount === 0) await blink($)
  if (workingCount > 0 && isPaneShown) await update($, spinnerFrame, frame => (frame + 1) % SPINNER_FRAMES)
}

const PHASE_STYLE: Record<SessionPhase, { glyph: string; color: string; label: string }> = {
  waiting: { glyph: '●', color: 'yellow', label: 'needs you' },
  working: { glyph: '◐', color: 'blue', label: 'working' },
  done: { glyph: '✓', color: 'green', label: 'done' },
}

let isPolling = false
let lastPublished = ''
let titles = new Map<string, string>()
let titlesAt = 0
let titlesChecked = new Set<string>()
// The calls the person allowed from the monitor, each while it is being run again.
const remoteAllows = new Set<RemoteAllow>()
// Told apart requests made in the same millisecond (the main loop's and a subagent's share a session id).
let requestSeq = 0
// Requests answered here; the poll leaves them out until their files go, so a request whose tool is
// still running does not come back with its buttons.
const answered = new Set<string>()
// As of the last poll (or this session's own toggle): whether remote approve is on. A tool call reads
// it rather than the file, so it waits on nothing while it is off; a toggle made in another session
// reaches this one at its next poll.
let isRemoteOn = false
// The remoteApprove option, set at load. Off, this mod has no tool.check hook and never asks for an allow.
let isRemoteApproveEnabled = false
// Each pending request's preview, made once; let go when the request leaves the list.
const previews = new Map<string, RequestPreview>()
// Each running call's preview, made once by its tool_use id; let go wholesale once it holds many.
const callPreviews = new Map<string, RequestPreview | undefined>()
const CALL_PREVIEWS_MAX = 64
// The last read of an expanded waiting session's transcript, by session id, kept while its file does
// not grow; let go once the session stops waiting, its row collapses or a live viewer has its rows.
const pendingReads = new Map<string, { path: string; size: number; since: number; calls: PendingCalls }>()
let isRefreshingPending = false
let isPendingRefreshDue = false

// HOME does not change in a session; read once.
let homeDir: string | undefined

// What this session reports about itself beside its agents and tasks, read from the engine at each poll.
// No classic hook feeds it: a policy plugin above answers classic events itself,
// so such a hook never runs and the engine says so in the transcript.
let selfCwd: string | undefined
let selfRoot: string | undefined
// Set by session.measure, after a turn: the readings this session publishes.
let usage: UsageReading | undefined
// The engine's last reading before this session measured, shown here only: it may be hours old.
let seedUsage: UsageReading | undefined
// undefined: not looked up yet, or git could not run; null: the cwd is not in a repository.
let repo: RepoInfo | null | undefined
let repoCwd: string | undefined
let headStamp: string | undefined
// For a cwd outside git, whether it had a .git when asked; git runs again once that changes.
let repoHasDotGit: boolean | undefined
// When git last ran here, for the rechecks of isRepoRecheckDue.
let repoCheckedAt = 0

// The fallback scan's findings, kept until a transcript grows, a HEAD changes or a recheck is due.
type TranscriptEntry = Partial<TranscriptFacts> & { size: number; checkedAt: number }
// info undefined: git could not answer (it hung, failed, or refused the folder); asked again later.
type FolderEntry = { info: RepoInfo | null | undefined; headStamp?: string; hasDotGit?: boolean; checkedAt: number }
const transcriptCache = new Map<string, TranscriptEntry>()
const folderCache = new Map<string, FolderEntry>()
// When the transcript scan last failed; it is not tried again for a while.
let transcriptFailedAt = 0
let isScanningFallback = false

// The opt-in port count: set from the userConfig at load, refreshed in the background.
let isShowingPorts = false
let ports: number | undefined
let portsAt = 0
let isScanningPorts = false

// The one tail child per shown viewer, by pane id. Leaving its loop kills it, so a viewer hidden or
// closed ends it; a viewer shown again starts another from the offset it reached.
type Tail = { stream: ReturnType<EngineInterface['process']['spawn']>; isStopping: boolean }
const tails = new Map<string, Tail>()
const startingTails = new Set<string>()
// When a viewer last failed to find its transcript or lost its tail, so a shown viewer is not retried
// on every poll.
const tailFailedAt = new Map<string, number>()
// How many times each viewer has been closed, so work begun before a close does not write into it after.
const closes = new Map<string, number>()

async function homeOf($: EngineInterface): Promise<string | undefined> {
  if (homeDir === undefined) homeDir = await $.env.get('HOME')
  return homeDir
}

async function monitorDir($: EngineInterface): Promise<string | undefined> {
  const home = await homeOf($)
  return home === undefined ? undefined : `${home}/.claude/session-monitor`
}

async function readJsonFiles<T>(
  $: EngineInterface,
  dir: string,
  parse: (text: string) => T | undefined,
): Promise<T[]> {
  if (!(await $.fs.exists(dir))) return []
  const entries = (await $.fs.list(dir)).filter(
    entry => entry.kind === 'file' && entry.name.endsWith('.json'),
  )
  const found: T[] = []
  for (const entry of entries) {
    try {
      const value = parse(await $.fs.read(`${dir}/${entry.name}`))
      if (value !== undefined) found.push(value)
    } catch {
      // A file mid-write or removed between list and read is skipped this round.
    }
  }
  return found
}

// The live sessions, and the usage readings their reports carry (rate limits are the account's).
type Scan = { list: MonitoredSession[]; readings: UsageReading[] }

async function scan($: EngineInterface): Promise<Scan> {
  const home = await homeOf($)
  if (home === undefined) return { list: [], readings: [] }
  const selfId = await $.session.id()
  const found = await readJsonFiles($, `${home}/.claude/sessions`, text =>
    toSession(JSON.parse(text) as RegistryEntry, selfId),
  )
  if (found.length === 0) return { list: [], readings: [] }

  const ps = await $.process.run(['ps', '-o', 'pid=', '-p', found.map(s => s.pid).join(',')], {
    timeoutMs: 5000,
  })
  const live = parseLivePids(ps.stdout)

  const alive = found.filter(session => live.has(session.pid))
  const isNewSession = alive.some(session => !titlesChecked.has(session.sessionId))
  if (isNewSession || Date.now() - titlesAt > TITLES_REFRESH_MS) {
    const run = await $.process.run(['/bin/sh', '-c', TITLES_SCRIPT, 'sh', home, ...alive.map(s => s.sessionId)], {
      timeoutMs: 10000,
    })
    titles = parseCustomTitles(run.stdout)
    titlesAt = Date.now()
    titlesChecked = new Set(alive.map(session => session.sessionId))
  }

  const dir = await monitorDir($)
  const reports = dir === undefined ? [] : await readJsonFiles($, `${dir}/agents`, parseAgentReport)
  const byId = new Map(reports.map(report => [report.sessionId, report]))
  const scanned = await $.process.run(['/bin/sh', '-c', WORKFLOWS_SCRIPT, 'sh', home, ...alive.map(s => s.sessionId)], {
    timeoutMs: 10000,
  })
  const workflows = parseWorkflowScan(scanned.stdout)
  const flags = dir === undefined ? [] : await readJsonFiles($, `${dir}/attention`, parseAttentionReport)
  const attention = new Map(flags.map(flag => [flag.sessionId, flag]))
  // In the background: a folder whose git hangs (a stalled network mount) never holds up the poll.
  void refreshFallback($, home, alive, byId)

  const readings = alive.flatMap(session => byId.get(session.sessionId)?.usage ?? [])
  const list = alive.map(session =>
    withAttention(
      {
        ...session,
        ...sessionIdentity(
          byId.get(session.sessionId),
          transcriptCache.get(session.sessionId),
          folderCache.get(folderOf(session, byId.get(session.sessionId)))?.info,
        ),
        name: titles.get(session.sessionId) ?? session.name,
        agentCount:
          (byId.get(session.sessionId)?.running ?? 0) +
          (workflows.get(session.sessionId) ?? []).reduce((sum, run) => sum + run.agents.filter(a => !a.isDone).length, 0),
        tasks: byId.get(session.sessionId)?.tasks ?? [],
        agents: byId.get(session.sessionId)?.agents ?? [],
        workflows: workflows.get(session.sessionId) ?? [],
      },
      attention.get(session.sessionId),
    ),
  )
  return { list, readings }
}

// The folder a session is in now: its report's, which follows a cd, else the registry's start folder.
function folderOf(session: MonitoredSession, report: AgentReport | undefined): string {
  return sessionIdentity(report, undefined, undefined).cwd ?? session.cwd
}

// Counts listening ports in the background so a slow lsof never holds up the poll; a failed scan keeps
// the last count and is tried again after the same wait, and a host without lsof shows no count.
async function refreshPorts($: EngineInterface, pids: readonly number[]): Promise<void> {
  if (isScanningPorts || Date.now() - portsAt < PORTS_REFRESH_MS) return
  isScanningPorts = true
  portsAt = Date.now()
  try {
    const run = await $.process.run(['/bin/sh', '-c', PORTS_SCRIPT], { timeoutMs: 10000 })
    ports = parsePortScan(run.stdout, pids)
  } catch {
    // lsof hanging: the footer keeps the last count.
  } finally {
    isScanningPorts = false
  }
}

/*
 * What the footer shows. Before this session measures, the engine's own last reading stands in for it
 * here, dated from the session's start, since it can be that old: any measured reading beats it, and
 * it is never published for other sessions to take as current.
 */
async function footerNow($: EngineInterface, list: readonly MonitoredSession[], readings: readonly UsageReading[]): Promise<StatusFooter> {
  const live = await $.session.usage().catch(() => undefined)
  if (usage === undefined && seedUsage === undefined && live !== undefined && live.rateLimits.length > 0) {
    seedUsage = usageReading(live.rateLimits, live.context.percent, live.startedAt)
  }
  const own = usage ?? seedUsage
  const contextPercent = live?.context.percent ?? own?.contextPercent
  const now = Date.now()
  return {
    limits: pickFreshestLimits([...readings, own], now),
    ...(contextPercent !== undefined ? { contextPercent } : {}),
    shells: shellCount(list),
    ...(isShowingPorts && ports !== undefined ? { ports } : {}),
  }
}

/*
 * What git's answer about a worktree hangs on: HEAD's time (a checkout rewrites it) and, in a reftable
 * repository, whose HEAD is a fixed stub, its table list's.
 */
async function headStampOf($: EngineInterface, info: RepoInfo): Promise<string | undefined> {
  const head = (await $.fs.stat(`${info.gitDir}/HEAD`).catch(() => undefined))?.mtimeMs
  if (head === undefined) return undefined
  const tables = (await $.fs.stat(`${info.key}/reftable/tables.list`).catch(() => undefined))?.mtimeMs
  return `${head}:${tables ?? ''}`
}

// Asks git about one folder, bounded on its own, so a folder that hangs costs only its own answer.
async function askGit($: EngineInterface, cwd: string): Promise<RepoInfo | null | undefined> {
  try {
    const run = await $.process.run(revParseArgv(cwd), { timeoutMs: 5000 })
    return revParseOutcome(run.stdout, run.exitCode, run.stderr)
  } catch {
    return undefined
  }
}

/*
 * Finds the model and permission mode of each session in its transcript, and the repository of sessions
 * whose report does not give it. A run stats each known transcript (once its recheck is due) and each
 * known repository's HEAD; one shell then reads only transcripts that are new or grew, and git runs per
 * folder only for what is new, changed or due again. It runs beside the poll, one at a time.
 */
async function refreshFallback(
  $: EngineInterface,
  home: string,
  alive: readonly MonitoredSession[],
  reports: ReadonlyMap<string, AgentReport>,
): Promise<void> {
  if (isScanningFallback) return
  isScanningFallback = true
  try {
    const now = Date.now()
    const ids: string[] = []
    const folders = new Map<string, string | undefined>()
    const wanted = new Set<string>()
    for (const session of alive) {
      const cached = transcriptCache.get(session.sessionId)
      const isDue =
        cached !== undefined &&
        now - cached.checkedAt >= (cached.path === undefined ? MISSING_RECHECK_MS : MODEL_RECHECK_MS)
      if (
        cached === undefined ||
        (isDue &&
          (cached.path === undefined ||
            (await $.fs.stat(cached.path).catch(() => undefined))?.size !== cached.size))
      ) {
        ids.push(session.sessionId)
      }
      const report = reports.get(session.sessionId)
      const cwd = folderOf(session, report)
      if (fallbackNeeds(report).repo && !wanted.has(cwd)) {
        wanted.add(cwd)
        const folder = folderCache.get(cwd)
        if (folder === undefined || isRepoRecheckDue(folder.info, folder.checkedAt, now, folder.info === undefined ? MISSING_RECHECK_MS : REPO_RECHECK_MS)) {
          folders.set(cwd, undefined)
        } else if (folder.info === null) {
          if ((await $.fs.exists(`${cwd}/.git`).catch(() => false)) !== folder.hasDotGit) folders.set(cwd, undefined)
        } else if (folder.info !== undefined) {
          const stamp = await headStampOf($, folder.info)
          if (stamp !== folder.headStamp) folders.set(cwd, stamp)
        }
      }
    }
    const aliveIds = new Set(alive.map(session => session.sessionId))
    for (const id of transcriptCache.keys()) if (!aliveIds.has(id)) transcriptCache.delete(id)
    for (const cwd of folderCache.keys()) if (!wanted.has(cwd)) folderCache.delete(cwd)

    if (ids.length > 0 && now - transcriptFailedAt >= MISSING_RECHECK_MS) {
      const found = await $.process
        .run(['/bin/sh', '-c', TRANSCRIPT_SCRIPT, 'sh', home, ...ids], { timeoutMs: 10000 })
        .then(run => (run.exitCode === 0 ? parseTranscriptScan(run.stdout) : undefined))
        .catch(() => undefined)
      // A failed scan keeps what was known.
      if (found === undefined) transcriptFailedAt = now
      else {
        for (const id of ids) {
          const hit = found.get(id)
          const before = transcriptCache.get(id)
          // A tail with no model or mode line (one long tool result) keeps what was found before.
          const model = hit?.model ?? before?.model
          const mode = hit?.mode ?? before?.mode
          transcriptCache.set(id, {
            ...(hit !== undefined ? { path: hit.path } : {}),
            size: hit?.size ?? 0,
            ...(model !== undefined ? { model } : {}),
            ...(mode !== undefined ? { mode } : {}),
            checkedAt: now,
          })
        }
      }
    }

    for (const [cwd, stampBefore] of folders) {
      const previous = folderCache.get(cwd)
      const info = await askGit($, cwd)
      // As in refreshRepo: HEAD's stamp from before git ran when it is the same repository.
      const stamp =
        info == null
          ? undefined
          : info.gitDir === previous?.info?.gitDir && stampBefore !== undefined
            ? stampBefore
            : await headStampOf($, info)
      const hasDotGit = info === null ? await $.fs.exists(`${cwd}/.git`).catch(() => false) : undefined
      folderCache.set(cwd, {
        info,
        ...(stamp !== undefined ? { headStamp: stamp } : {}),
        ...(hasDotGit !== undefined ? { hasDotGit } : {}),
        checkedAt: Date.now(),
      })
    }
  } finally {
    isScanningFallback = false
  }
}

/*
 * git runs when the cwd changes, a checkout rewrites HEAD, a .git appears in or leaves a cwd outside
 * git (git init, a clone into it), or once REPO_RECHECK_MS has passed for a cwd outside git or a
 * repository with no commit (MISSING_RECHECK_MS after git failed); otherwise a poll costs a stat or two.
 */
async function refreshRepo($: EngineInterface, cwd: string): Promise<void> {
  let stampBefore: string | undefined
  if (cwd === repoCwd) {
    const now = Date.now()
    const every = repo === undefined ? MISSING_RECHECK_MS : REPO_RECHECK_MS
    if (!isRepoRecheckDue(repo, repoCheckedAt, now, every)) {
      if (repo === undefined) return
      if (repo === null) {
        if ((await $.fs.exists(`${cwd}/.git`).catch(() => false)) === repoHasDotGit) return
      } else {
        stampBefore = await headStampOf($, repo)
        if (stampBefore === headStamp) return
      }
    }
  }
  const previousGitDir = repo?.gitDir
  repoCwd = cwd
  repo = await askGit($, cwd)
  repoCheckedAt = Date.now()
  repoHasDotGit = repo === null ? await $.fs.exists(`${cwd}/.git`).catch(() => false) : undefined
  // The stamp taken before git ran, when it is the same HEAD, so a checkout during the call is seen next poll.
  headStamp =
    repo == null
      ? undefined
      : repo.gitDir === previousGitDir && stampBefore !== undefined
        ? stampBefore
        : await headStampOf($, repo)
}

async function publishActivity($: EngineInterface): Promise<void> {
  const dir = await monitorDir($)
  if (dir === undefined) return
  const running = (await $.agent.list()).filter(agent => agent.status === 'running')
  const now = Date.now()
  const progress = await update($, agentProgress, all =>
    Object.fromEntries(running.map(agent => [agent.id, all[agent.id] ?? { toolUses: 0, startedAt: now }])),
  )
  const agents = running.map(agent => ({
    id: agent.id,
    description: agent.description,
    type: agent.type,
    ...(progress[agent.id] ?? { toolUses: 0, startedAt: now }),
  }))
  const sessionId = await $.session.id()
  const model = await $.session.model().catch(() => undefined)
  const body = {
    sessionId,
    running: running.length,
    tasks: await read($, tasks),
    agents,
    modVersion: REPORT_VERSION,
    ...(model !== undefined && model !== '' ? { model } : {}),
    ...(selfCwd !== undefined ? { cwd: selfCwd } : {}),
    ...(selfRoot !== undefined ? { root: selfRoot } : {}),
    ...(repo !== undefined ? { repo } : {}),
    ...(usage !== undefined ? { usage } : {}),
  }
  const text = JSON.stringify(body)
  if (text === lastPublished) return
  const report: AgentReport = { ...body, updatedAt: now }
  await $.fs.write(`${dir}/agents/${sessionId}.json`, JSON.stringify(report))
  lastPublished = text
}

async function noteAgentTool($: EngineInterface, agentId: string, tool: string, input: unknown): Promise<void> {
  const lastActivity = `${tool} ${summarizeToolInput(tool, input)}`.trim()
  await update($, agentProgress, all => {
    const current = all[agentId] ?? { toolUses: 0, startedAt: Date.now() }
    return { ...all, [agentId]: { ...current, toolUses: current.toolUses + 1, lastActivity } }
  })
}

// Messages typed into the web monitor land in this session's inbox; each is removed before it is
// submitted, so a slow submit never delivers the same message twice. They go in as the person's own
// words and wait for the session to be idle, as a typed prompt does.
async function deliverInbox($: EngineInterface): Promise<void> {
  const dir = await monitorDir($)
  if (dir === undefined) return
  const inbox = `${dir}/inbox/${await $.session.id()}`
  if (!(await $.fs.exists(inbox))) return
  const files = (await $.fs.list(inbox))
    .filter(entry => entry.kind === 'file' && entry.name.endsWith('.json'))
    .map(entry => entry.name)
    .sort()
  for (const name of files) {
    const path = `${inbox}/${name}`
    const text = parseInboxMessage(await $.fs.read(path).catch(() => ''))
    await $.process.run(['rm', '-f', path])
    if (text !== undefined) void $.prompt.submit({ text, asUser: true })
  }
}

async function poll($: EngineInterface): Promise<void> {
  if (isPolling) return
  isPolling = true
  try {
    await deliverInbox($)
    // Read each poll: a timer reads the session's live directory, and a cd or /cd may have moved it.
    selfCwd = await $.session.cwd()
    selfRoot = await $.session.root()
    await refreshRepo($, selfCwd)
    await publishActivity($)
    const { list: next, readings } = await scan($)
    isPaneShown = (await $.ui.panes().catch(() => [])).some(pane => pane.id === PANE && pane.isShown)
    // The count is drawn only in the pane, so the system-wide scan waits while it is not shown, and an
    // old count is let go rather than shown as current when the pane comes back.
    if (isShowingPorts && isPaneShown) void refreshPorts($, next.map(session => session.pid))
    else if (!isScanningPorts) {
      ports = undefined
      portsAt = 0
    }
    const dir = await monitorDir($)
    const files = dir === undefined ? [] : await readJsonFiles($, `${dir}/requests`, parsePendingRequest)
    for (const id of answered) if (!files.some(request => request.requestId === id)) answered.delete(id)
    const pending = files.filter(request => !answered.has(request.requestId))
    for (const id of previews.keys()) if (!pending.some(request => request.requestId === id)) previews.delete(id)
    const isOn = isRemoteApproveEnabled && dir !== undefined && (await $.fs.exists(`${dir}/${REMOTE_FLAG}`))
    isRemoteOn = isOn
    const bypass =
      isRemoteApproveEnabled && dir !== undefined && (await $.fs.exists(`${dir}/${BYPASS_FILE}`))
        ? parseBypassRecord(await $.fs.read(`${dir}/${BYPASS_FILE}`).catch(() => ''))
        : undefined

    const previous = await read($, sessions)
    const before = new Map(previous.map(s => [s.sessionId, s.phase]))
    for (const session of next) {
      const was = before.get(session.sessionId)
      if (session.phase === 'waiting' && was !== undefined && was !== 'waiting' && !session.isSelf) {
        $.ui.toast(`${session.name} needs you${session.waitingFor ? ` (${session.waitingFor})` : ''}`)
      }
    }

    const counts = countPhases(next)
    waitingCount = counts.waiting
    workingCount = counts.working
    const status = await footerNow($, next, readings)
    await update($, sessions, () => next)
    await update($, requests, () => pending)
    await update($, isRemoteApprove, () => isOn)
    await update($, bypassedAt, () => bypass ?? 0)
    await update($, footer, () => status)
    await update($, checkedAt, () => Date.now())
    // Read again for each: a viewer opened or closed during the writes above is seen as it now is.
    await syncViewers($, await $.ui.panes().catch(() => []), next, pending)
    await syncTails($, await $.ui.panes().catch(() => []))
    await refreshPendingCalls($)
  } catch {
    // ps or the file system failing once leaves the last good list in place.
  } finally {
    isPolling = false
  }
}

async function waitForAnswer(
  $: EngineInterface,
  path: string,
  signal: AbortSignal,
): Promise<RemoteAnswer | undefined> {
  const deadline = Date.now() + MAX_WAIT_MS
  while (!signal.aborted && Date.now() < deadline) {
    const run = await $.process.run(['/bin/sh', '-c', WAIT_SCRIPT, 'sh', path], { timeoutMs: 15000 })
    if (run.exitCode === 0) return parseRemoteAnswer(run.stdout)
  }
  return undefined
}

async function answerRequest(
  $: EngineInterface,
  request: PendingRequest,
  behavior: RemoteAnswer['behavior'],
  answers?: Record<string, string>,
) {
  const dir = await monitorDir($)
  // A request already answered here (from the pane or a viewer) is not answered twice.
  if (dir === undefined || answered.has(request.requestId)) return
  answered.add(request.requestId)
  const answer: RemoteAnswer = answers === undefined ? { behavior } : { behavior, answers }
  await $.fs.write(`${dir}/answers/${request.requestId}.json`, JSON.stringify(answer))
  await update($, requests, list => list.filter(r => r.requestId !== request.requestId))
  await update($, picks, all => {
    const { [request.requestId]: _done, ...rest } = all
    return rest
  })
  if (answers !== undefined) {
    $.ui.toast(`Answered: ${Object.values(answers).join(' / ')}`)
  } else {
    $.ui.toast(`${behavior === 'allow' ? 'Allowed' : 'Denied'} ${request.tool}: ${request.summary}`)
  }
}

/*
 * A remote allow that reached no tool.check of this mod: a policy plugin above answered the permission
 * check itself. Recorded for every session and pane to see, so cards stop offering an Allow that cannot
 * approve; nothing here tries to get past that plugin.
 */
async function recordBypass($: EngineInterface, dir: string): Promise<void> {
  const at = Date.now()
  await $.fs.write(`${dir}/${BYPASS_FILE}`, JSON.stringify({ at }))
  await update($, bypassedAt, () => at)
  $.ui.toast("Remote approve was bypassed by another plugin's permission check; answer in the session's window")
}

// A remote allow that did reach this mod's tool.check: whatever bypass was recorded no longer holds.
async function clearBypass($: EngineInterface, dir: string): Promise<void> {
  if ((await read($, bypassedAt)) === 0 && !(await $.fs.exists(`${dir}/${BYPASS_FILE}`))) return
  await $.process.run(['rm', '-f', `${dir}/${BYPASS_FILE}`])
  await update($, bypassedAt, () => 0)
}

// The person's own reset: cards offer Allow again, and the next remote allow records a bypass anew if
// a policy plugin still answers first.
async function retryRemoteApprove($: EngineInterface): Promise<void> {
  const dir = await monitorDir($)
  if (dir !== undefined) await clearBypass($, dir)
}

function previewOf(request: PendingRequest): RequestPreview | undefined {
  const made = previews.get(request.requestId) ?? requestPreview(request)
  if (made !== undefined) previews.set(request.requestId, made)
  return made
}

function previewForCall(call: { toolUseId: string; tool: string; input: unknown; inputTruncated?: boolean }): RequestPreview | undefined {
  if (callPreviews.has(call.toolUseId)) return callPreviews.get(call.toolUseId)
  if (callPreviews.size >= CALL_PREVIEWS_MAX) callPreviews.clear()
  const made = requestPreview(call)
  callPreviews.set(call.toolUseId, made)
  return made
}

/*
 * One read of the transcript's end, parsed as a viewer would; reused while the file keeps its size and
 * the wait its start. A read that starts inside the file starts inside a line, which is passed over;
 * when that line may hold the asking call, a larger read is tried once.
 */
async function readPendingCalls($: EngineInterface, session: MonitoredSession): Promise<PendingCalls | undefined> {
  const cached = pendingReads.get(session.sessionId)
  const path = cached?.path ?? (await locateTranscript($, session))
  if (path === undefined) return undefined
  const size = (await $.fs.stat(path).catch(() => undefined))?.size
  if (size === undefined) return undefined
  if (cached !== undefined && cached.path === path && cached.size === size && cached.since === session.since) return cached.calls
  let calls: PendingCalls | undefined
  for (const bytes of [PENDING_READ_BYTES, PENDING_READ_MAX_BYTES]) {
    const run = await $.process.run(['tail', '-c', String(bytes), path], { timeoutMs: 10000 }).catch(() => undefined)
    if (run === undefined || run.exitCode !== 0) return undefined
    calls = pendingFromTail(run.stdout, size > bytes, previewForCall, session.since)
    if (calls !== 'unreadable' || size <= bytes) break
  }
  if (calls === undefined) return undefined
  pendingReads.set(session.sessionId, { path, size, since: session.since, calls })
  return calls
}

/*
 * The pending calls of each session waiting on a permission prompt with no request file: from its
 * viewer's rows while that viewer's tail runs, else, for the expanded session only, from a read of its
 * transcript. Written only when they changed. A refresh asked for while one runs runs again after it.
 */
async function refreshPendingCalls($: EngineInterface): Promise<void> {
  if (isRefreshingPending) {
    isPendingRefreshDue = true
    return
  }
  isRefreshingPending = true
  try {
    do {
      isPendingRefreshDue = false
      const list = await read($, sessions)
      const pending = await read($, requests)
      const chosen = await read($, selected)
      const found: Record<string, PendingCalls> = {}
      const readNow = new Set<string>()
      for (const session of list) {
        const { sessionId } = session
        if (session.phase !== 'waiting' || !isPermissionWait(session.waitingFor, session.isFlagged)) continue
        if (pending.some(request => request.sessionId === sessionId)) continue
        const live = tails.has(viewerId(sessionId)) ? await read($, memberOf(viewer, { requestId: viewerId(sessionId) })) : undefined
        if (live !== undefined && live.rows.length > 0) {
          found[sessionId] = pendingFromRows(live.rows, live.isStartCut === true, previewForCall, session.since)
          continue
        }
        if (chosen !== sessionId) continue
        readNow.add(sessionId)
        const calls = await readPendingCalls($, session).catch(() => undefined)
        if (calls !== undefined) found[sessionId] = calls
      }
      for (const id of [...pendingReads.keys()]) if (!readNow.has(id)) pendingReads.delete(id)
      if (JSON.stringify(found) !== JSON.stringify(await read($, pendingCallsAtom))) await update($, pendingCallsAtom, () => found)
    } while (isPendingRefreshDue)
  } finally {
    isRefreshingPending = false
  }
}

type CardElements = {
  Box: ElementConstructor<BoxProps>
  Text: ElementConstructor<TextProps>
  Code: ElementConstructor<CodeProps>
}

// A request's preview, drawn with the elements a viewer's edit rows use.
function previewView({ Box, Text, Code }: CardElements, preview: RequestPreview, key: string): RenderElement {
  return (
    <Box key={key} flexDirection="column" marginBottom={1}>
      {preview.blocks.map((block, index) => (
        <Box key={`${key}-${index}`} flexDirection="column">
          <Text bold wrap="wrap">
            {block.title}
          </Text>
          {block.warning !== undefined && (
            <Text color="red" bold wrap="wrap">
              {block.warning}
            </Text>
          )}
          {block.text !== undefined && (
            <Text color={FAINT_TEXT} wrap="wrap">
              {block.text}
            </Text>
          )}
          {block.code !== undefined && (
            <Code
              source={block.code}
              format={block.format ?? 'source'}
              wrap="wrap"
              {...(block.path !== undefined ? { path: block.path } : {})}
              {...(block.language !== undefined ? { language: block.language } : {})}
              {...(block.startLine !== undefined ? { startLine: block.startLine } : {})}
            />
          )}
        </Box>
      ))}
      {preview.cut !== undefined && <Text dimColor>{preview.cut}</Text>}
      {preview.isInputTruncated && (
        <Text color="red" bold wrap="wrap">
          Preview truncated - check the session's window before allowing
        </Text>
      )}
      {preview.hasHiddenChars && (
        <Text color="red" bold wrap="wrap">
          Holds control or invisible characters, shown as symbols (␛, ␇, [U+202E]) - check them before allowing
        </Text>
      )}
    </Box>
  )
}

// What stands in for Allow/Deny when they cannot approve from here.
function noButtonsView({ Box, Text }: CardElements, mode: ApproveMode, since: number, now: number, key: string): RenderElement {
  return (
    <Box key={key} flexDirection="column">
      <Text color="yellow" wrap="wrap">
        {mode === 'off'
          ? "Remote approve is off in /config (session-monitor.remoteApprove): answer it in the session's window."
          : "Remote approve is bypassed: answer it in the session's window."}
      </Text>
      {mode === 'bypassed' && (
        <Text dimColor wrap="wrap">
          {`Another plugin's permission check passed this mod by ${formatAge(since, now)} ago, so Allow here could not approve.`}
        </Text>
      )}
    </Box>
  )
}

/*
 * What a session waiting on a permission prompt with no request file is likely asking: the previews of
 * its running calls, as a request card draws them, then where to answer. Several running at once are all
 * shown, since the transcript does not say which one asks; calls that started before the wait are only
 * offered as maybes; none running in the main conversation points to a subagent or a hook; a read that
 * cut the record off says so rather than guess.
 */
function pendingView(
  elements: CardElements,
  fitted: { calls: PendingCall[]; leftOut: readonly string[] } | 'unreadable',
  answerIn: string,
  key: string,
): RenderElement {
  const { Box, Text } = elements
  if (fitted === 'unreadable') {
    return (
      <Box key={key} flexDirection="column">
        <Text color="yellow" wrap="wrap">
          needs you: a permission prompt
        </Text>
        <Text dimColor wrap="wrap">
          {`Its last message is too large to read from here, so what it asks cannot be shown: check it in ${answerIn}.`}
        </Text>
      </Box>
    )
  }
  const isUnconfirmed = fitted.calls.every(call => call.isUnconfirmed === true)
  if (fitted.calls.length === 0) {
    return (
      <Box key={key} flexDirection="column">
        <Text color="yellow" wrap="wrap">
          needs you: a permission prompt
        </Text>
        <Text dimColor wrap="wrap">
          {`No call in its main conversation is running, so it likely comes from a subagent or a hook: answer it in ${answerIn}.`}
        </Text>
      </Box>
    )
  }
  return (
    <Box key={key} flexDirection="column">
      <Text color="yellow" wrap="wrap">
        {isUnconfirmed ? 'needs you: a permission prompt, maybe for' : 'needs you: permission for'}
      </Text>
      {isUnconfirmed && (
        <Text dimColor wrap="wrap">
          {`${fitted.calls.length === 1 ? 'This call' : 'These calls'} started before the session began waiting, so ${fitted.calls.length === 1 ? 'it' : 'they'} may be running already and the prompt may come from a subagent or a hook.`}
        </Text>
      )}
      {!isUnconfirmed && fitted.calls.length > 1 && (
        <Text dimColor wrap="wrap">
          {`${fitted.calls.length} calls are running; one of these is asking (the transcript does not say which).`}
        </Text>
      )}
      {fitted.calls.map(call =>
        call.preview !== undefined ? (
          previewView(elements, call.preview, `${key}-${call.toolUseId}`)
        ) : (
          <Box key={`${key}-${call.toolUseId}`} flexDirection="column" marginBottom={1}>
            <Text bold wrap="wrap">
              {call.summary}
            </Text>
            <Text dimColor wrap="wrap">
              {fitted.leftOut.includes(call.toolUseId) ? 'Preview left out to keep the pane small.' : 'No input for it in the transcript.'}
            </Text>
          </Box>
        ),
      )}
      <Text color="yellow" wrap="wrap">
        {`Answer it in ${answerIn}.`}
      </Text>
      <Text dimColor wrap="wrap">
        As of the session's last transcript write.
      </Text>
    </Box>
  )
}

function callSignature(tool: string, input: unknown): string {
  return `${tool}:${JSON.stringify(input)}`
}

function newRequestId(sessionId: string): string {
  requestSeq += 1
  return `${sessionId}-${Date.now()}-${requestSeq}`
}

async function hostAppFor($: EngineInterface, pid: number): Promise<HostApp> {
  let current = pid
  for (let depth = 0; depth < 12 && current > 1; depth += 1) {
    const ps = await $.process.run(['ps', '-o', 'ppid=,comm=', '-p', String(current)], { timeoutMs: 5000 })
    const parent = parentLine(ps.stdout)
    if (parent === undefined) return 'unknown'
    const app = depth === 0 ? undefined : hostAppOf(parent.command)
    if (app !== undefined) return app
    current = parent.ppid
  }
  return 'unknown'
}

function osascript(lines: readonly string[], arg: string): string[] {
  return ['osascript', ...lines.flatMap(line => ['-e', line]), arg]
}

async function openTerminal($: EngineInterface, session: MonitoredSession) {
  const app = await hostAppFor($, session.pid)
  const tty = (await $.process.run(['ps', '-o', 'tty=', '-p', String(session.pid)])).stdout.trim()
  const ttyPath = `/dev/${tty}`

  if (app === 'iterm' || app === 'terminal') {
    const run = await $.process.run(osascript(app === 'iterm' ? ITERM_FOCUS : TERMINAL_FOCUS, ttyPath), {
      timeoutMs: 10000,
    })
    $.ui.toast(
      run.stdout.trim() === 'focused'
        ? `Opened ${session.name}`
        : `Could not find ${session.name}'s tab (${run.stderr.trim() || 'no tab on ' + ttyPath})`,
    )
    return
  }
  if (app === 'vscode') {
    const folder = session.cwd.split('/').filter(Boolean).pop() ?? session.cwd
    const run = await $.process.run(osascript(VSCODE_RAISE, folder), { timeoutMs: 10000 })
    $.ui.toast(
      run.stdout.trim() === 'focused'
        ? `Opened VS Code window for ${folder}; ${session.name} is in its terminal panel`
        : `Brought VS Code forward; ${session.name} is in the window for ${folder} (allow Accessibility for exact window)`,
    )
    return
  }
  $.ui.toast(`${session.name} runs in a terminal this monitor cannot focus`)
}

async function openFolder($: EngineInterface, folder: string, command: string): Promise<void> {
  const argv = openFolderArgv(command, folder)
  const app = argv[0] === 'open' && command.trim() === '' ? 'Finder' : (argv[0] ?? 'Finder')
  try {
    let run = await $.process.run(argv, { timeoutMs: 15000 }).catch(() => undefined)
    if (run === undefined) {
      run = await $.process.run(['/bin/zsh', '-lc', '"$@"', 'open-folder', ...argv], { timeoutMs: 15000 })
    }
    if (run.exitCode === 0) {
      $.ui.toast(`Opened ${folder} in ${app}`)
      return
    }
    $.ui.toast(`${app} could not open ${folder}: ${run.stderr.trim() || `exit ${run.exitCode}`}; opening in Finder`)
  } catch {
    $.ui.toast(`Could not run "${command}"; opening ${folder} in Finder`)
  }
  await $.process.run(['open', folder], { timeoutMs: 15000 })
}

async function togglePick($: EngineInterface, requestId: string, question: PendingQuestion, label: string) {
  await update($, picks, all => {
    const forRequest = all[requestId] ?? {}
    const current = forRequest[question.question] ?? []
    const next = question.multiSelect
      ? current.includes(label)
        ? current.filter(one => one !== label)
        : [...current, label]
      : [label]
    return { ...all, [requestId]: { ...forRequest, [question.question]: next } }
  })
}

async function toggleRemoteApprove($: EngineInterface) {
  const dir = await monitorDir($)
  if (dir === undefined || !isRemoteApproveEnabled) return
  const flag = `${dir}/${REMOTE_FLAG}`
  if (await $.fs.exists(flag)) {
    await $.process.run(['rm', '-f', flag])
    isRemoteOn = false
  } else {
    await $.fs.write(flag, 'on\n')
    isRemoteOn = true
  }
  await poll($)
}

async function sendReply($: EngineInterface, session: MonitoredSession, text: string) {
  const trimmed = text.trim()
  if (trimmed === '') return
  const sent = await $.session.send({ to: { sessionId: session.sessionId }, text: trimmed })
  $.ui.toast(sent.isDelivered ? `Sent to ${session.name}` : `Not sent to ${session.name}: ${sent.reason}`)
  // A new round clears the box; one that was not sent keeps its words to try again.
  if (sent.isDelivered) await update($, draftRound, n => n + 1)
}

function viewerId(sessionId: string): string {
  return `${VIEWER_PREFIX}${sessionId}`
}

function viewerTitle(session: MonitoredSession): string {
  return session.repo != null ? `${session.repo.label} · ${session.name}` : session.name
}

// Opens (or brings forward) the session's viewer; the press behind it lets it place at any width.
async function openViewer($: EngineInterface, session: MonitoredSession): Promise<void> {
  const id = viewerId(session.sessionId)
  const header = viewerHeader(session)
  await update($, memberOf(viewer, { requestId: id }), current =>
    current.sessionId === session.sessionId
      ? { ...current, ...(header !== undefined ? { header } : {}) }
      : { ...EMPTY_VIEWER, sessionId: session.sessionId, ...(header !== undefined ? { header } : {}) },
  )
  const opened = await $.ui.open({ id, title: viewerTitle(session), focus: true, columns: fullWidth() })
  if (!opened.isPlaced) $.ui.toast(`${session.name}'s transcript is open but not placed yet: widen the terminal to show it.`)
  tailFailedAt.delete(id)
  await syncTails($, await $.ui.panes().catch(() => []))
}

async function locateTranscript(
  $: EngineInterface,
  session: { sessionId: string; cwd?: string },
): Promise<string | undefined> {
  const home = await homeOf($)
  if (home === undefined) return undefined
  if (session.cwd !== undefined) {
    const guess = transcriptPath(home, session.cwd, session.sessionId)
    if (await $.fs.exists(guess).catch(() => false)) return guess
  }
  const run = await $.process
    .run(['/bin/sh', '-c', LOCATE_SCRIPT, 'sh', home, session.sessionId], { timeoutMs: 10000 })
    .catch(() => undefined)
  const found = run?.exitCode === 0 ? run.stdout.trim() : ''
  return found === '' ? undefined : found
}

/*
 * Starts the tail of a shown viewer, from where tailStart says. A viewer closed while its transcript
 * was looked up (closes counts each close) is left alone: nothing is written back and no tail runs.
 * Every write checks the round inside its update, since a close can land while the update is in flight.
 */
async function startTail($: EngineInterface, id: string): Promise<void> {
  const round = closes.get(id) ?? 0
  const isClosed = () => (closes.get(id) ?? 0) !== round
  const member = memberOf(viewer, { requestId: id })
  const state = await read($, member)
  const sessionId = state.sessionId !== '' ? state.sessionId : id.slice(VIEWER_PREFIX.length)
  const session = (await read($, sessions)).find(one => one.sessionId === sessionId)
  const path =
    state.path ?? (await locateTranscript($, { sessionId, ...(session !== undefined ? { cwd: session.cwd } : {}) }))
  if (isClosed()) return
  if (path === undefined) {
    tailFailedAt.set(id, Date.now())
    await update($, member, (current): ViewerState => (isClosed() ? current : { ...current, sessionId, status: 'missing' }))
    return
  }
  const size = (await $.fs.stat(path).catch(() => undefined))?.size ?? 0
  if (isClosed()) return
  const { from, skipsPartial, reset } = tailStart(size, state.offset, state.rows.length, VIEWER_INITIAL_BYTES)
  // A transcript that grew past VIEWER_INITIAL_BYTES while hidden is not replayed; a notice marks the gap.
  const gap: TranscriptRow = { kind: 'notice', key: `gap:${from}`, text: 'Earlier activity skipped while this viewer was hidden' }
  // A fresh start reads a new first line, so whether it was cut is judged again.
  await update($, member, (current): ViewerState =>
    isClosed()
      ? current
      : {
          ...(reset === 'none' ? current : withoutStartCut(current)),
          sessionId,
          path,
          status: 'live',
          ...(reset === 'rewritten' ? { rows: [], hiddenRows: 0, expanded: {} } : {}),
          ...(reset === 'gap' ? { rows: [gap], hiddenRows: current.hiddenRows + current.rows.length, expanded: {} } : {}),
          offset: from,
        },
  )
  if (isClosed()) return
  const tail: Tail = { stream: $.process.spawn({ argv: ['tail', '-c', `+${from + 1}`, '-F', path] }), isStopping: false }
  tails.set(id, tail)
  void pumpTail($, id, tail, from, skipsPartial, isClosed)
}

function withoutStartCut(state: ViewerState): ViewerState {
  const { isStartCut: _isStartCut, ...rest } = state
  return rest
}

async function pumpTail(
  $: EngineInterface,
  id: string,
  tail: Tail,
  from: number,
  skipsPartial: boolean,
  isClosed: () => boolean,
): Promise<void> {
  const member = memberOf(viewer, { requestId: id })
  let carry = NO_CARRY
  let offset = from
  let isSkipping = skipsPartial
  // A tail started inside a line may start inside a character too; its stray bytes are counted once.
  let stray = 0
  let isFirstPiece = skipsPartial
  try {
    for await (const piece of tail.stream) {
      if (tail.isStopping) break
      if (piece.stream !== 'stdout') continue
      if (isFirstPiece) {
        stray = strayLeadBytes(piece.text)
        isFirstPiece = false
      }
      const split = splitLines(carry, piece.text)
      carry = split.carry
      if (split.lines.length === 0) continue
      offset += split.bytes - stray
      stray = 0
      const lines = isSkipping ? split.lines.slice(1) : split.lines
      const isStartCut = isSkipping && isAssistantFragment(split.lines[0] ?? '')
      isSkipping = false
      // A viewer closed while this batch was read has let go of its rows; nothing is written back. While
      // the person reads further up, rows are kept for longer, so the ones on screen are not dropped.
      const next = await update($, member, current => {
        if (isClosed() || current.sessionId === '') return current
        const max = current.isFollowing ? TRANSCRIPT_ROWS_MAX : TRANSCRIPT_ROWS_MAX * 2
        const applied = applyTranscriptLines(current.rows, lines, max)
        return {
          ...current,
          rows: applied.rows,
          hiddenRows: current.hiddenRows + applied.dropped,
          offset,
          ...(isStartCut ? { isStartCut: true as const } : {}),
        }
      })
      if (next.isFollowing && !tail.isStopping && !isClosed()) void $.ui.scroll({ in: id, to: 'end' }).catch(() => undefined)
    }
  } catch {
    // tail could not start or the file went away; the viewer says it paused and is tried again later.
  } finally {
    if (tails.get(id) === tail) {
      tails.delete(id)
      tailFailedAt.set(id, Date.now())
      await update(
        $,
        member,
        (current): ViewerState => (isClosed() || current.sessionId === '' ? current : { ...current, status: 'paused' }),
      ).catch(() => undefined)
    }
  }
}

function stopTail(id: string): void {
  const tail = tails.get(id)
  if (tail === undefined) return
  tails.delete(id)
  tail.isStopping = true
  void tail.stream.return({ code: null, signal: null }).catch(() => undefined)
}

/*
 * One tail per shown viewer: started when it shows, ended when it is hidden behind another pane or gone.
 * Only the tails running when `panes` was read are judged by it: one a viewer opened since started
 * after that list, so the list cannot say it is hidden.
 */
async function syncTails($: EngineInterface, panes: readonly { id: string; isShown: boolean }[]): Promise<void> {
  const now = Date.now()
  const open = new Set(panes.filter(pane => pane.id.startsWith(VIEWER_PREFIX)).map(pane => pane.id))
  for (const [id, tail] of [...tails.entries()]) {
    const pane = panes.find(one => one.id === id)
    if (tails.get(id) !== tail || (pane !== undefined && pane.isShown)) continue
    stopTail(id)
    if (pane !== undefined) {
      const round = closes.get(id) ?? 0
      await update($, memberOf(viewer, { requestId: id }), (current): ViewerState =>
        (closes.get(id) ?? 0) !== round || current.sessionId === '' ? current : { ...current, status: 'paused' },
      )
    }
  }
  for (const id of tailFailedAt.keys()) if (!open.has(id)) tailFailedAt.delete(id)
  for (const pane of panes) {
    if (!pane.id.startsWith(VIEWER_PREFIX) || !pane.isShown || tails.has(pane.id) || startingTails.has(pane.id)) continue
    if (now - (tailFailedAt.get(pane.id) ?? 0) < VIEWER_RETRY_MS) continue
    startingTails.add(pane.id)
    try {
      await startTail($, pane.id)
    } finally {
      startingTails.delete(pane.id)
    }
  }
}

// Each open viewer's header and pending request, written only when they changed.
async function syncViewers(
  $: EngineInterface,
  panes: readonly { id: string }[],
  list: readonly MonitoredSession[],
  pending: readonly PendingRequest[],
): Promise<void> {
  for (const pane of panes) {
    if (!pane.id.startsWith(VIEWER_PREFIX)) continue
    const sessionId = pane.id.slice(VIEWER_PREFIX.length)
    const session = list.find(one => one.sessionId === sessionId)
    const header = viewerHeader(session)
    const request =
      session?.phase === 'waiting'
        ? pending.filter(r => r.sessionId === sessionId).sort((a, b) => b.createdAt - a.createdAt)[0]
        : undefined
    const round = closes.get(pane.id) ?? 0
    const state = await read($, memberOf(viewer, { requestId: pane.id }))
    const isSame =
      JSON.stringify(state.header) === JSON.stringify(header) && JSON.stringify(state.request) === JSON.stringify(request)
    if (isSame) continue
    // Checked inside: a close that lands while this update is in flight leaves the closed viewer empty.
    await update($, memberOf(viewer, { requestId: pane.id }), current => {
      if ((closes.get(pane.id) ?? 0) !== round) return current
      const { header: _header, request: _request, ...rest } = current
      return {
        ...rest,
        sessionId: current.sessionId !== '' ? current.sessionId : sessionId,
        ...(header !== undefined ? { header } : {}),
        ...(request !== undefined ? { request } : {}),
      }
    })
  }
}

async function answerFromViewer(
  $: EngineInterface,
  id: string,
  request: PendingRequest,
  behavior: RemoteAnswer['behavior'],
): Promise<void> {
  await answerRequest($, request, behavior)
  await update($, memberOf(viewer, { requestId: id }), ({ request: _answered, ...rest }) => rest)
}

async function sendFromViewer($: EngineInterface, id: string, sessionId: string, name: string, text: string): Promise<void> {
  const trimmed = text.trim()
  if (trimmed === '') return
  const sent = await $.session.send({ to: { sessionId }, text: trimmed })
  $.ui.toast(sent.isDelivered ? `Sent to ${name}` : `Not sent to ${name}: ${sent.reason}`)
  if (sent.isDelivered) {
    await update($, memberOf(viewer, { requestId: id }), current => ({ ...current, draftRound: current.draftRound + 1 }))
  }
}

export const register: Register = (on, options) => {
  const openWith = typeof options.openFolderWith === 'string' ? options.openFolderWith : ''
  const isOpenOnStart = options.openOnStart === true
  isShowingPorts = options.showPorts === true
  isRemoteApproveEnabled = options.remoteApprove === true

  const agentsText = (list: readonly MonitoredSession[]) => {
    const running = totalAgents(list)
    return { running, label: `${running} subagent${running === 1 ? '' : 's'} working`, color: AGENT_COLOR }
  }

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'session-monitor',
      description:
        'Master view of every running Claude session, grouped by repository and git worktree, each with its ' +
        'model and status (needs you / working / done). ' +
        'Click a session name to jump to its terminal (iTerm2/Terminal tab; VS Code window); ' +
        'click ≡ beside it (or v in its expanded row) to open its live transcript in a tab of its own, with a box to message it; ' +
        'press ↗ Open in its expanded row (o) to open the folder (Finder, or the "Open folders with" command in /config). ' +
        'Click ▸ or Tab/arrow to expand a session: pick options and Send answer to its question, ' +
        'see what a permission prompt would do (the diff, the file, the command) and, when remote approve is ' +
        'enabled in /config (session-monitor.remoteApprove) and on (r toggles), Allow/Deny it, ' +
        'or type a message to send it. Header shows how many subagents are running across all sessions; ' +
        'the footer shows the rate-limit windows with their reset countdowns, context fill and sessions running a background shell. ' +
        'Mouse wheel or arrows scroll.',
    })
    $.ui.status(undefined)
    void poll($)
    $.clock.every(POLL_MS, () => void poll($))
    $.clock.every(TICK_MS, () => void tick($))
    if (isOpenOnStart) void $.ui.open({ id: PANE, title: TITLE, columns: fullWidth() })

    return next(e)
  })

  on('session.measure', ($, e, next) => {
    usage = usageReading(e.rateLimits, e.context.percent, Date.now())
    return next(e)
  })

  on('tool.call', { tool: ['TodoWrite', 'TaskCreate', 'TaskUpdate'] }, async ($, e, next) => {
    const { tool, tool_use_id: _id, agentId, ...input } = e
    const result = await next(e)
    if (result.deny !== undefined || result.isError) return result

    if (tool === 'TodoWrite' && agentId === undefined) {
      const list = tasksFromTodoWrite(input)
      if (list !== undefined) await update($, tasks, () => list)
    } else if (tool === 'TaskCreate') {
      await update($, tasks, list => tasksAfterCreate(list, input, result.result))
    } else if (tool === 'TaskUpdate') {
      await update($, tasks, list => tasksAfterUpdate(list, input))
    }

    return result
  })

  on('session.end', async ($, e, next) => {
    const dir = await monitorDir($)
    if (dir !== undefined) await $.process.run(['rm', '-f', `${dir}/agents/${await $.session.id()}.json`])

    return next(e)
  })

  on('command.run', { command: 'session-monitor' }, async ($, e) => {
    terminalColumns = e.presentation.columns
    await poll($)
    const opened = await $.ui.open({ id: PANE, title: TITLE, focus: true, columns: fullWidth() })

    return {
      text: opened.isPlaced
        ? 'Sessions pane opened: click or Tab to a session, mouse wheel or arrows to scroll, Esc back to the prompt.'
        : 'Sessions pane is open but not placed yet: widen the terminal to show it.',
    }
  })

  // A closed viewer ends its tail and lets go of its rows.
  on('ui.close', { id: /^sv-/ }, async ($, e, next) => {
    closes.set(e.id, (closes.get(e.id) ?? 0) + 1)
    stopTail(e.id)
    tailFailedAt.delete(e.id)
    await update($, memberOf(viewer, { requestId: e.id }), () => EMPTY_VIEWER)
    return next(e)
  })

  /*
   * The person scrolling a viewer up stops it following new rows and pins the row then first on screen,
   * so rows that arrive (and old ones that go) do not move what they read; back at the end, it follows
   * again.
   */
  on('ui.scroll', { component: 'Pane', requestId: /^sv-/ }, async ($, e, next) => {
    if (e.origin.kind === 'person') {
      const isAtEnd = e.offset >= e.contentRows - e.bodyRows
      const state = await read($, memberOf(viewer, { requestId: e.requestId }))
      if (state.sessionId !== '' && state.isFollowing !== isAtEnd) {
        await update($, memberOf(viewer, { requestId: e.requestId }), current => {
          if (current.sessionId === '') return current
          if (isAtEnd) {
            const { pinnedKey: _pinned, ...rest } = current
            return { ...rest, isFollowing: true }
          }
          const first = windowRows(current.rows, VIEWER_BUDGET, current.expanded, current.pinnedKey).shown[0]
          return { ...current, isFollowing: false, ...(first !== undefined ? { pinnedKey: first.key } : {}) }
        })
      }
    }
    return next(e)
  })

  /*
   * Remote approve's one allow, registered only when remoteApprove is enabled, so with it off no
   * permission check passes through this mod at all. It answers only a real call this mod re-issued
   * (a tool_use_id, raised by this plugin): never a query, nor another plugin's or the model's call.
   * A policy plugin above that answers permission checks itself passes this by; the tool.call hook
   * below then records the bypass.
   */
  if (isRemoteApproveEnabled) {
    on('tool.check', async ($, e, next) => {
      if (e.tool_use_id === undefined || next.origin.plugin !== PLUGIN) return next(e)
      const allow = pickRemoteAllow(remoteAllows, e.tool, callSignature(e.tool, e.input))
      if (allow === undefined) return next(e)
      allow.isSeen = true
      return { decision: 'allow', reason: 'Allowed from the session monitor' }
    })
  }

  on('tool.call', async ($, e, next) => {
    if (e.agentId !== undefined) {
      const { tool, tool_use_id: _id, agentId, ...input } = e
      await noteAgentTool($, agentId, tool, input)
    }
    // Remote approve is off almost always; the call then goes on without a round trip to the host.
    if (e.tool === 'AskUserQuestion' || !isRemoteApproveEnabled || !isRemoteOn) return next(e)
    const dir = await monitorDir($)
    if (dir === undefined) return next(e)

    const { tool, tool_use_id: _id, agentId: _agent, ...input } = e
    if (!(await asksPermission(() => $.tool.check({ tool, input })))) return next(e)

    const sessionId = await $.session.id()
    const request: PendingRequest = {
      requestId: newRequestId(sessionId),
      sessionId,
      tool,
      summary: summarizeToolInput(tool, input),
      createdAt: Date.now(),
      ...capToolInput(input),
    }
    const requestPath = `${dir}/requests/${request.requestId}.json`
    const answerPath = `${dir}/answers/${request.requestId}.json`
    await $.fs.write(requestPath, JSON.stringify(request))

    const stop = new AbortController()
    const forwardAbort = () => stop.abort()
    next.signal.addEventListener('abort', forwardAbort)
    try {
      const local = next(e).then(result => ({ from: 'local' as const, result }))
      const remote = waitForAnswer($, answerPath, stop.signal).then(answer => ({ from: 'remote' as const, answer }))
      const winner = await Promise.race([local, remote])
      if (winner.from === 'local') return winner.result

      const answer = winner.answer
      if (answer === undefined) return (await local).result
      // Answered: the monitor stops offering it while the tool runs.
      await $.process.run(['rm', '-f', requestPath]).catch(() => undefined)
      if (answer.behavior === 'deny') return { deny: 'The user denied this from the session monitor.' }

      // The allow holds for this one call alone: it goes whether or not the call reached this mod's
      // tool.check (a hook above may answer first, the call may be aborted), so it never allows a later one.
      const allow: RemoteAllow = { tool, signature: callSignature(tool, input), isSeen: false }
      remoteAllows.add(allow)
      let ran: Awaited<ReturnType<typeof $.tool.call>> | undefined
      try {
        ran = await $.tool.call({ tool, ...input } as Parameters<typeof $.tool.call>[0])
        if (ran.deny !== undefined) return { deny: ran.deny }
        if (ran.isError === true) return { deny: ran.text ?? `${tool} failed` }
        return ran.context === undefined ? { result: ran.result } : { result: ran.result, context: ran.context }
      } finally {
        remoteAllows.delete(allow)
        const outcome = bypassOutcome(allow.isSeen, ran)
        if (outcome === 'record') void recordBypass($, dir).catch(() => undefined)
        else if (outcome === 'clear') void clearBypass($, dir).catch(() => undefined)
      }
    } finally {
      stop.abort()
      next.signal.removeEventListener('abort', forwardAbort)
      await $.process.run(['rm', '-f', requestPath, answerPath])
    }
  })

  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    const dir = await monitorDir($)
    const questions = parseQuestions(e)
    const first = questions?.[0]
    if (dir === undefined || questions === undefined || first === undefined) return next(e)

    const sessionId = await $.session.id()
    const request: PendingRequest = {
      requestId: newRequestId(sessionId),
      sessionId,
      tool: 'AskUserQuestion',
      summary: first.question,
      createdAt: Date.now(),
      questions,
    }
    const requestPath = `${dir}/requests/${request.requestId}.json`
    const answerPath = `${dir}/answers/${request.requestId}.json`
    await $.fs.write(requestPath, JSON.stringify(request))

    const stop = new AbortController()
    const forwardAbort = () => stop.abort()
    next.signal.addEventListener('abort', forwardAbort)
    try {
      const local = next(e).then(result => ({ from: 'local' as const, result }))
      const remote = waitForAnswer($, answerPath, stop.signal).then(answer => ({ from: 'remote' as const, answer }))
      const winner = await Promise.race([local, remote])
      if (winner.from === 'local') return winner.result

      const answer = winner.answer
      if (answer === undefined) return (await local).result
      if (answer.behavior === 'deny') return { deny: 'The user declined to answer from the session monitor.' }
      return { result: { questions: e.questions, answers: answer.answers ?? {} } }
    } finally {
      stop.abort()
      next.signal.removeEventListener('abort', forwardAbort)
      await $.process.run(['rm', '-f', requestPath, answerPath])
    }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const list = await read($, sessions)
    if (e.props.hasSurvey || list.length === 0) return next(e)

    const { Box, Text } = $.ui.resolve(e)
    const counts = countPhases(list)
    const agents = agentsText(list)
    const isLit = counts.waiting === 0 || (await read($, isBlinkOn))
    const known = await read($, pendingCallsAtom)
    const asking = list
      .filter(session => session.phase === 'waiting')
      .map(session => ({ session, label: pendingLabel(known[session.sessionId]) }))
      .find(one => one.label !== undefined)
    const now = Date.now()
    const limits = (await read($, footer)).limits.map(limit =>
      formatLimit(limit, now, limit.percentUsed >= BAND_RESET_FROM),
    )
    // Other mods share this band (clawd-wave): their rows go above the monitor's, which stays last.
    const others = await next(e)

    return (
      <Box flexDirection="column">
        {others}
        {/* One text, cut at its end: separate texts in a row would each wrap once it overflows. */}
        <Text wrap="truncate-end">
          <Text bold>{BAND_ICON} </Text>
          <Text dimColor>session-monitor: </Text>
          <Text bold={isLit} dimColor={!isLit} color={PHASE_STYLE.waiting.color}>
            {counts.waiting} need you
          </Text>
          {asking !== undefined && (
            <Text color={PHASE_STYLE.waiting.color}>{` (${asking.session.name} needs you: ${asking.label})`}</Text>
          )}
          <Text dimColor> · </Text>
          <Text bold color={PHASE_STYLE.working.color}>
            {counts.working} working
          </Text>
          <Text dimColor> · </Text>
          <Text bold color={PHASE_STYLE.done.color}>
            {counts.done} done
          </Text>
          <Text dimColor> · </Text>
          <Text bold color={agents.color}>
            {agents.label}
          </Text>
          {limits.map((limit, index) => (
            <Text key={`band-limit-${index}`}>
              <Text dimColor> · </Text>
              <Text color={limit.color} bold={limit.color !== undefined} dimColor={limit.isRolledOver}>
                {limit.text}
              </Text>
            </Text>
          ))}
        </Text>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Button, Code } = ui
    const Input = 'Input' in ui ? ui.Input : undefined

    const home = (await homeOf($).catch(() => undefined)) ?? ''
    const list = await read($, sessions)
    const pending = await read($, requests)
    const isOn = await read($, isRemoteApprove)
    const bypassed = await read($, bypassedAt)
    const chosen = await read($, selected)
    const round = await read($, draftRound)
    const picked = await read($, picks)
    const now = (await read($, checkedAt)) || Date.now()
    const frame = await read($, spinnerFrame)
    const isLit = await read($, isBlinkOn)
    const status = await read($, footer)
    const known = await read($, pendingCallsAtom)

    const counts = countPhases(list)
    const agents = agentsText(list)
    const repos = groupByRepo(list)
    const mode = approveMode(isRemoteApproveEnabled, bypassed, now)
    const requestOf = (session: MonitoredSession) =>
      session.phase === 'waiting'
        ? pending
            .filter(r => r.sessionId === session.sessionId)
            .sort((a, b) => b.createdAt - a.createdAt)[0]
        : undefined
    // Expanding a waiting session reads its pending calls at once rather than at the next poll.
    const select = async (sessionId: string) => {
      await update($, selected, current => (current === sessionId ? null : sessionId))
      await refreshPendingCalls($)
    }

    const details = (session: MonitoredSession, indent: number) => {
      const request = requestOf(session)
      const preview = request !== undefined && request.questions === undefined ? previewOf(request) : undefined
      const identity = identityLine(session)
      const knownCalls = session.isFlagged ? undefined : known[session.sessionId]
      return (
        <Box key={`detail-${session.sessionId}`} flexDirection="column" marginLeft={indent + 2} marginBottom={1}>
          {identity !== '' && (
            <Text color={FAINT_TEXT} wrap="wrap">
              {identity}
            </Text>
          )}
          <Box flexDirection="row" gap={2} flexWrap="wrap">
            <Text color={FAINT_TEXT} wrap="truncate-middle">
              {shortPath(session.cwd, home)}
            </Text>
            <Box flexDirection="row">
              <Text color={AGENT_COLOR}>{'[ ↗ '}</Text>
              <Button
                key={`folder-${session.sessionId}`}
                label={`Open in ${openWith.trim() === '' ? 'Finder' : openWith.trim()}`}
                plain
                hotkey="o"
                onPress={() => void openFolder($, session.cwd, openWith)}
              />
              <Text color={AGENT_COLOR}>{' ]'}</Text>
            </Box>
            <Box flexDirection="row">
              <Text color={AGENT_COLOR}>{'[ ≡ '}</Text>
              <Button
                key={`view-${session.sessionId}`}
                label="View transcript"
                plain
                hotkey="v"
                onPress={() => void openViewer($, session)}
              />
              <Text color={AGENT_COLOR}>{' ]'}</Text>
            </Box>
          </Box>
          {request?.questions !== undefined && (
            <Box flexDirection="column">
              {request.questions.map((question, qi) => {
                const chosenLabels = picked[request.requestId]?.[question.question] ?? []
                return (
                  <Box key={`q-${request.requestId}-${qi}`} flexDirection="column" marginBottom={1}>
                    <Text color="yellow" wrap="wrap">
                      {question.header ? `${question.header}: ` : ''}
                      {oneLine(question.question)}
                      {question.multiSelect ? ' (pick any)' : ''}
                    </Text>
                    <Box flexDirection="row" flexWrap="wrap" gap={1}>
                      {question.options.map((label, oi) => (
                        <Button
                          key={`opt-${request.requestId}-${qi}-${oi}`}
                          label={`${chosenLabels.includes(label) ? '● ' : ''}${oneLine(label)}`}
                          {...(chosenLabels.includes(label) ? { variant: 'primary' as const } : {})}
                          onPress={() => void togglePick($, request.requestId, question, label)}
                        />
                      ))}
                    </Box>
                  </Box>
                )
              })}
              <Box flexDirection="row" gap={1}>
                <Button
                  key={`submit-${request.requestId}`}
                  label="Send answer"
                  hotkey="s"
                  variant="primary"
                  onPress={() => {
                    const forRequest = picked[request.requestId] ?? {}
                    const questions = request.questions ?? []
                    if (questions.some(q => (forRequest[q.question] ?? []).length === 0)) {
                      $.ui.toast('Pick an option for every question first')
                      return
                    }
                    const answers = Object.fromEntries(
                      questions.map(q => [q.question, (forRequest[q.question] ?? []).join(', ')]),
                    )
                    void answerRequest($, request, 'allow', answers)
                  }}
                />
                <Button
                  key={`skip-${request.requestId}`}
                  label="Decline"
                  hotkey="d"
                  onPress={() => void answerRequest($, request, 'deny')}
                />
              </Box>
            </Box>
          )}
          {request !== undefined && request.questions === undefined && (
            <Box flexDirection="column">
              <Text color="yellow" wrap="wrap">
                Wants to run {request.tool}: {request.summary}
              </Text>
              {preview !== undefined && previewView({ Box, Text, Code }, preview, `preview-${request.requestId}`)}
              {mode === 'buttons' ? (
                <Box flexDirection="row" gap={1}>
                  <Button
                    key={`allow-${request.requestId}`}
                    label="Allow"
                    hotkey="a"
                    variant="primary"
                    onPress={() => void answerRequest($, request, 'allow')}
                  />
                  <Button
                    key={`deny-${request.requestId}`}
                    label="Deny"
                    hotkey="d"
                    onPress={() => void answerRequest($, request, 'deny')}
                  />
                </Box>
              ) : (
                noButtonsView({ Box, Text, Code }, mode, bypassed, now, `answer-in-window-${request.requestId}`)
              )}
            </Box>
          )}
          {request === undefined && session.phase === 'waiting' && knownCalls !== undefined &&
            pendingView(
              { Box, Text, Code },
              knownCalls === 'unreadable' ? knownCalls : fitPendingCalls(knownCalls, PENDING_PREVIEW_BUDGET),
              isOn || !isRemoteApproveEnabled
                ? "that session's window (click its name)"
                : "that session's window (click its name), or turn on remote approve (r) for permission prompts",
              `pending-${session.sessionId}`,
            )}
          {request === undefined && session.phase === 'waiting' && knownCalls === undefined && (
            <Text dimColor wrap="wrap">
              {session.isFlagged
                ? `${session.waitingFor ?? 'Something'} in that session's window (click its name).`
                : isOn || !isRemoteApproveEnabled
                ? `Waiting for ${session.waitingFor ?? 'you'}: answer it in that session's window (click its name).`
                : `Waiting for ${session.waitingFor ?? 'you'}: answer it in that session's window (click its name), or turn on remote approve (r) for permission prompts.`}
            </Text>
          )}
          {!session.isSelf && Input !== undefined && (
            <Box flexDirection="column" marginTop={1}>
              <Text color={AGENT_COLOR} bold>
                ✉ Message this session
              </Text>
              <Box borderStyle="round" borderColor={AGENT_COLOR} paddingX={1}>
                <Input
                  key={`reply-${session.sessionId}-${round}`}
                  placeholder={`Type a message for ${session.name}, Enter sends…`}
                  submitLabel="Send"
                  onSubmit={value => void sendReply($, session, value)}
                />
              </Box>
            </Box>
          )}
        </Box>
      )
    }

    // Working sessions spin, waiting ones blink '!', done ones show a dot.
    const marker = (session: MonitoredSession) => {
      if (session.phase === 'working') return { glyph: spinnerGlyph(frame), isDim: false }
      if (session.phase === 'waiting') return { glyph: '!', isDim: !isLit }
      return { glyph: '●', isDim: false }
    }

    const row = (session: MonitoredSession, keyPrefix: string, indent: number) => {
      const style = PHASE_STYLE[session.phase]
      const mark = marker(session)
      const asking = session.phase === 'waiting' ? pendingLabel(known[session.sessionId]) : undefined
      const detail =
        asking !== undefined
          ? `needs you: ${asking}`
          : session.phase === 'waiting' && session.waitingFor
            ? session.waitingFor
            : (session.activity ?? style.label)
      const agentNote =
        session.agentCount > 0 ? ` · ${session.agentCount} agent${session.agentCount === 1 ? '' : 's'}` : ''
      return (
        <Box key={`${keyPrefix}-${session.sessionId}`} flexDirection="row" marginLeft={indent} marginTop={1}>
          <Button
            key={`${keyPrefix}-expand-${session.sessionId}`}
            label={chosen === session.sessionId ? '▾' : '▸'}
            plain
            onPress={() => void select(session.sessionId)}
          />
          <Text color={style.color} bold={!mark.isDim} dimColor={mark.isDim}>
            {' '}
            {mark.glyph}{' '}
          </Text>
          {session.isSelf && (
            <Text>
              <Text backgroundColor={AGENT_COLOR} color={SELF_BADGE_TEXT} bold>
                {' THIS '}
              </Text>
              <Text> </Text>
            </Text>
          )}
          <Button
            key={`${keyPrefix}-btn-${session.sessionId}`}
            label={session.name}
            plain
            dimColor={session.phase === 'done'}
            onPress={() => void openTerminal($, session)}
          />
          <Text> </Text>
          <Button
            key={`${keyPrefix}-view-${session.sessionId}`}
            label="≡"
            plain
            dimColor
            onPress={() => void openViewer($, session)}
          />
          <Text wrap="truncate-end">
            {session.model !== undefined && <Text color={MODEL_COLOR}>{`  ${session.model}`}</Text>}
            <Text color={style.color} dimColor={session.phase === 'done'}>{`  ${detail}`}</Text>
            <Text dimColor>
              {` · ${formatAge(session.since, now)}${agentNote}`}
              {session.startedAt > 0 ? ` · up ${formatAge(session.startedAt, now)}` : ''}
            </Text>
          </Text>
        </Box>
      )
    }

    const progress = (session: MonitoredSession, indent: number) => {
      if (session.tasks.length === 0 && session.agents.length === 0 && session.workflows.length === 0) return null
      const list = taskWindow(session.tasks, MAX_TASKS_SHOWN)
      const id = session.sessionId
      return (
        <Box key={`progress-${id}`} flexDirection="column" marginLeft={indent + 4}>
          {session.workflows.map(run => {
            const view = workflowView(run)
            return (
              <Box key={`wf-${id}-${run.runId}`} flexDirection="column">
                <Text wrap="truncate-end">
                  <Text color={AGENT_COLOR}>◇ </Text>
                  <Text bold>{run.name}</Text>
                  <Text dimColor>
                    {'  '}
                    {view.phasesDone} of {view.phases.length} phase{view.phases.length === 1 ? '' : 's'} done
                  </Text>
                </Text>
                {view.phases.map(phase => (
                  <Box key={`wf-${id}-${run.runId}-${phase.number}`} flexDirection="column">
                    <Text wrap="truncate-end">
                      {phase.status === 'completed' && (
                        <Text color={PHASE_STYLE.done.color} dimColor>
                          [✓] {phase.number}. {phase.title}
                        </Text>
                      )}
                      {phase.status === 'in_progress' && (
                        <Text color={PHASE_STYLE.working.color} bold>
                          [◐] {phase.number}. {phase.title} {phase.done}/{phase.total}
                        </Text>
                      )}
                      {phase.status === 'pending' && (
                        <Text>
                          [ ] {phase.number}. {phase.title}
                        </Text>
                      )}
                    </Text>
                    {phase.status === 'in_progress' &&
                      view.currentAgents.map(agent => (
                        <Text key={`wf-${id}-${run.runId}-${agent.key}`} wrap="truncate-end">
                          {'      '}
                          {agent.isDone ? (
                            <Text color={PHASE_STYLE.done.color}>✓ </Text>
                          ) : (
                            <Text color={PHASE_STYLE.working.color}>● </Text>
                          )}
                          <Text dimColor={agent.isDone}>{agent.label}</Text>
                        </Text>
                      ))}
                  </Box>
                ))}
              </Box>
            )
          })}
          {list.total > 0 && (
            <Text key={`tasks-${id}`} dimColor={list.done === list.total}>
              <Text bold color={list.done === list.total ? PHASE_STYLE.done.color : undefined}>
                {list.done} of {list.total}
              </Text>{' '}
              queued task{list.total === 1 ? '' : 's'} done
            </Text>
          )}
          {list.done < list.total &&
            list.shown.map(task => (
              <Text key={`task-${id}-${task.id}`} wrap="truncate-end">
                {task.status === 'completed' && (
                  <Text color={PHASE_STYLE.done.color} dimColor>
                    [✓] {task.number}. {task.title}
                  </Text>
                )}
                {task.status === 'in_progress' && (
                  <Text color={PHASE_STYLE.working.color} bold>
                    [◐] {task.number}. {task.title}
                  </Text>
                )}
                {task.status === 'pending' && (
                  <Text>
                    [ ] {task.number}. {task.title}
                  </Text>
                )}
              </Text>
            ))}
          {list.done < list.total && list.hidden > 0 && (
            <Text dimColor>
              {'    '}… {list.hidden} finished task{list.hidden === 1 ? '' : 's'} hidden
            </Text>
          )}
          {session.agents.map(agent => (
            <Box key={`agent-${id}-${agent.id}`} flexDirection="column">
              <Text wrap="truncate-end">
                <Text color={AGENT_COLOR}>◆ </Text>
                <Text bold>{agent.type}</Text>
                <Text>: {agent.description}</Text>
                <Text dimColor>
                  {'  '}
                  {agent.toolUses} tool use{agent.toolUses === 1 ? '' : 's'} · {formatAge(agent.startedAt, now)}
                </Text>
              </Text>
              {agent.lastActivity !== undefined && (
                <Text dimColor wrap="truncate-end">
                  {'  ↳ '}
                  {agent.lastActivity}
                </Text>
              )}
            </Box>
          ))}
        </Box>
      )
    }

    // Rate-limit windows, this session's context fill, shells and ports, with how old the readings are.
    const statusRow = () => {
      const limits = status.limits.map(limit => ({ limit, view: formatLimit(limit, now) }))
      const measured = limits.filter(item => !item.view.isRolledOver).map(item => item.limit.measuredAt)
      const extras = [
        ...(status.contextPercent !== undefined ? [`ctx ${Math.round(status.contextPercent)}%`] : []),
        `${status.shells} shell${status.shells === 1 ? '' : 's'}`,
        ...(status.ports !== undefined ? [`${status.ports} port${status.ports === 1 ? '' : 's'}`] : []),
      ]
      return (
        <Box key="status-footer" flexDirection="column" marginTop={1}>
          <Text dimColor>{'─'.repeat(Math.max(10, e.props.bodyColumns - 2))}</Text>
          <Box flexDirection="row" justifyContent="space-between" columnGap={2}>
            <Text wrap="truncate-end">
              {limits.length === 0 && <Text dimColor>no rate-limit reading yet · </Text>}
              {limits.map(({ limit, view }) => (
                <Text key={`limit-${limit.kind}`}>
                  <Text color={view.color} bold={view.color !== undefined} dimColor={view.isRolledOver}>
                    {view.text}
                  </Text>
                  <Text dimColor> · </Text>
                </Text>
              ))}
              <Text dimColor>{extras.join(' · ')}</Text>
            </Text>
            {measured.length > 0 && <Text dimColor>{`as of ${formatAge(Math.min(...measured), now)} ago`}</Text>}
          </Box>
        </Box>
      )
    }

    return (
      <Box flexDirection="column" paddingX={1} backgroundColor={PANE_BG} minHeight={e.props.scroll.bodyRows}>
        <Text bold color={AGENT_COLOR}>
          S E S S I O N S
        </Text>
        <Box flexDirection="row" columnGap={3} flexWrap="wrap" marginTop={1}>
          {(['waiting', 'working', 'done'] as const).map(phase => (
            <Text key={`count-${phase}`}>
              <Text color={PHASE_STYLE[phase].color}>{PHASE_STYLE[phase].glyph} </Text>
              <Text bold color={PHASE_STYLE[phase].color}>
                {counts[phase]}
              </Text>
              <Text> {phase === 'waiting' ? 'need you' : PHASE_STYLE[phase].label}</Text>
            </Text>
          ))}
          <Text>
            <Text color={agents.color}>◆ </Text>
            <Text bold color={agents.color}>
              {agents.label}
            </Text>
          </Text>
        </Box>
        {isRemoteApproveEnabled ? (
          <Box flexDirection="row" marginTop={1}>
            <Text color={isOn ? PHASE_STYLE.done.color : undefined} bold={isOn} dimColor={!isOn}>
              {'[ '}
            </Text>
            <Text color={isOn ? PHASE_STYLE.done.color : undefined} dimColor={!isOn}>
              {isOn ? '◉ ' : '○ '}
            </Text>
            <Button
              key="remote-approve"
              label={`Remote approve ${isOn ? 'on' : 'off'}`}
              plain
              hotkey="r"
              dimColor={!isOn}
              onPress={() => void toggleRemoteApprove($)}
            />
            <Text color={isOn ? PHASE_STYLE.done.color : undefined} bold={isOn} dimColor={!isOn}>
              {' ]'}
            </Text>
          </Box>
        ) : (
          <Box marginTop={1}>
            <Text dimColor wrap="wrap">
              Remote approve is off in /config (session-monitor.remoteApprove)
            </Text>
          </Box>
        )}
        {mode === 'bypassed' && (
          <Box flexDirection="column">
            <Text color="yellow" wrap="wrap">
              {`Bypassed by another plugin's permission check ${formatAge(bypassed, now)} ago: answer permission prompts in each session's window.`}
            </Text>
            <Button key="retry-remote-approve" label="Offer Allow again" onPress={() => void retryRemoteApprove($)} />
          </Box>
        )}
        <Box marginTop={1}>
          <Text dimColor>{'─'.repeat(Math.max(10, e.props.bodyColumns - 2))}</Text>
        </Box>

        {list.length === 0 && (
          <Box marginTop={1}>
            <Text dimColor>No running Claude Code sessions found.</Text>
          </Box>
        )}

        {repos.map(node => {
          const single = node.isCollapsed ? node.worktrees[0] : undefined
          const isOutsideGit = !node.isRepo && node.worktrees.every(tree => tree.sessions.every(s => s.repo === null))
          const sessionRows = (sessions: readonly MonitoredSession[], indent: number) =>
            sessions.map(session => (
              <Box key={`session-wrap-${session.sessionId}`} flexDirection="column">
                {row(session, 'session', indent)}
                {progress(session, indent)}
                {chosen === session.sessionId && details(session, indent)}
              </Box>
            ))
          return (
            <Box key={`repo-${node.key}`} flexDirection="column" marginTop={1} marginBottom={1}>
              <Text bold wrap="truncate-end">
                <Text color={PHASE_STYLE[groupPhase(node.counts)].color}>▍</Text>
                {node.label}
                {single !== undefined && node.isRepo && (
                  <Text>
                    <Text color={BRANCH_COLOR}>{`  ${branchLabel(single)}`}</Text>
                    <Text dimColor>{single.isPrimary ? '' : `  ⑂ ${baseName(single.path)}`}</Text>
                  </Text>
                )}
                {isOutsideGit && <Text dimColor>{'  (not a git repo)'}</Text>}
                <Text dimColor>
                  {'  ·  '}
                  {node.sessionCount} session{node.sessionCount === 1 ? '' : 's'}
                </Text>
              </Text>
              {single !== undefined
                ? sessionRows(single.sessions, 2)
                : node.worktrees.map(tree => (
                    <Box key={`tree-${node.key}-${tree.path}`} flexDirection="column">
                      <Box flexDirection="row" marginLeft={2} marginTop={1}>
                        <Text wrap="truncate-end">
                          <Text bold color={BRANCH_COLOR}>
                            {branchLabel(tree)}
                          </Text>
                          <Text dimColor>{tree.isPrimary ? '  [primary]' : `  ⑂ ${baseName(tree.path)}`}</Text>
                          <Text color={FAINT_TEXT}>{`  ${shortPath(tree.path, home)}`}</Text>
                        </Text>
                      </Box>
                      {sessionRows(tree.sessions, 4)}
                    </Box>
                  ))}
            </Box>
          )
        })}

        <Box flexGrow={1} />
        {statusRow()}
      </Box>
    )
  })

  // A session's live transcript: header, the newest rows that fit, then a box to message the session.
  on('ui.render', { component: 'Pane', requestId: /^sv-/ }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Button, Markdown, Code } = ui
    const Input = 'Input' in ui ? ui.Input : undefined
    const id = e.requestId
    const state = await read($, memberOf(viewer, { requestId: id }))
    const header = state.header
    const rule = <Text dimColor>{'─'.repeat(Math.max(10, e.props.bodyColumns - 2))}</Text>
    const toggle = (key: string) =>
      update($, memberOf(viewer, { requestId: id }), current => {
        const { [key]: wasOpen, ...rest } = current.expanded
        return { ...current, expanded: wasOpen === true ? rest : { ...rest, [key]: true as const } }
      })
    const focusTerminal = async () => {
      const session = (await read($, sessions)).find(one => one.sessionId === state.sessionId)
      if (session !== undefined) await openTerminal($, session)
      else $.ui.toast('That session is no longer running')
    }

    // The request as the last poll saw it, while it is still pending: one answered in the Sessions pane
    // or another viewer leaves the shared list at once, and its buttons go with it.
    const pending = await read($, requests)
    const request =
      state.request !== undefined && pending.some(one => one.requestId === state.request?.requestId) ? state.request : undefined
    const preview = request !== undefined && request.questions === undefined ? previewOf(request) : undefined
    const bypassed = await read($, bypassedAt)
    const now = Date.now()
    const mode = approveMode(isRemoteApproveEnabled, bypassed, now)
    // Waiting on a permission prompt with no request file: the calls its rows show running, or, while its
    // tail is not live, what the last poll found.
    const calls =
      request === undefined && header?.phase === 'waiting' && isPermissionWait(header.waitingFor, header.isFlagged)
        ? state.status === 'live' && state.rows.length > 0
          ? pendingFromRows(state.rows, state.isStartCut === true, previewForCall, header.waitingSince)
          : (await read($, pendingCallsAtom))[state.sessionId]
        : undefined
    const fitted = calls === undefined || calls === 'unreadable' ? calls : fitPendingCalls(calls, PENDING_PREVIEW_BUDGET)
    // A preview shown takes its room from the rows, so the pane stays under its tree cap.
    const { shown, hidden, newer } = windowRows(
      state.rows,
      VIEWER_BUDGET - (preview?.size ?? 0) - (fitted === undefined || fitted === 'unreadable' ? 0 : fitted.size),
      state.expanded,
      state.isFollowing ? undefined : state.pinnedKey,
    )
    const earlier = hidden + state.hiddenRows

    const transcriptRow = (row: TranscriptRow) => {
      const key = `row:${row.key}`
      const isOpen = state.expanded[row.key] === true
      switch (row.kind) {
        case 'prompt':
          return (
            <Box
              key={key}
              borderStyle="round"
              borderColor={row.isPlugin ? FAINT_TEXT : AGENT_COLOR}
              paddingX={1}
              marginTop={1}
            >
              <Text wrap="wrap">{row.text}</Text>
            </Box>
          )
        case 'text':
          return (
            <Box key={key} marginTop={1} paddingX={1}>
              <Markdown text={row.text} />
            </Box>
          )
        case 'thinking':
          return (
            <Box key={key} flexDirection="column" paddingX={1}>
              <Button
                key={`think-${row.key}`}
                label={`${isOpen ? '▾' : '▸'} Thinking`}
                plain
                dimColor
                onPress={() => void toggle(row.key)}
              />
              {isOpen && row.text !== '' && <Markdown text={row.text} dimColor />}
            </Box>
          )
        case 'tool': {
          const color =
            row.status === 'error' ? 'red' : row.status === 'running' ? PHASE_STYLE.working.color : PHASE_STYLE.done.color
          return (
            <Box key={key} flexDirection="column" paddingX={1}>
              <Box flexDirection="row">
                <Text color={color}>{row.status === 'running' ? '◐ ' : row.status === 'error' ? '✗ ' : '● '}</Text>
                <Button
                  key={`tool-${row.key}`}
                  label={`${isOpen ? '▾' : '▸'} ${row.label}`}
                  plain
                  onPress={() => void toggle(row.key)}
                />
                {row.added !== undefined && <Text color="green">{`  +${row.added}`}</Text>}
                {row.removed !== undefined && <Text color="red">{` -${row.removed}`}</Text>}
              </Box>
              {row.status === 'error' && !isOpen && row.detail !== undefined && (
                <Text color="red" wrap="truncate-end">
                  {`    ${row.detail}`}
                </Text>
              )}
              {isOpen && row.diff !== undefined && <Code source={row.diff} format="diff" wrap="truncate-end" />}
              {isOpen && row.detail !== undefined && (
                <Text color={row.status === 'error' ? 'red' : FAINT_TEXT} wrap="wrap">
                  {row.detail}
                </Text>
              )}
            </Box>
          )
        }
        case 'worked':
          return (
            <Text key={key} dimColor>
              {`  Worked for ${formatDuration(row.ms)}`}
            </Text>
          )
        case 'peer':
          return (
            <Box key={key} flexDirection="column" borderStyle="round" borderColor={AGENT_COLOR} paddingX={1} marginTop={1}>
              <Text color={AGENT_COLOR} bold>{`Message from ${row.from}`}</Text>
              <Text wrap="wrap">{row.text}</Text>
            </Box>
          )
        case 'notice':
          return (
            <Text key={key} color={row.isWarning ? 'yellow' : FAINT_TEXT} wrap="wrap">
              {`  ${row.text}`}
            </Text>
          )
      }
    }

    const style = header !== undefined ? PHASE_STYLE[header.phase] : undefined
    const facts = header === undefined
      ? ['no longer running']
      : [header.repoLabel, header.branch, header.model, header.permissionMode].filter(
          (part): part is string => part !== undefined,
        )

    return (
      <Box flexDirection="column" paddingX={1} backgroundColor={PANE_BG} minHeight={e.props.scroll.bodyRows}>
        <Box flexDirection="row" justifyContent="space-between" columnGap={2} flexWrap="wrap">
          <Text wrap="truncate-end">
            {style !== undefined && header !== undefined && (
              <Text color={style.color} bold>{`${header.phase === 'waiting' ? '!' : style.glyph} `}</Text>
            )}
            <Text bold>{header?.name ?? state.sessionId}</Text>
            <Text dimColor>{`  ${facts.join(' · ')}`}</Text>
          </Text>
          {/* In a pane too narrow for the three, each wraps whole rather than being squeezed to a column of letters. */}
          <Box flexDirection="row" columnGap={1} flexWrap="wrap">
            <Button key="viewer-terminal" label="terminal" plain onPress={() => void focusTerminal()} />
            <Button
              key="viewer-end"
              label={state.isFollowing ? 'following' : 'end'}
              plain
              hotkey="e"
              dimColor={state.isFollowing}
              onPress={() =>
                void (async () => {
                  await update($, memberOf(viewer, { requestId: id }), current => {
                    const { pinnedKey: _pinned, ...rest } = current
                    return { ...rest, isFollowing: true }
                  })
                  await $.ui.scroll({ in: id, to: 'end' })
                })()
              }
            />
            <Button key="viewer-close" label="close" plain hotkey="x" onPress={() => void $.ui.close({ id })} />
          </Box>
        </Box>
        {rule}
        {earlier > 0 && <Text dimColor>{`… ${earlier} earlier row${earlier === 1 ? '' : 's'} not shown`}</Text>}
        {state.status === 'missing' && (
          <Text dimColor>No transcript found for this session yet; looking again shortly.</Text>
        )}
        {state.status === 'opening' && <Text dimColor>Reading the transcript…</Text>}
        {state.status !== 'missing' && state.status !== 'opening' && shown.length === 0 && (
          <Text dimColor>Nothing in this transcript yet.</Text>
        )}
        {shown.map(transcriptRow)}
        {newer > 0 && (
          <Text dimColor>{`… ${newer} newer row${newer === 1 ? '' : 's'} below; press e for the end`}</Text>
        )}
        {header?.phase === 'working' && (
          <Text color={PHASE_STYLE.working.color} dimColor>
            {'  ◐ Working…'}
          </Text>
        )}
        <Box flexGrow={1} />
        {rule}
        {request !== undefined && request.questions === undefined && (
          <Box key="viewer-request" flexDirection="column">
            <Text color="yellow" wrap="truncate-end">{`needs you: ${request.tool} ${request.summary}`}</Text>
            {preview !== undefined && previewView({ Box, Text, Code }, preview, `viewer-preview-${request.requestId}`)}
            {mode === 'buttons' ? (
              <Box flexDirection="row" gap={1}>
                <Button
                  key={`viewer-allow-${request.requestId}`}
                  label="Allow"
                  hotkey="a"
                  variant="primary"
                  onPress={() => void answerFromViewer($, id, request, 'allow')}
                />
                <Button
                  key={`viewer-deny-${request.requestId}`}
                  label="Deny"
                  hotkey="d"
                  onPress={() => void answerFromViewer($, id, request, 'deny')}
                />
              </Box>
            ) : (
              noButtonsView({ Box, Text, Code }, mode, bypassed, now, `viewer-answer-in-window-${request.requestId}`)
            )}
          </Box>
        )}
        {request?.questions !== undefined && (
          <Text color="yellow" wrap="wrap">{`needs you: ${request.summary} (answer it in /session-monitor or its terminal)`}</Text>
        )}
        {request === undefined && header?.phase === 'waiting' && fitted !== undefined &&
          pendingView({ Box, Text, Code }, fitted, 'its terminal', 'viewer-pending')}
        {request === undefined && header?.phase === 'waiting' && fitted === undefined && (
          <Text color="yellow" wrap="wrap">{`needs you: ${header.waitingFor ?? 'something'} in its terminal`}</Text>
        )}
        {header !== undefined && !header.isSelf && Input !== undefined && (
          <Box borderStyle="round" borderColor={AGENT_COLOR} paddingX={1}>
            <Input
              key={`viewer-reply-${id}-${state.draftRound}`}
              placeholder={`Message ${header.name}, Enter sends…`}
              submitLabel="Send"
              onSubmit={value => void sendFromViewer($, id, state.sessionId, header.name, value)}
            />
          </Box>
        )}
      </Box>
    )
  })
}
