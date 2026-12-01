import type { ApprovalEvent, Bucket, Decision, Period } from '../types'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export const BUCKET_COUNT: Record<Period, number> = { day: 14, week: 12, month: 12 }

function isDecision(value: unknown): value is Decision {
  return value === 'approved' || value === 'denied'
}

// One JSON object per line; a line cut mid-write or from another shape is skipped.
export function parseEvents(text: string): ApprovalEvent[] {
  const events: ApprovalEvent[] = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      const value = JSON.parse(line) as Partial<Record<keyof ApprovalEvent, unknown>>
      if (typeof value.at !== 'number' || !isDecision(value.decision)) continue
      events.push({
        at: value.at,
        decision: value.decision,
        tool: typeof value.tool === 'string' ? value.tool : '?',
        waitMs: typeof value.waitMs === 'number' && value.waitMs > 0 ? value.waitMs : 0,
        project: typeof value.project === 'string' ? value.project : '',
      })
    } catch {
      // Skipped; the rest of the file still counts.
    }
  }
  return events
}

export function serializeEvents(events: readonly ApprovalEvent[]): string {
  return events.map(event => JSON.stringify(event)).join('\n') + (events.length > 0 ? '\n' : '')
}

// Local midnight, local Monday or the local 1st, so buckets match the calendar the person lives in.
export function bucketStart(at: number, period: Period): number {
  const date = new Date(at)
  date.setHours(0, 0, 0, 0)
  if (period === 'week') date.setDate(date.getDate() - ((date.getDay() + 6) % 7))
  if (period === 'month') date.setDate(1)
  return date.getTime()
}

function previousStart(start: number, period: Period): number {
  const date = new Date(start)
  if (period === 'day') date.setDate(date.getDate() - 1)
  if (period === 'week') date.setDate(date.getDate() - 7)
  if (period === 'month') date.setMonth(date.getMonth() - 1)
  return bucketStart(date.getTime(), period)
}

export function bucketLabel(start: number, period: Period): string {
  const date = new Date(start)
  const dayMonth = `${date.getDate()} ${MONTHS[date.getMonth()]}`
  if (period === 'day') return `${WEEKDAYS[date.getDay()]} ${dayMonth}`
  if (period === 'week') return `w/c ${dayMonth}`
  return `${MONTHS[date.getMonth()]} ${date.getFullYear()}`
}

// The last `count` buckets up to and including the one holding `now`, oldest first.
export function buckets(events: readonly ApprovalEvent[], period: Period, now: number, count: number): Bucket[] {
  const starts: number[] = []
  let start = bucketStart(now, period)
  for (let i = 0; i < count; i += 1) {
    starts.unshift(start)
    start = previousStart(start, period)
  }
  const rows = new Map<number, Bucket>(
    starts.map(at => [at, { label: bucketLabel(at, period), start: at, approved: 0, denied: 0, waitMs: 0 }]),
  )
  for (const event of events) {
    const row = rows.get(bucketStart(event.at, period))
    if (row === undefined) continue
    row[event.decision] += 1
    row.waitMs += event.waitMs
  }
  return starts.map(at => rows.get(at)!)
}

export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

// Cells for a value on a scale whose largest value fills `width`; any value above zero gets at least one.
export function cells(value: number, max: number, width: number): number {
  if (value <= 0 || max <= 0 || width <= 0) return 0
  return Math.max(1, Math.round((value / max) * width))
}

// Splits a stacked bar so the two parts add up to the whole bar's cells and a nonzero part keeps one.
export function splitCells(approved: number, denied: number, max: number, width: number): [number, number] {
  const total = cells(approved + denied, max, width)
  if (denied === 0) return [total, 0]
  if (approved === 0) return [0, total]
  const deniedCells = Math.min(total - 1, Math.max(1, Math.round((denied / (approved + denied)) * total)))
  return [total - deniedCells, deniedCells]
}

export type Totals = { approved: number; denied: number; waitMs: number }

export function totals(rows: readonly Bucket[]): Totals {
  return rows.reduce(
    (sum, row) => ({
      approved: sum.approved + row.approved,
      denied: sum.denied + row.denied,
      waitMs: sum.waitMs + row.waitMs,
    }),
    { approved: 0, denied: 0, waitMs: 0 },
  )
}

export function baseName(path: string): string {
  const parts = path.split('/').filter(Boolean)
  return parts[parts.length - 1] ?? path
}

const DEMO_TOOLS = ['Bash', 'Bash', 'Bash', 'Edit', 'Write', 'WebFetch', 'mcp__claude_ai_Atlassian_Rovo__getJiraIssue']

/*
 * A year of made-up prompts for previewing the pane: weekdays busier than weekends, a slow upward
 * trend, about one in eight denied, waits mostly a few seconds with the odd long one. Seeded, so the
 * same `now` always draws the same picture. Never written to disk.
 */
export function demoEvents(now: number): ApprovalEvent[] {
  let seed = 20261012
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
  const events: ApprovalEvent[] = []
  const today = bucketStart(now, 'day')
  for (let daysAgo = 365; daysAgo >= 0; daysAgo -= 1) {
    const day = new Date(today)
    day.setDate(day.getDate() - daysAgo)
    const weekday = day.getDay() !== 0 && day.getDay() !== 6
    const trend = 1 + (365 - daysAgo) / 365
    const count = Math.round((weekday ? 6 + random() * 14 : random() * 4) * trend)
    for (let i = 0; i < count; i += 1) {
      const at = day.getTime() + (8 + random() * 10) * 3_600_000
      if (at > now) continue
      const long = random() < 0.1
      events.push({
        at,
        tool: DEMO_TOOLS[Math.floor(random() * DEMO_TOOLS.length)] ?? 'Bash',
        decision: random() < 0.12 ? 'denied' : 'approved',
        waitMs: Math.round((long ? 30 + random() * 240 : 2 + random() * 12) * 1000),
        project: 'demo',
      })
    }
  }
  return events
}

function fieldsOf(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export function isOwnEntry(registryText: string, sessionId: string): boolean {
  return fieldsOf(registryText).sessionId === sessionId
}

export function isPermissionWait(registryText: string): boolean {
  const { status, waitingFor } = fieldsOf(registryText)
  return status === 'waiting' && typeof waitingFor === 'string' && /permission/i.test(waitingFor)
}

// The refusal Claude Code writes when the person declines at the dialog, as opposed to a tool that ran and failed.
const REJECTION = /doesn't want to (proceed|take this action)|user (rejected|declined|denied)|was rejected/i

export function isRejection(isError: boolean, text: string | undefined): boolean {
  return isError && text !== undefined && REJECTION.test(text)
}
