import { atom, read, update } from 'claude-code'
import type { ElementConstructor, EngineInterface, ProgressProps, Register } from 'claude-code'

import type { Followed, Report, Runbook } from '../types'
import { DONE, FAIL, LINK, LIVE, crabSize, crabSvg, phaseMark, stepMark } from './draw'
import { countsOf, fmtAge, newsOf, parseRunbook, phaseState, reportText, resolvePath, runningSince, vscodeUrl } from './runbook'

const PANE = 'runbook-progress'
const TITLE = 'Runbook'
export const STEP_TOOL = 'mcp__runbook-progress__step'

const followed = atom({ plugin: 'runbook-progress', key: 'followed' } as const, null, { shape: 'followed-1' })
const reports = atom({ plugin: 'runbook-progress', key: 'reports' } as const, {})
const now = atom({ plugin: 'runbook-progress', key: 'now' } as const, 0)

// The runbook a session follows outlives the session's process in `$.store`, so a resume finds it again.
const storeKey = async ($: EngineInterface) => `runbook:${await $.session.id()}`

const isFinished = (runbook: Runbook) => runbook.steps.length > 0 && countsOf(runbook.steps).done === runbook.steps.length

// When each step under way was first seen so, kept across reads; a step that left `in progress` drops out.
function withSeen(prev: Followed | null, next: Omit<Followed, 'seenRunning'>, at: number): Followed {
  const seenRunning: Record<string, number> = {}
  for (const step of next.runbook.steps) if (step.status === 'in progress') seenRunning[step.id] = prev?.seenRunning[step.id] ?? at
  return { ...next, seenRunning }
}

async function load($: EngineInterface, path: string): Promise<Omit<Followed, 'seenRunning'> | undefined> {
  if (!(await $.fs.exists(path))) return undefined
  const [text, stat] = await Promise.all([$.fs.read(path), $.fs.stat(path)])
  return { path, mtimeMs: stat.mtimeMs, runbook: parseRunbook(text) }
}

async function follow($: EngineInterface, path: string, isOpening: boolean): Promise<string> {
  const next = await load($, path)
  if (next === undefined) return `No runbook at ${path}.`
  const at = await $.clock.now()
  await update($, followed, prev => withSeen(prev?.path === path ? prev : null, next, at))
  await $.store.set(await storeKey($), path)
  // Not awaited: an unasked pane may wait for room to seat.
  if (isOpening) void $.ui.open({ id: PANE, title: TITLE }).catch(() => undefined)
  const counts = countsOf(next.runbook.steps)
  return counts.total === 0
    ? `Following ${path}, which has no Run status table yet.`
    : `Following ${next.runbook.title}: ${counts.done} of ${counts.total} steps done.`
}

async function stopFollowing($: EngineInterface): Promise<void> {
  await update($, followed, () => null)
  await update($, reports, () => ({}))
  await $.store.delete(await storeKey($))
  if ((await $.ui.panes()).some(pane => pane.id === PANE)) await $.ui.close({ id: PANE })
}

// Read again when the file changed: the table is the truth, so the pane follows every save of it.
async function refresh($: EngineInterface): Promise<void> {
  const current = await read($, followed)
  if (current === null) return
  const at = await $.clock.now()
  const stat = await $.fs.stat(current.path).catch(() => undefined)
  if (stat !== undefined && stat.kind === 'file' && stat.mtimeMs !== current.mtimeMs) {
    const runbook = parseRunbook(await $.fs.read(current.path))
    await update($, followed, prev => (prev === null || prev.path !== current.path ? prev : withSeen(prev, { path: prev.path, mtimeMs: stat.mtimeMs, runbook }, at)))
    // A report is about a step under way: once it is not, the report goes.
    const running = new Set(runbook.steps.filter(step => step.status === 'in progress').map(step => step.id))
    await update($, reports, all => Object.fromEntries(Object.entries(all).filter(([id]) => running.has(id))))
    for (const news of newsOf(current.runbook, runbook)) $.ui.toast(news, { timeoutMs: 8000 })
  }
  const latest = await read($, followed)
  if (latest?.runbook.steps.some(step => step.status === 'in progress')) await update($, now, () => at)
}

