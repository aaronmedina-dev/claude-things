export type ItemStatus = 'pending' | 'in_progress' | 'completed'

export type PlanItem = {
  id: string
  title: string
  status: ItemStatus
  /** When it last turned in_progress, and when it turned completed. */
  startedAt?: number
  completedAt?: number
}

// Where a plan came from: the model's todo list, its task tools, this mod's `progress` tool, or a Workflow run.
export type PlanSource = 'todos' | 'tasks' | 'progress' | 'workflow'

export type Plan = {
  source: PlanSource
  title: string
  items: PlanItem[]
  startedAt: number
  updatedAt: number
  isFinished: boolean
  /** A workflow's total is the agents started so far: it can still grow, so no ETA is given. */
  isOpenEnded?: true
  /** A workflow's phase names, from its script's `meta.phases`. */
  phases?: string[]
  /** A workflow's Workflow tool call, which its agents' spawns carry as `tool_use_id`, and its run id. */
  key?: string
  runId?: string
}

export type Plans = Partial<Record<PlanSource, Plan>>

export type Costume = 'detective' | 'police' | 'architect' | 'hammer' | 'hardhat' | 'racer' | 'maestro' | 'plain'

// `parked`: its turn is over and the engine holds it for background work it left behind (a shell, a monitor).
export type RunStatus = 'running' | 'waiting' | 'parked' | 'done' | 'failed' | 'stopped'

export type AgentRun = {
  id: string
  parentId?: string
  type: string
  description: string
  model: string
  effort?: string
  costume: Costume
  isBackground: boolean
  workflowRunId?: string
  /** The Workflow or Agent tool call that started it. */
  toolUseId: string
  /** The plan item number its description starts with (`3: Wire the CLI`), when it has one. */
  task?: number
  status: RunStatus
  startedAt: number
  endedAt?: number
  failReason?: string
  contextTokens: number
  contextMax: number
  tokens: number
  /** Estimated from tokens; undefined once a request ran on a model with no known price. */
  costUsd?: number
  requests: number
  /** Self-reported through the `step` tool, when `stepReports` is on. */
  stepDone?: number
  stepTotal?: number
  stepNote?: string
}

export type RateLimit = { kind: string; percentUsed: number; resetsAt?: string }

export type Usage = {
  /** The engine's own ledger for the whole session, main loop and agents together. */
  costUsd?: number
  rateLimits: RateLimit[]
  contextTokens?: number
  contextWindow?: number
  contextPercent?: number
  /** The main loop's model and effort, from its last model request. */
  model?: string
  effort?: string
  measuredAt: number
}

export type Panel = {
  isDoneCollapsed: boolean
  /** The plan title the panel last opened by itself for, so it opens once per plan. */
  autoOpenedFor: string
  /** The plan title the person dismissed the bar for. */
  dismissedFor: string
  /** Set once the host refuses to show an agent in its main view: the ↗ buttons go for the session. */
  isViewRefused: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'rizz-progress': {
      plans: Plans
      agents: AgentRun[]
      usage: Usage
      panel: Panel
      sessionStartedAt: number
      now: number
      /** True from the start of a main-loop turn to its end: the main session is working. */
      isMainWorking: boolean
    }
  }
}
