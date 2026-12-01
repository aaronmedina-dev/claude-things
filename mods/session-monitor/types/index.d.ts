export type SessionPhase = 'waiting' | 'working' | 'done'

export type MonitoredSession = {
  pid: number
  sessionId: string
  cwd: string
  name: string
  phase: SessionPhase
  waitingFor?: string
  // What a working session is doing when it is not its own turn, e.g. 'shell running'.
  activity?: string
  isFlagged?: boolean
  since: number
  // When the session started, from the registry; 0 when the registry entry has none.
  startedAt: number
  isSelf: boolean
  agentCount: number
  tasks: SessionTask[]
  agents: AgentActivity[]
  workflows: WorkflowRun[]
  // Short label ('opus-5.5'). From the session's own report, or else the last model its transcript names,
  // which lags a /model switch until its next reply.
  model?: string
  modelSource?: 'report' | 'transcript'
  // undefined: not known yet; null: the session's directory is not in a git repository.
  repo?: RepoInfo | null
  // The last permission mode the session's transcript recorded.
  permissionMode?: string
}

export type PendingQuestion = {
  question: string
  header: string
  options: string[]
  multiSelect: boolean
}

export type PendingRequest = {
  requestId: string
  sessionId: string
  tool: string
  summary: string
  createdAt: number
  questions?: PendingQuestion[]
  input?: unknown
  inputTruncated?: boolean
}

// One part of a request's preview: a one-line title, then prose or code (`format` 'diff' for hunks);
// `warning` a line drawn in red above them.
export type PreviewBlock = {
  title: string
  warning?: string
  text?: string
  code?: string
  format?: 'source' | 'diff'
  path?: string
  language?: string
  startLine?: number
}

/*
 * What a permission request card shows above its buttons. `cut` says what the preview's own cap left
 * out; `isInputTruncated` that the request file itself carries a clipped input; `hasHiddenChars` that
 * the input holds control or invisible characters, shown as symbols. `size` is roughly what it costs
 * the drawing, in characters.
 */
export type RequestPreview = {
  blocks: PreviewBlock[]
  cut?: string
  isInputTruncated: boolean
  hasHiddenChars: boolean
  size: number
}

/*
 * A main-thread call the transcript shows still running: what a session waiting on a permission prompt
 * with no request file is most likely asking about. `summary` is short ('Edit icon.svg'); `preview` is
 * left out when the call carries no input or a card has no room left for it.
 */
/*
 * A main-thread call a session waiting on a permission prompt may be asking about. `isUnconfirmed`: it
 * started before the session began waiting, so it may be past its permission check and running, with
 * the prompt coming from elsewhere (a subagent, a hook).
 */
export type PendingCall = { toolUseId: string; tool: string; summary: string; preview?: RequestPreview; isUnconfirmed?: true }

// The calls found, or 'unreadable' when the record that would hold them was cut off by the read.
export type PendingCalls = PendingCall[] | 'unreadable'

export type TaskStatus = 'pending' | 'in_progress' | 'completed'

export type SessionTask = { id: string; title: string; status: TaskStatus; activeForm?: string }

export type WorkflowAgent = { key: string; label: string; phase?: string; isDone: boolean }

export type WorkflowRun = { runId: string; name: string; phases: string[]; agents: WorkflowAgent[] }

export type AgentProgress = { toolUses: number; lastActivity?: string; startedAt: number }

export type AgentActivity = AgentProgress & { id: string; description: string; type: string }

// The git worktree a session runs in. `key` (the shared git dir) is the same for every worktree of one
// repository; `gitDir` is this worktree's own. `shortSha` is set only on a detached HEAD.
export type RepoInfo = {
  key: string
  label: string
  worktreePath: string
  gitDir: string
  isPrimary: boolean
  branch: string | null
  shortSha?: string
}

export type RateLimitReading = { kind: string; percentUsed: number; resetsAt?: string }

export type UsageReading = { rateLimits: RateLimitReading[]; contextPercent?: number; measuredAt: number }

// One rate-limit window as the freshest session measured it. Rate limits are the account's, so any
// session's reading stands for all of them.
export type LimitWindow = RateLimitReading & { measuredAt: number }

// The pane's last row. `shells` counts sessions running a background shell. `ports` is left out unless
// the showPorts option is on and a scan with lsof has finished.
export type StatusFooter = {
  limits: LimitWindow[]
  contextPercent?: number
  shells: number
  ports?: number
}

// A report written by an older version of the mod has none of the optional fields; `modVersion` is 2
// from the version that added them. Every field is read from the engine as the poll runs, never from a
// classic hook, which a policy plugin above may answer and so pass this mod by.
export type AgentReport = {
  sessionId: string
  running: number
  updatedAt: number
  tasks: SessionTask[]
  agents: AgentActivity[]
  modVersion?: number
  model?: string
  cwd?: string
  root?: string
  // null: the cwd is not in a git repository.
  repo?: RepoInfo | null
  usage?: UsageReading
}

