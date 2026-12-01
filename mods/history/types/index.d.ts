export type HistoryEntry = {
  sessionId: string
  cwd: string
  shortCwd: string
  title: string
  lastPrompt: string
  startedAt: number
  lastActiveAt: number
  isRunning: boolean
  isSelf: boolean
  resumeCommand: string
}

// A session whose transcript, or a subagent or workflow transcript under it, holds every searched word.
export type ContentHit = {
  snippet: string
  isInSubagent: boolean
}

declare module 'claude-code' {
  interface PluginState {
    history: {
      entries: HistoryEntry[]
      query: string
      // The words the last transcript search was for, and its hits by session id; they apply only
      // while the search box still holds those words.
      contentQuery: string
      contentHits: Record<string, ContentHit>
      isSearchingContents: boolean
      checkedAt: number
      isScanning: boolean
      selected: string | null
    }
  }
}
