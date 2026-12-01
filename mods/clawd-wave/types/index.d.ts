// One drawn moment of Clawd: three sprite rows, how far it has walked from the left
// edge, and what sits beside it (a speech bubble, or a small mark like zZ or ♪).
export type Scene = {
  sprite: readonly string[]
  x: number
  say: string | null
  mark: string | null
  // Set while Clawd uses portals: then the band is drawn from its left edge by `compose` (in lib.ts),
  // and `sprite` and `x` are ignored.
  stage?: Stage
}

export type PortalKind = 'side' | 'floor' | 'ceiling'

// A portal at a column of the band; frame 0 is a speck, 2 and 3 are fully open (and alternate).
export type Portal = { kind: PortalKind; x: number; frame: 0 | 1 | 2 | 3 }

// Where Clawd's cells may show, in band columns and rows: left <= column < right, top <= row < bottom.
export type Clip = { left?: number; right?: number; top?: number; bottom?: number }

// Clawd (null while between portals) at a column that may run off the band's left edge, shifted down
// by dy rows (up when negative), and the portals drawn over it.
export type Stage = {
  clawd: { sprite: readonly string[]; x: number; dy: number; clip?: Clip } | null
  portals: Portal[]
}

declare module 'claude-code' {
  interface PluginState {
    // null while Clawd is hidden.
    'clawd-wave': { scene: Scene | null }
  }
}