// A bar of text cells for a host without the Progress element: filled to `ratio`, or with no ratio a short
// run that moves with the clock, as an indeterminate bar does.
export function textBar(ratio: number | undefined, width: number, at: number): { fill: string; rest: string; lead: string } {
  if (ratio === undefined) {
    const run = Math.max(2, Math.round(width / 5))
    const at0 = Math.floor(at / 1000) % (width - run + 1)
    return { lead: '─'.repeat(at0), fill: '━'.repeat(run), rest: '─'.repeat(width - run - at0) }
  }
  const filled = Math.round(width * Math.max(0, Math.min(1, ratio)))
  return { lead: '', fill: '━'.repeat(filled), rest: '─'.repeat(width - filled) }
}

// A name drawn as a Markdown link: the desktop app styles a Button as one even when plain, a link reads as
// text. Only `file:` links are drawn as links there; the press comes back to the hook, which opens VS Code.
const linkText = (text: string): string => text.replace(/([\\`*_[\]<>|])/g, '\\$1')

const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1_000_000, Math.round(value))) : undefined

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'runbook-progress',
      description:
        'Show or hide the Runbook pane for the runbook /runbook works through; give a runbook .md to follow that one, or `stop` to stop following',
      argumentHint: '[runbook.md|stop]',
    })
    // A policy that refuses plugin tools leaves the pane: it reads the runbook itself.
    await $.tool
      .register({
        name: 'step',
        description:
          'Report how far along a /runbook step under way is, for the Runbook pane. Give `step` (its id in the Run status table, e.g. "2.2"), ' +
          'and `done` with `total` when it can be counted (9 of 14 minutes, 3 of 5 checks), and/or a few-word `note` (e.g. "AMI build running"). ' +
          'Statuses come from the runbook file itself: keep the table current and call this only for progress inside a step. ' +
          'Give `runbook` (the .md path) to have the pane follow a runbook /runbook was not started on. Main session only.',
        inputSchema: {
          type: 'object',
          properties: {
            step: { type: 'string', description: 'The step id as the Run status table writes it.' },
            done: { type: 'number', minimum: 0, description: 'How much of the step is done.' },
            total: { type: 'number', minimum: 1, description: 'What done counts up to.' },
            note: { type: 'string', description: 'A few words on what is happening now.' },
            runbook: { type: 'string', description: 'Path of the runbook .md to follow.' },
          },
        },
      })
      .catch(() => undefined)

    // A reload keeps the session's state; a new process (a resume) finds the runbook in the store.
    if ((await read($, followed)) === null) {
      const path = await $.store.get(await storeKey($))
      if (typeof path === 'string') {
        await follow($, path, false).catch(() => undefined)
        const back = await read($, followed)
        if (back !== null && !isFinished(back.runbook)) void $.ui.open({ id: PANE, title: TITLE }).catch(() => undefined)
      }
    }

    let isBusy = false
    $.clock.every(1000, () => {
      if (isBusy) return
      isBusy = true
      void refresh($)
        .catch(() => undefined)
        .finally(() => {
          isBusy = false
        })
    })
    return started
  })

  on('tool.call', { tool: STEP_TOOL }, async ($, e) => {
    if (e.agentId) return { result: 'ignored: only the main session reports runbook steps' }
    const input = e as unknown as { step?: unknown; done?: unknown; total?: unknown; note?: unknown; runbook?: unknown }
    const said: string[] = []
    if (typeof input.runbook === 'string' && input.runbook.trim() !== '') {
      said.push(await follow($, resolvePath(input.runbook.trim(), await $.session.cwd(), await $.env.get('HOME')), true))
    }
    if (typeof input.step === 'string' && input.step.trim() !== '') {
      const id = input.step.trim()
      const current = await read($, followed)
      if (current === null) return { result: 'ignored: the pane follows no runbook; give `runbook` first' }
      const step = current.runbook.steps.find(one => one.id === id)
      if (step === undefined) return { result: `ignored: no step ${id} in the Run status table` }
      const total = count(input.total)
      const done = count(input.done)
      const note = typeof input.note === 'string' ? input.note.replace(/\s+/g, ' ').trim().slice(0, 80) : ''
      const report: Report = {
        ...(total !== undefined && total > 0 ? { total, done: Math.min(total, done ?? 0) } : {}),
        ...(note !== '' ? { note } : {}),
        at: await $.clock.now(),
      }
      await update($, reports, all => ({ ...all, [id]: report }))
      said.push(step.status === 'in progress' ? 'ok' : `ok, though the table has ${id} as ${step.status}`)
    }
    return { result: said.length === 0 ? 'ignored: give `step` or `runbook`' : said.join('; ') }
  })

  on('command.run', { command: 'runbook-progress' }, async ($, e) => {
    const arg = e.args.trim()
    if (arg === 'stop') {
      await stopFollowing($)
      return { text: 'Runbook pane: stopped following the runbook.' }
    }
    if (arg !== '') return { text: await follow($, resolvePath(arg, await $.session.cwd(), await $.env.get('HOME')), true) }
    const current = await read($, followed)
    if (current === null) return { text: 'The Runbook pane follows no runbook. Run /runbook <runbook>.md, or /runbook-progress <runbook>.md.' }
    if ((await $.ui.panes()).some(pane => pane.id === PANE)) {
      await $.ui.close({ id: PANE })
      return { text: 'Runbook pane closed.' }
    }
    await $.ui.open({ id: PANE, title: TITLE, focus: true })
    return { text: `Runbook pane opened: ${current.runbook.title}.` }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Markdown, Button } = ui
    // A newer host draws its own bar; an older one has no Progress, and a coloured text bar stands in.
    const Progress = 'Progress' in ui ? (ui as unknown as { Progress: ElementConstructor<ProgressProps> }).Progress : undefined
    // The crab is a picture; the terminal has no Svg, and the pane reads the same without it.
    const Svg = e.surface !== 'terminal' && 'Svg' in ui ? ui.Svg : undefined
    const current = await read($, followed)
    if (current === null) {
      return (
        <Text dimColor wrap="wrap">
          No runbook followed. Run /runbook {'<runbook>'}.md, or /runbook-progress {'<runbook>'}.md.
        </Text>
      )
    }
    const { runbook, path } = current
    const at = Math.max(await read($, now), await $.clock.now())
    const told = await read($, reports)
    const counts = countsOf(runbook.steps)
    const isDone = isFinished(runbook)
    const openAt = (line: number | undefined) => () => void $.process.run(['open', vscodeUrl(path, line)]).catch(() => undefined)
    const href = `file://${encodeURI(path)}`
    // One link per Markdown, so its key alone says which line it opens. A terminal without hyperlinks
    // draws a link as its text then its whole address, and nothing tells a hook which terminal has them:
    // there every name is a plain Button under the same key, whose press opens the same line.
    const link = (key: string, text: string, line: number | undefined, style: { isBold?: boolean; isDim?: boolean } = {}) =>
      e.surface === 'terminal' ? (
        <Button key={key} label={text} plain onPress={openAt(line)}>
          <Text color={LINK} bold={style.isBold} dimColor={style.isDim}>
            {text}
          </Text>
        </Button>
      ) : (
        <Markdown
          key={key}
          text={`${style.isBold ? '**' : ''}[${linkText(text)}](${href})${style.isBold ? '**' : ''}`}
          {...(style.isDim ? { dimColor: true } : {})}
          onLinkPress={openAt(line)}
        />
      )
    const name = path.split('/').pop() ?? path
    const crab = crabSize(1)
    const bar = (key: string, label: string, color: string, valueText: string, value?: number, max?: number) =>
      Progress ? (
        <Progress key={key} label={label} {...(value !== undefined && max !== undefined ? { value, max } : {})} valueText={valueText} color={color} />
      ) : (
        (() => {
          const cells = textBar(value !== undefined && max !== undefined && max > 0 ? value / max : undefined, 16, at)
          return (
            <Text key={key} wrap="truncate-end">
              <Text dimColor>{cells.lead}</Text>
              <Text color={color}>{cells.fill}</Text>
              <Text dimColor>{cells.rest}</Text>{' '}
              <Text dimColor>
                {label}: {valueText}
              </Text>
            </Text>
          )
        })()
      )
    const facts = [
      `${counts.done} of ${counts.total} done`,
      ...(counts.running > 0 ? [`${counts.running} under way`] : []),
      ...(counts.trouble > 0 ? [`${counts.trouble} blocked or failed`] : []),
      ...(runbook.openIssues > 0 ? [`${runbook.openIssues} open issue${runbook.openIssues === 1 ? '' : 's'}`] : []),
    ].join(' · ')

    if (runbook.steps.length === 0) {
      return (
        <Box flexDirection="column" gap="sm">
          {link('open-file', name, 1, { isBold: true })}
          <Text dimColor wrap="wrap">
            No Run status table in it yet. It shows here once /runbook writes one.
          </Text>
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap="md">
        <Box flexDirection="column" gap="sm">
          <Box flexDirection="row" gap="sm" alignItems="center">
            {Svg && <Svg source={crabSvg('hardhat', 1, { isWalking: counts.running > 0 })} alt="" width={crab.w} height={crab.h} />}
            <Box flexDirection="column" flexGrow={1} flexShrink={1}>
              {/* The runbook's file, on top: a click opens it in VS Code. */}
              {link('open-file', name, 1, { isBold: true })}
              <Text wrap="wrap">{runbook.title}</Text>
              <Text dimColor wrap="wrap">
                {isDone ? `Complete · ${facts}` : facts}
              </Text>
            </Box>
          </Box>
          {bar('run', 'Run', counts.trouble > 0 ? FAIL : isDone ? DONE : LIVE, `${counts.done} of ${counts.total}`, counts.done, Math.max(1, counts.total))}
        </Box>

        <Box flexDirection="column" gap="sm">
          {runbook.phases.map((phase, pi) => {
            const state = phaseState(runbook, phase)
            const mark = phaseMark(state, at)
            const steps = phase.steps.map(i => runbook.steps[i]).filter(step => step !== undefined)
            const phaseCounts = countsOf(steps)
            return (
              <Box key={`phase-${pi}`} flexDirection="column" gap="xs">
                <Box flexDirection="row" gap="sm" alignItems="center">
                  <Text color={mark.color} dimColor={mark.isDim} bold>
                    {mark.glyph}
                  </Text>
                  <Box flexGrow={1} flexShrink={1}>
                    {link(`phase-${pi}`, phase.title, phase.line, { isBold: state === 'running' || state === 'trouble', isDim: state === 'done' })}
                  </Box>
                  <Text dimColor>
                    {phaseCounts.done}/{phaseCounts.total}
                  </Text>
                </Box>
                {steps.map(step => {
                    const stepAt = stepMark(step.status, at)
                    const isRunning = step.status === 'in progress'
                    const since = isRunning ? runningSince(step, current) : undefined
                    const report = told[step.id]
                    return (
                      <Box key={`step-${step.id}`} flexDirection="column" gap="xs" marginLeft={2}>
                        <Box flexDirection="row" gap="sm" alignItems="center">
                          <Text color={stepAt.color} dimColor={stepAt.isDim} bold>
                            {stepAt.glyph}
                          </Text>
                          <Box flexGrow={1} flexShrink={1}>
                            {link(`open-${step.id}`, `${step.id} ${step.what}`, step.line, {
                              isBold: isRunning,
                              isDim: step.status === 'done' || step.status === 'skipped',
                            })}
                          </Box>
                          {since !== undefined && <Text dimColor>{fmtAge(at - since)}</Text>}
                        </Box>
                        {isRunning && (
                          <Box marginLeft={2}>
                            {bar(`bar-${step.id}`, `Step ${step.id}`, LIVE, reportText(report) ?? 'under way', report?.total !== undefined ? (report.done ?? 0) : undefined, report?.total)}
                          </Box>
                        )}
                      </Box>
                    )
                  })}
              </Box>
            )
          })}
        </Box>

        <Box flexDirection="column" gap="xs">
          {runbook.summary !== '' && (
            <Text dimColor wrap="wrap">
              {runbook.summary}
            </Text>
          )}
          <Box flexDirection="row" gap="md">
            {link('open-status', 'Run status table', runbook.statusLine)}
            {runbook.openIssues > 0 && link('open-issues', `Issues log (${runbook.openIssues})`, runbook.issuesLine)}
          </Box>
        </Box>
      </Box>
    )
  })
}
