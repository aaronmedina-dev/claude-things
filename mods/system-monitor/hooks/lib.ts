import type { Sample } from '../types'

export const BAR_WIDTH = 10
// The widest row drawn: "RAM ██████████ 100% 48/48G".
export const PANEL_WIDTH = 26
// Clawd at its furthest walk (40) plus its sprite and longest speech bubble.
const CLAWD_WIDTH = 100
// Below this the panel goes under Clawd instead of beside it, so Clawd never wraps.
export const BESIDE_MIN_COLUMNS = CLAWD_WIDTH + PANEL_WIDTH + 2

const GIB = 1024 ** 3

// `iostat -n 0 -w 1 -c 2`: the last line is the second, one-second sample ("us sy id 1m 5m 15m").
export function parseCpu(iostat: string): number | undefined {
  const lines = iostat.trim().split('\n')
  const fields = (lines[lines.length - 1] ?? '').trim().split(/\s+/).map(Number)
  const [user, system, idle] = fields
  if (user === undefined || system === undefined || idle === undefined) return undefined
  if (![user, system, idle].every(Number.isFinite)) return undefined
  return Math.min(100, Math.max(0, user + system))
}

// Memory used as Activity Monitor counts it: app memory (anonymous less purgeable), wired, and what
// the compressor occupies.
export function parseMemoryUsed(vmStat: string): number | undefined {
  const pageSize = Number(/page size of (\d+) bytes/.exec(vmStat)?.[1])
  const pages = (label: string) => Number(new RegExp(`^${label}:\\s+(\\d+)\\.`, 'm').exec(vmStat)?.[1])
  const used =
    pages('Anonymous pages') - pages('Pages purgeable') + pages('Pages wired down') + pages('Pages occupied by compressor')
  if (!Number.isFinite(pageSize) || !Number.isFinite(used)) return undefined
  return used * pageSize
}

// `ping -c 1`: "round-trip min/avg/max/stddev = 2.473/2.473/2.473/nan ms".
export function parsePingMs(ping: string): number | undefined {
  const avg = /=\s*[\d.]+\/([\d.]+)\//.exec(ping)?.[1]
  return avg === undefined ? undefined : Math.round(Number(avg))
}

export function bar(percent: number, width = BAR_WIDTH): string {
  const filled = Math.round((Math.min(100, Math.max(0, percent)) / 100) * width)
  return '█'.repeat(filled) + '░'.repeat(width - filled)
}

export function levelColor(percent: number): string {
  if (percent >= 90) return 'red'
  if (percent >= 70) return 'yellow'
  return 'green'
}

export type Row = { label: string; text: string; color: string }

export function rows(sample: Sample): Row[] {
  const cpu = Math.round(sample.cpu)
  const ram = sample.memTotal > 0 ? Math.round((sample.memUsed / sample.memTotal) * 100) : 0
  const gb = (bytes: number) => Math.round(bytes / GIB)
  const net = !sample.isOnline
    ? { text: '○ offline', color: 'red' }
    : sample.latencyMs === null
      ? { text: '● online', color: 'green' }
      : { text: `● online ${sample.latencyMs}ms`, color: sample.latencyMs >= 200 ? 'yellow' : 'green' }
  return [
    { label: 'CPU', text: `${bar(cpu)} ${cpu}%`, color: levelColor(cpu) },
    { label: 'RAM', text: `${bar(ram)} ${ram}% ${gb(sample.memUsed)}/${gb(sample.memTotal)}G`, color: levelColor(ram) },
    { label: 'NET', ...net },
  ]
}

// The one-line form used under Clawd on a narrow band.
export function line(sample: Sample): Row[] {
  return rows(sample).map(row => ({ ...row, text: row.text.replace(/^[█░]+ /, '') }))
}