// Sessions in one git worktree. A non-git directory is one worktree of its own, with no branch.
export type WorktreeNode = {
  path: string
  branch: string | null
  shortSha?: string
  isPrimary: boolean
  sessions: MonitoredSession[]
  counts: Record<SessionPhase, number>
}

// Sessions in one repository, by worktree. `key` is the shared git dir, or 'cwd:' and the directory
// for a folder outside git. `isCollapsed`: one worktree (or no repo), so its sessions sit right under it.
export type RepoNode = {
  key: string
  label: string
  isRepo: boolean
  isCollapsed: boolean
  worktrees: WorktreeNode[]
  sessionCount: number
  counts: Record<SessionPhase, number>
}

export type ToolStatus = 'running' | 'done' | 'error'

// One row of a live transcript viewer, from the session's JSONL. `key` is the record's uuid and the
// block's index in it. Texts are held clipped, so the rows a viewer keeps stay small.
export type TranscriptRow =
  | { kind: 'prompt'; key: string; text: string; isPlugin?: boolean }
  | { kind: 'text'; key: string; text: string }
  | { kind: 'thinking'; key: string; text: string }
  | {
      kind: 'tool'
      key: string
      toolUseId: string
      tool: string
      label: string
      status: ToolStatus
      added?: number
      removed?: number
      // Unified-diff hunks of an edit; `detail` the call's input, or its error once it failed.
      diff?: string
      detail?: string
      // The call's input as capToolInput caps it, held only while it runs: a session waiting on a
      // permission prompt is asking about one of its running calls, which this lets a card preview.
      input?: unknown
      inputTruncated?: true
      // When the call's record was written (ms), held only while it runs.
      startedAt?: number
    }
  | { kind: 'worked'; key: string; ms: number }
  | { kind: 'peer'; key: string; from: string; text: string }
  | { kind: 'notice'; key: string; text: string; isWarning?: boolean }

// What a viewer's header says about its session; undefined once the session is gone.
export type ViewerHeader = {
  name: string
  phase: SessionPhase
  waitingFor?: string
  model?: string
  permissionMode?: string
  repoLabel?: string
  branch?: string
  startedAt: number
  isSelf: boolean
  // While waiting: when the wait began (ms), and whether it is a flag the session raised itself.
  waitingSince?: number
  isFlagged?: true
}

/*
 * One open transcript viewer pane ('sv-' and the session id). `offset` is how many bytes of the
 * transcript have been read, so a viewer shown again goes on from there; `hiddenRows` how many rows
 * fell off the front of `rows`. `request` is the session's pending permission or question, if any.
 * `pinnedKey` is the row first on screen when the person scrolled up; it stays first until they follow
 * the end again.
 */
export type ViewerState = {
  sessionId: string
  path?: string
  offset: number
  rows: TranscriptRow[]
  hiddenRows: number
  isFollowing: boolean
  pinnedKey?: string
  expanded: Record<string, true>
  status: 'opening' | 'live' | 'paused' | 'missing'
  header?: ViewerHeader
  request?: PendingRequest
  draftRound: number
  // The tail started inside a line that looks like an assistant record, so a call it held is unread.
  isStartCut?: true
}

export type AttentionReport = { sessionId: string; reason: string; since: number }

export type RemoteAnswer = { behavior: 'allow' | 'deny'; answers?: Record<string, string> }

declare module 'claude-code' {
  interface PluginState {
    'session-monitor': {
      sessions: MonitoredSession[]
      checkedAt: number
      requests: PendingRequest[]
      isRemoteApprove: boolean
      // When any session last saw another plugin's permission check pass remote approve by; 0 never.
      bypassedAt: number
      selected: string | null
      draftRound: number
      picks: Record<string, Record<string, string[]>>
      tasks: SessionTask[]
      agentProgress: Record<string, AgentProgress>
      // The band's "need you" count, shown or dimmed in turn while it is above zero.
      isBlinkOn: boolean
      // Advanced while a working session is in view in the shown pane; picks each spinner's glyph.
      spinnerFrame: number
      // Rate limits (freshest across sessions), this session's context fill, shells and ports.
      footer: StatusFooter
      // One per open transcript viewer, by its pane id, so a write to one redraws that pane alone.
      viewer: StateFamily<ViewerState>
      // By session id, for a session waiting on a permission prompt with no request file: its main-thread
      // calls still running, from its live viewer or a read made while its row is expanded. Absent when
      // not known; an empty list when none is running; 'unreadable' when the read cut the record off.
      pendingCalls: Record<string, PendingCalls>
    }
  }
}
