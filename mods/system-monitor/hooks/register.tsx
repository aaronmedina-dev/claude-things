import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Sample } from '../types'
import { BESIDE_MIN_COLUMNS, line, parseCpu, parseMemoryUsed, parsePingMs, rows } from './lib'
import type { Row } from './lib'

const ENABLED_KEY = 'enabled'
const REFRESH_MS = 5000
// Every session draws the panel; a reading another session took this recently is used as is.
const SHARED_FRESH_MS = REFRESH_MS - 1000
const PING_HOST = '1.1.1.1'
// Answers "Success" when the internet is reachable, also on networks that drop ping.
const REACHABILITY_URL = 'http://captive.apple.com/hotspot-detect.html'

const sample = atom({ plugin: 'system-monitor', key: 'sample' } as const, null)

let timer: Timer | null = null
let isSampling = false
let memTotal = 0

const isEnabled = async ($: EngineInterface) => (await $.store.get(ENABLED_KEY)) !== false

async function sharedPath($: EngineInterface): Promise<string | undefined> {
  const home = await $.env.get('HOME')
  return home === undefined ? undefined : `${home}/.claude/system-monitor/sample.json`
}

async function readShared($: EngineInterface, path: string): Promise<Sample | undefined> {
  try {
    if (!(await $.fs.exists(path))) return undefined
    const shared = JSON.parse(await $.fs.read(path)) as Sample
    return Date.now() - shared.sampledAt < SHARED_FRESH_MS ? shared : undefined
  } catch {
    return undefined
  }
}

async function writeShared($: EngineInterface, path: string, reading: Sample): Promise<void> {
  const dir = path.slice(0, path.lastIndexOf('/'))
  const temp = `${dir}/.sample-${await $.session.id()}.tmp`
  await $.process.run(['mkdir', '-p', dir], { timeoutMs: 5000 })
  await $.fs.write(temp, JSON.stringify(reading))
  await $.process.run(['mv', '-f', temp, path], { timeoutMs: 5000 })
}

async function isReachable($: EngineInterface): Promise<boolean> {
  const run = await $.process.run(['curl', '-s', '-m', '3', REACHABILITY_URL], { timeoutMs: 5000 })
  return run.exitCode === 0 && run.stdout.includes('Success')
}

async function measure($: EngineInterface): Promise<Sample | undefined> {
  if (memTotal === 0) {
    memTotal = Number((await $.process.run(['sysctl', '-n', 'hw.memsize'], { timeoutMs: 5000 })).stdout.trim()) || 0
  }
  const [iostat, vmStat, ping] = await Promise.all([
    $.process.run(['iostat', '-n', '0', '-w', '1', '-c', '2'], { timeoutMs: 5000 }),
    $.process.run(['vm_stat'], { timeoutMs: 5000 }),
    $.process.run(['ping', '-c', '1', '-t', '2', PING_HOST], { timeoutMs: 5000 }),
  ])
  const cpu = parseCpu(iostat.stdout)
  const memUsed = parseMemoryUsed(vmStat.stdout)
  if (cpu === undefined || memUsed === undefined) return undefined
  const latencyMs = ping.exitCode === 0 ? (parsePingMs(ping.stdout) ?? null) : null
  const isOnline = latencyMs !== null || (await isReachable($))
  return { cpu, memUsed, memTotal, isOnline, latencyMs, sampledAt: Date.now() }
}

async function refresh($: EngineInterface): Promise<void> {
  if (isSampling) return
  isSampling = true
  try {
    const path = await sharedPath($)
    const shared = path === undefined ? undefined : await readShared($, path)
    const reading = shared ?? (await measure($))
    if (reading === undefined) return
    if (shared === undefined && path !== undefined) await writeShared($, path, reading)
    await update($, sample, () => reading)
  } catch {
    // A failed reading keeps the last one on screen until the next tick.
  } finally {
    isSampling = false
  }
}

const start = ($: EngineInterface) => {
  timer?.cancel()
  void refresh($)
  timer = $.clock.every(REFRESH_MS, () => void refresh($))
}

const stop = async ($: EngineInterface) => {
  timer?.cancel()
  timer = null
  await update($, sample, () => null)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'system-monitor',
      description: 'CPU, RAM and internet connectivity above the prompt; "on" or "off" shows or hides it',
      argumentHint: '[on|off]',
    })
    if (await isEnabled($)) start($)
    return next(e)
  })

  on('command.run', { command: 'system-monitor' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'off') {
      await $.store.set(ENABLED_KEY, false)
      await stop($)
      return { text: 'System monitor hidden. Run /system-monitor on to show it again.' }
    }
    if (arg === 'on' || arg === '') {
      await $.store.set(ENABLED_KEY, true)
      start($)
      return { text: 'System monitor shown above the prompt.' }
    }
    return { text: 'Usage: /system-monitor [on|off]' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const current = await read($, sample)
    if (current === null || e.props.hasSurvey) return next(e)

    const { Box, Text } = $.ui.resolve(e)
    // Clawd and whatever else shares the band, drawn beneath this hook.
    const below = await next(e)
    const cell = (row: Row) => [
      <Text dimColor>{row.label} </Text>,
      <Text color={row.color}>{row.text}</Text>,
    ]

    if (e.props.bodyColumns < BESIDE_MIN_COLUMNS) {
      return (
        <Box flexDirection="column">
          {below}
          <Box flexDirection="row">
            {line(current).map((row, i) => [i > 0 ? <Text dimColor> · </Text> : null, ...cell(row)])}
          </Box>
        </Box>
      )
    }

    // The engine refuses a size on any Box holding what next(e) drew, so the panel is pushed to the
    // right edge by the row's spacing rather than by giving the left side a width. A hook above this
    // one cannot be reached from here: clawd-wave's reads this shape, a row of two parts pushed apart,
    // and stands Clawd over the left part, so the panel is beside Clawd in either order.
    return (
      <Box flexDirection="row" justifyContent="space-between">
        <Box flexDirection="column">{below}</Box>
        <Box flexDirection="column" marginLeft={2} flexShrink={0}>
          {rows(current).map(row => (
            <Box flexDirection="row">{cell(row)}</Box>
          ))}
        </Box>
      </Box>
    )
  })
}
