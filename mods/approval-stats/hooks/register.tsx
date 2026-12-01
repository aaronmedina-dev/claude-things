import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { ApprovalEvent, Period } from '../types'
import {
  BUCKET_COUNT,
  baseName,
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

const PANE = 'approval-stats'
const PANE_BG = '#333333'
const TITLE = 'Approval stats'
const RELOAD_MS = 30_000
const WATCH_MS = 250
const LABEL_WIDTH = 11
const APPROVED_COLOR = '#3F7FE0'
const DENIED_COLOR = '#C9771F'
const WAIT_COLOR = '#3F7FE0'
const PERIODS: { period: Period; label: string; hotkey: string }[] = [
  { period: 'day', label: 'Day', hotkey: 'd' },
  { period: 'week', label: 'Week', hotkey: 'w' },
  { period: 'month', label: 'Month', hotkey: 'm' },
]

const events = atom({ plugin: 'approval-stats', key: 'events' } as const, [])
const period = atom({ plugin: 'approval-stats', key: 'period' } as const, 'week')
const isDemo = atom({ plugin: 'approval-stats', key: 'isDemo' } as const, false)

type Pending = { promptAt?: number; answeredAt?: number; watch?: { cancel: () => void } }

// Calls in flight in this session that needed a decision, by tool_use_id.
const inflight = new Map<string, Pending>()
let ownEvents: ApprovalEvent[] | undefined
let registryPath: string | undefined

// Claude Code's own record of this session (~/.claude/sessions/<pid>.json), found once by session id.
async function findRegistry($: EngineInterface): Promise<string | undefined> {
  if (registryPath !== undefined) return registryPath
  const home = await $.env.get('HOME')
  if (home === undefined) return undefined
  const dir = `${home}/.claude/sessions`
  const sessionId = await $.session.id()
  for (const entry of await $.fs.list(dir)) {
    if (entry.kind !== 'file' || !entry.name.endsWith('.json')) continue
    try {
      if (isOwnEntry(await $.fs.read(`${dir}/${entry.name}`), sessionId)) {
        registryPath = `${dir}/${entry.name}`
        return registryPath
      }
    } catch {
      // Another session's file mid-write; the next one is read.
    }
  }
  return undefined
}

// While a call waits on a decision, the session's record says `waiting` for a permission prompt
// from the moment the dialog opens until it is answered.
async function watchPrompt($: EngineInterface, call: Pending): Promise<void> {
  const path = await findRegistry($)
  if (path === undefined || call.answeredAt !== undefined) return
  let text: string
  try {
    text = await $.fs.read(path)
  } catch {
    return
  }
  const isPrompting = isPermissionWait(text)
  if (isPrompting && call.promptAt === undefined) call.promptAt = Date.now()
  if (!isPrompting && call.promptAt !== undefined) call.answeredAt = Date.now()
}

async function eventsDir($: EngineInterface): Promise<string | undefined> {
  const home = await $.env.get('HOME')
  return home === undefined ? undefined : `${home}/.claude/approval-stats/events`
}

async function loadAll($: EngineInterface): Promise<void> {
  const dir = await eventsDir($)
  if (dir === undefined || !(await $.fs.exists(dir))) return
  const all: ApprovalEvent[] = []
  for (const entry of await $.fs.list(dir)) {
    if (entry.kind !== 'file' || !entry.name.endsWith('.jsonl')) continue
    try {
      all.push(...parseEvents(await $.fs.read(`${dir}/${entry.name}`)))
    } catch {
      // A file removed between list and read is skipped this round.
    }
  }
  await update($, events, () => all)
}

// Each session writes only its own file, so sessions never overwrite each other's counts.
async function record($: EngineInterface, event: ApprovalEvent): Promise<void> {
  const dir = await eventsDir($)
  if (dir === undefined) return
  const path = `${dir}/${await $.session.id()}.jsonl`
  if (ownEvents === undefined) {
    ownEvents = (await $.fs.exists(path)) ? parseEvents(await $.fs.read(path)) : []
  }
  ownEvents = [...ownEvents, event]
  await $.fs.write(path, serializeEvents(ownEvents))
  await loadAll($)
}

async function settle($: EngineInterface, call: Pending, tool: string, isDenied: boolean): Promise<void> {
  call.watch?.cancel()
  if (call.promptAt === undefined) return
  const answeredAt = call.answeredAt ?? Date.now()
  const cwd = (await $.env.get('PWD')) ?? ''
  await record($, {
    at: answeredAt,
    tool,
    decision: isDenied ? 'denied' : 'approved',
    waitMs: Math.max(0, answeredAt - call.promptAt),
    project: baseName(cwd),
  })
}

async function show($: EngineInterface, focus: boolean) {
  await loadAll($)
  return $.ui.open({ id: PANE, title: TITLE, ...(focus ? { focus: true } : {}) })
}

export const register: Register = (on, options) => {
  const isOpenOnStart = options.openOnStart === true

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'approval-stats',
      description:
        'Open or close the approval stats pane: how many permission prompts you answered by hand (approved or denied) ' +
        'and how long they waited on you, across all sessions, per day, week or month (d / w / m). ' +
        'It stays closed at session start unless "Open at session start" is on in /config. `demo` previews it with made-up data.',
      argumentHint: '[show|hide|demo]',
    })
    void loadAll($)
    $.clock.every(RELOAD_MS, () => void loadAll($))
    if (isOpenOnStart) void show($, false)

    return next(e)
  })

  on('command.run', { command: 'approval-stats' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'demo') {
      const isNowDemo = await update($, isDemo, value => !value)
      await show($, true)
      return {
        text: isNowDemo
          ? 'Approval stats is showing made-up demo data in this session. Run /approval-stats demo again for your real counts.'
          : 'Approval stats is back to your real counts.',
      }
    }
    if (arg !== '' && arg !== 'show' && arg !== 'hide') return { text: 'Usage: /approval-stats [show|hide|demo]' }
    // With no argument the command toggles the pane in this session.
    const isOpen = (await $.ui.panes()).some(pane => pane.id === PANE)
    if (arg === 'hide' || (arg === '' && isOpen)) {
      await $.ui.close({ id: PANE })
      return { text: 'Approval stats closed. Run /approval-stats to open it again; counting carries on either way.' }
    }
    const opened = await show($, true)

    return {
      text: opened.isPlaced
        ? 'Approval stats opened. Run /approval-stats again to close it.'
        : 'Approval stats will open when the terminal is wide enough.',
    }
  })

  // A call the rules and mode leave undecided may go to a dialog; watch only those.
  on('tool.check', async ($, e, next) => {
    const verdict = await next(e)
    const id = e.tool_use_id
    if (verdict.decision === 'ask' && id !== undefined && e.tool !== 'AskUserQuestion' && !inflight.has(id)) {
      const call: Pending = {}
      inflight.set(id, call)
      call.watch = $.clock.every(WATCH_MS, () => void watchPrompt($, call))
      await watchPrompt($, call)
    }

    return verdict
  })

  on('tool.call', async ($, e, next) => {
    const { tool, tool_use_id: id } = e
    try {
      const result = await next(e)
      const call = inflight.get(id)
      if (call !== undefined) {
        await settle($, call, tool, result.deny !== undefined || isRejection(result.isError === true, result.text))
      }
      return result
    } catch (error) {
      // Esc at the prompt aborts the call: that is a refusal answered by hand.
      const call = inflight.get(id)
      if (call !== undefined) await settle($, call, tool, true)
      throw error
    } finally {
      inflight.get(id)?.watch?.cancel()
      inflight.delete(id)
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const chosen = await read($, period)
    const isDemoOn = await read($, isDemo)
    const now = Date.now()
    const rows = buckets(isDemoOn ? demoEvents(now) : await read($, events), chosen, now, BUCKET_COUNT[chosen])
    const sum = totals(rows)
    const latest = rows[rows.length - 1]
    const answered = sum.approved + sum.denied
    const width = Math.max(8, e.props.bodyColumns - LABEL_WIDTH - 22)
    const maxCount = Math.max(...rows.map(row => row.approved + row.denied), 0)
    const maxWait = Math.max(...rows.map(row => row.waitMs), 0)
    const current = chosen === 'day' ? 'Today' : chosen === 'week' ? 'This week' : 'This month'
    const span = `last ${rows.length} ${chosen === 'day' ? 'days' : chosen === 'week' ? 'weeks' : 'months'}`

    return (
      <Box flexDirection="column" backgroundColor={PANE_BG} minHeight={e.props.scroll.bodyRows}>
        {isDemoOn && (
          <Box marginBottom={1}>
            <Text backgroundColor={DENIED_COLOR} color="#1E1E1E" bold>
              {' DEMO DATA '}
            </Text>
            <Text dimColor> made-up numbers; /approval-stats demo returns to yours</Text>
          </Box>
        )}
        <Box flexDirection="row" gap={1}>
          {PERIODS.map(option => (
            <Button
              key={`period-${option.period}`}
              label={option.label}
              hotkey={option.hotkey}
              {...(option.period === chosen ? { variant: 'primary' as const } : {})}
              onPress={() => void update($, period, () => option.period)}
            />
          ))}
        </Box>

        <Box flexDirection="column" marginTop={1}>
          <Text>
            <Text bold>{current}: </Text>
            {(latest?.approved ?? 0) + (latest?.denied ?? 0)} prompts answered by hand ·{' '}
            {formatDuration(latest?.waitMs ?? 0)} waiting on you
          </Text>
          <Text dimColor>
            {span}: {answered} prompts ({sum.approved} approved, {sum.denied} denied) · {formatDuration(sum.waitMs)}{' '}
            waiting{answered > 0 ? ` · ${formatDuration(sum.waitMs / answered)} per prompt` : ''}
          </Text>
        </Box>

        <Box flexDirection="column" marginTop={1}>
          <Text bold>Prompts answered by hand</Text>
          <Text dimColor>
            <Text color={APPROVED_COLOR}>█</Text> approved <Text color={DENIED_COLOR}>▒</Text> denied
          </Text>
          {rows.map(row => {
            const [approvedCells, deniedCells] = splitCells(row.approved, row.denied, maxCount, width)
            const count = row.approved + row.denied
            return (
              <Text key={`count-${row.start}`} wrap="truncate-end">
                <Text dimColor>{row.label.padEnd(LABEL_WIDTH)}│</Text>
                <Text color={APPROVED_COLOR}>{'█'.repeat(approvedCells)}</Text>
                <Text color={DENIED_COLOR}>{'▒'.repeat(deniedCells)}</Text>
                <Text dimColor={count === 0}>
                  {' '}
                  {count}
                  {row.denied > 0 ? ` (${row.denied} denied)` : ''}
                </Text>
              </Text>
            )
          })}
        </Box>

        <Box flexDirection="column" marginTop={1}>
          <Text bold>Time waiting on you</Text>
          {rows.map(row => (
            <Text key={`wait-${row.start}`} wrap="truncate-end">
              <Text dimColor>{row.label.padEnd(LABEL_WIDTH)}│</Text>
              <Text color={WAIT_COLOR}>{'█'.repeat(cells(row.waitMs, maxWait, width))}</Text>
              <Text dimColor={row.waitMs === 0}> {formatDuration(row.waitMs)}</Text>
            </Text>
          ))}
        </Box>

        <Box marginTop={1}>
          <Text dimColor wrap="wrap">
            Every session counts its own prompts into ~/.claude/approval-stats/events/. /approval-stats hides this pane.
          </Text>
        </Box>
      </Box>
    )
  })
}
