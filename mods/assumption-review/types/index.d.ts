export type Verdict = 'unset' | 'correct' | 'wrong'

export type Assumption = {
  id: string
  text: string
  verdict: Verdict
  correction: string
  isEditing: boolean
  editRound: number
}

export type Review = {
  turnId: string
  items: Assumption[]
}

declare module 'claude-code' {
  interface PluginState {
    'assumption-review': {
      review: Review | null
      isChecking: boolean
      isEnabled: boolean | null
    }
  }
}
