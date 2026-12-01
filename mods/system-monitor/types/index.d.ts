// One reading of the machine: CPU busy percent, memory used and installed in bytes, and whether the
// internet answered (with its round trip when ping got through).
export type Sample = {
  cpu: number
  memUsed: number
  memTotal: number
  isOnline: boolean
  latencyMs: number | null
  sampledAt: number
}

declare module 'claude-code' {
  interface PluginState {
    // null until the first reading lands, and while the monitor is off.
    'system-monitor': { sample: Sample | null }
  }
}
