export type Bin = 'list' | 'done' | 'trash' | 'archived'

export type Idea = {
  id: string
  text: string
  body: string
  bin: Bin
  createdAt: number
  updatedAt: number
}

export type Editing = { id: string; round: number }

declare module 'claude-code' {
  interface PluginState {
    'idea-jar': {
      ideas: Idea[]
      view: Bin
      editing: Editing | null
      selected: string | null
    }
  }
}
