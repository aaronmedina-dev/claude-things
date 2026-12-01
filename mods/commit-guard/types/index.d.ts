export type FileDecision = 'include' | 'exclude' | 'fix'

export type ReviewFinding = {
  kind: 'secret' | 'personal' | 'config' | 'ai' | 'style' | 'length'
  label: string
  line?: number
  value?: string
  // Numbered lines around the flagged one, as `snippet` in lib.ts makes them.
  snippet: string[]
}

// A flagged file, or (isMessage) the commit message or PR description, held as a card of its own.
// A message card carries the message itself (text, one entry per line) so the pane can show it whole.
export type ReviewFile = { path: string; findings: ReviewFinding[]; isMessage?: boolean; text?: string[] }

// What is held: a commit, or a PR being created or edited.
export type ReviewAction = 'commit' | 'pr'

// Who can see the repository once pushed: GitHub's answer, 'local' with no remote, 'unknown' when gh cannot say.
export type Visibility = 'public' | 'private' | 'internal' | 'local' | 'unknown'

// One held commit or PR under review in the pane.
export type Review = { id: string; action: ReviewAction; repo: string; command: string; files: ReviewFile[]; visibility?: Visibility }

// What the person chose in the pane's footer.
export type Outcome = 'commit' | 'send' | 'cancel'

declare module 'claude-code' {
  interface PluginState {
    'commit-guard': {
      review: Review | null
      decisions: Record<string, FileDecision>
      notes: Record<string, string>
      generalNote: string
      collapsed: Record<string, boolean>
      // Per file path (and '' for the general note): the round of the note box open for editing.
      editing: Record<string, number>
      outcome: Outcome | null
    }
  }
}
