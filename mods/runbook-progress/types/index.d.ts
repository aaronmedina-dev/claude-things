// The Run status table's words for a step, as /runbook writes them.
export type StepStatus = 'pending' | 'in progress' | 'done' | 'blocked' | 'skipped' | 'failed'

export type Step = {
  /** The table's Step cell (`2.2`, `N+1`), which the step's `### 2.2 ...` heading starts with. */
  id: string
  what: string
  status: StepStatus
  /** The table's When cell as written (`2026-11-16 22:10 ACDT`), or empty. */
  when: string
  /** The 1-based line of the step's `###` heading, when the runbook has one. */
  line?: number
}

export type Phase = {
  /** The `##` heading the steps sit under, without a trailing parenthesis (`Phase 2: The golden AMI`). */
  title: string
  line?: number
  /** Indexes into the runbook's steps, in table order. */
  steps: number[]
}

export type Runbook = {
  title: string
  steps: Step[]
  phases: Phase[]
  /** The line above the table that says where the run is (`Current step: ...`), markdown removed. */
  summary: string
  openIssues: number
  /** Lines to open the runbook at: its Run status heading and its Issues log heading. */
  statusLine?: number
  issuesLine?: number
}

export type Followed = {
  /** Absolute path of the runbook .md. */
  path: string
  mtimeMs: number
  runbook: Runbook
  /** When this mod first saw each step `in progress`, for a step whose When cell does not say. */
  seenRunning: Record<string, number>
}

// What Claude reported about a step under way through the `step` tool.
export type Report = { done?: number; total?: number; note?: string; at: number }

export type Costume = 'detective' | 'police' | 'architect' | 'hammer' | 'hardhat' | 'racer' | 'maestro' | 'plain'

declare module 'claude-code' {
  interface PluginState {
    'runbook-progress': {
      followed: Shaped<Followed | null>
      reports: Record<string, Report>
      now: number
    }
  }
}
