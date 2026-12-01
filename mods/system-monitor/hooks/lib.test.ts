import { describe, expect, test } from 'claude-code/testing'

import { bar, line, parseCpu, parseMemoryUsed, parsePingMs, rows } from './lib'

const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                    21050.
Pages wired down:                             259062.
Pages purgeable:                               37258.
Anonymous pages:                             1396512.
Pages occupied by compressor:                1009382.
`

const GIB = 1024 ** 3

describe('readings', () => {
  test('CPU is user plus system from the second iostat sample', () => {
    const iostat = '    cpu    load average\n us sy id   1m   5m   15m\n  8  4 88  4.1 3.7 3.5\n 20 10 70  4.6 3.8 3.6\n'
    expect(parseCpu(iostat)).toBe(30)
    expect(parseCpu('garbage')).toBeUndefined()
  })

  test('memory used counts app, wired and compressed pages', () => {
    expect(parseMemoryUsed(VM_STAT)).toBe((1396512 - 37258 + 259062 + 1009382) * 16384)
    expect(parseMemoryUsed('Pages free: 1.')).toBeUndefined()
  })

  test('ping latency is the average round trip, rounded', () => {
    expect(parsePingMs('round-trip min/avg/max/stddev = 2.473/12.6/2.473/nan ms')).toBe(13)
    expect(parsePingMs('100.0% packet loss')).toBeUndefined()
  })
})

describe('panel rows', () => {
  const sample = { cpu: 34, memUsed: 43 * GIB, memTotal: 48 * GIB, isOnline: true, latencyMs: 12, sampledAt: 0 }

  test('bars fill to the percent and colors rise with load', () => {
    expect(bar(34)).toBe('███░░░░░░░')
    expect(bar(140)).toBe('██████████')
    const [cpu, ram, net] = rows(sample)
    expect(cpu).toEqual({ label: 'CPU', text: '███░░░░░░░ 34%', color: 'green' })
    expect(ram).toEqual({ label: 'RAM', text: '█████████░ 90% 43/48G', color: 'red' })
    expect(net).toEqual({ label: 'NET', text: '● online 12ms', color: 'green' })
  })

  test('connectivity reads online without ping, and offline in red', () => {
    expect(rows({ ...sample, latencyMs: null })[2]?.text).toBe('● online')
    expect(rows({ ...sample, isOnline: false, latencyMs: null })[2]).toEqual({ label: 'NET', text: '○ offline', color: 'red' })
  })

  test('the one-line form drops the bars', () => {
    expect(line(sample).map(row => row.text)).toEqual(['34%', '90% 43/48G', '● online 12ms'])
  })
})
