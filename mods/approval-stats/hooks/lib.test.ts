import { describe, expect, test } from 'claude-code/testing'

import {
  bucketLabel,
  bucketStart,
  buckets,
  cells,
  demoEvents,
  formatDuration,
  isOwnEntry,
  isPermissionWait,
  isRejection,
  parseEvents,
  serializeEvents,
  splitCells,
  totals,
} from './lib'

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime()

describe('approval-stats', () => {
  test('reads event lines back, skipping cut or foreign lines', () => {
    const event = { at: 5, tool: 'Bash', decision: 'approved' as const, waitMs: 1200, project: 'p' }
    const text = serializeEvents([event]) + '{"at":6,"decision":"maybe"}\n{"at":7,'
    expect(parseEvents(text)).toEqual([event])
    expect(serializeEvents([])).toBe('')
  })

  test('buckets start at local midnight, Monday and the 1st', () => {
    const wednesday = at(2026, 10, 14, 15)
    expect(bucketStart(wednesday, 'day')).toBe(new Date(2026, 9, 14).getTime())
    expect(bucketStart(wednesday, 'week')).toBe(new Date(2026, 9, 12).getTime())
    expect(bucketStart(at(2026, 10, 11), 'week')).toBe(new Date(2026, 9, 5).getTime())
    expect(bucketStart(wednesday, 'month')).toBe(new Date(2026, 9, 1).getTime())
    expect(bucketLabel(new Date(2026, 9, 12).getTime(), 'day')).toBe('Mon 12 Oct')
    expect(bucketLabel(new Date(2026, 9, 12).getTime(), 'week')).toBe('w/c 12 Oct')
    expect(bucketLabel(new Date(2026, 9, 1).getTime(), 'month')).toBe('Oct 2026')
  })

  test('counts approvals, denials and waiting per bucket, oldest first, with empty buckets kept', () => {
    const events = [
      { at: at(2026, 10, 12, 9), tool: 'Bash', decision: 'approved' as const, waitMs: 4000, project: '' },
      { at: at(2026, 10, 12, 17), tool: 'Edit', decision: 'denied' as const, waitMs: 6000, project: '' },
      { at: at(2026, 10, 10), tool: 'Bash', decision: 'approved' as const, waitMs: 1000, project: '' },
      { at: at(2026, 9, 1), tool: 'Bash', decision: 'approved' as const, waitMs: 1000, project: '' },
    ]
    const days = buckets(events, 'day', at(2026, 10, 12), 3)
    expect(days.map(d => [d.label, d.approved, d.denied, d.waitMs])).toEqual([
      ['Sat 10 Oct', 1, 0, 1000],
      ['Sun 11 Oct', 0, 0, 0],
      ['Mon 12 Oct', 1, 1, 10000],
    ])
    expect(totals(days)).toEqual({ approved: 2, denied: 1, waitMs: 11000 })
    const months = buckets(events, 'month', at(2026, 10, 12), 2)
    expect(months.map(m => [m.label, m.approved + m.denied])).toEqual([
      ['Sep 2026', 1],
      ['Oct 2026', 3],
    ])
    expect(buckets(events, 'month', at(2026, 1, 15), 2).map(m => m.label)).toEqual(['Dec 2025', 'Jan 2026'])
  })

  test('bars scale to the largest bucket and never hide a nonzero part', () => {
    expect(cells(0, 10, 20)).toBe(0)
    expect(cells(1, 1000, 20)).toBe(1)
    expect(cells(10, 10, 20)).toBe(20)
    expect(splitCells(9, 1, 10, 20)).toEqual([18, 2])
    expect(splitCells(99, 1, 100, 20)).toEqual([19, 1])
    expect(splitCells(0, 3, 3, 20)).toEqual([0, 20])
    expect(formatDuration(45_400)).toBe('45s')
    expect(formatDuration(200_000)).toBe('3m 20s')
    expect(formatDuration(3_900_000)).toBe('1h 5m')
  })
})

describe('demo data', () => {
  test('is the same picture for the same day, stays in the past, and has both decisions', () => {
    const now = new Date(2026, 9, 12, 15).getTime()
    const first = demoEvents(now)
    expect(demoEvents(now)).toEqual(first)
    expect(first.every(event => event.at <= now)).toBe(true)
    expect(first.some(event => event.decision === 'denied')).toBe(true)
    expect(buckets(first, 'month', now, 12).every(row => row.approved > 0)).toBe(true)
  })
})

describe('prompt detection', () => {
  test('reads the session record for a permission wait, and tells a refusal from a failed tool', () => {
    expect(isOwnEntry('{"sessionId":"s1","status":"busy"}', 's1')).toBe(true)
    expect(isOwnEntry('{"sessionId":"s2"}', 's1')).toBe(false)
    expect(isOwnEntry('{"sessionId":', 's1')).toBe(false)
    expect(isPermissionWait('{"status":"waiting","waitingFor":"permission prompt"}')).toBe(true)
    expect(isPermissionWait('{"status":"waiting","waitingFor":"question"}')).toBe(false)
    expect(isPermissionWait('{"status":"busy"}')).toBe(false)
    expect(isRejection(true, "The user doesn't want to proceed with this tool use.")).toBe(true)
    expect(isRejection(true, 'Exit code 1: no such file')).toBe(false)
    expect(isRejection(false, "The user doesn't want to proceed")).toBe(false)
  })
})
