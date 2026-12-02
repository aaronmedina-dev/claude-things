// How technical the reader is: 1 is new to technical work, 5 is a junior close to mid-level.
export type Level = 1 | 2 | 3 | 4 | 5

// The mode as this session holds it. It starts off in every session and is never stored across them.
export type Mode = {
  // The level in force, or null while the mode is off.
  level: Level | null
  // The level last used in this session, which a bare "/junior-mode on" returns to; null until one was.
  lastLevel: Level | null
}

declare module 'claude-code' {
  interface PluginState {
    'junior-mode': { mode: Mode }
  }
}
