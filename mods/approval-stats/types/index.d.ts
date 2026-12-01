export type Decision = 'approved' | 'denied'

export type Period = 'day' | 'week' | 'month'

export type ApprovalEvent = { at: number; tool: string; decision: Decision; waitMs: number; project: string }

export type Bucket = { label: string; start: number; approved: number; denied: number; waitMs: number }

declare module 'claude-code' {
  interface PluginState {
    'approval-stats': {
      events: ApprovalEvent[]
      period: Period
      isDemo: boolean
    }
  }
}
