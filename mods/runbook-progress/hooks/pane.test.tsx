import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { RUNBOOK } from './fixture'

const PANE = {
  plugin: 'runbook-progress',
  component: 'Pane',
  requestId: 'runbook-progress',
  props: { title: 'Runbook', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  viewport: { columns: 160, rows: 50, isFullscreen: true },
} as const
const SURFACES = ['terminal', 'desktop', 'vscode'] as const
const PATH = '/repo/TASKS/dev-runbook.md'

// A session in /repo with the runbook on disk; `file` is what the disk holds, and `mtimeMs` when it last changed.
function engine(on: On, stored: Record<string, unknown> = {}) {
  const clock = mock.clock(on, { now: Date.parse('2026-11-16T12:30:00Z') })
  mock.store(on, stored)
  mock.env(on, { HOME: '/home/me' })
  const disk = { file: RUNBOOK, mtimeMs: 1 }
  const state = { open: [] as string[], ran: [] as string[][], toasts: [] as string[] }
  on('session.id', () => ({ value: 'session-1' }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('fs.exists', (_$, e) => ({ value: e.path === PATH }))
  on('fs.read', () => ({ value: disk.file }))
  on('fs.stat', () => ({ value: { kind: 'file', size: disk.file.length, mtimeMs: disk.mtimeMs, isLink: false } }))
  on('ui.open', (_$, e) => {
    if (!state.open.includes(e.id)) state.open.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('ui.close', (_$, e) => {
    state.open = state.open.filter(id => id !== e.id)
    return { value: undefined } as never
  })
  on('ui.panes', () => ({ value: state.open.map(id => ({ id })) }) as never)
  on('ui.toast', (_$, e) => {
    state.toasts.push(String((e as unknown as { text: string }).text))
    return { value: undefined } as never
  })
  on('process.run', (_$, e) => {
    state.ran.push([...e.argv])
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('tool.register', () => ({ value: undefined }) as never)
  on('command.register', (_$, e) => ({ value: { command: e.name } }) as never)
  return { clock, disk, state }
}

const start = ($: Engine) => $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true } as never)
// What /runbook does in stage 1: hand the runbook's path to the pane through the step tool.
const runSkill = ($: Engine, target: string) => $.tool.call({ tool: 'mcp__runbook-progress__step', runbook: target } as never)

async function drawn($: Engine, surface: (typeof SURFACES)[number]): Promise<string> {
  const ui = await $.ui.mount({ ...PANE, surface } as never)
  const text = [
    ...(await ui.findAll({ type: 'Text' })).map(el => el.text),
    ...(await ui.findAll({ type: 'Markdown' })).map(el => String(el.props.text)),
  ]
  const bars = (await ui.findAll({ type: 'Progress' as never })).map(el => `${String(el.props.label)}: ${String(el.props.valueText)}`)
  await ui.unmount()
  return [...text, ...bars].join('\n')
}

test('the runbook path /runbook hands over follows it and opens the pane, on every surface', async ($, on) => {
  const { state } = engine(on)
  await start($)
  expect(state.open).toEqual([])
  await runSkill($, 'TASKS/dev-runbook.md')
  expect(state.open).toEqual(['runbook-progress'])

  for (const surface of SURFACES) {
    const pane = await drawn($, surface)
    expect(pane).toContain('rebuild the dev server')
    expect(pane).toContain('3 of 6 done · 2 under way · 1 open issue')
    expect(pane).toContain('Run: 3 of 6')
    // Every phase lists its steps, finished and not yet started alike.
    expect(pane).toContain('2.2 Merge and wait for the AMI build')
    expect(pane).toContain('Step 2.2: under way')
    expect(pane).toContain('Phase 0: Prepare')
    expect(pane).toContain('0.1 Session directory')
    expect(pane).toContain('3.1 Deploy')
  }
})

test('a step’s name is a link that opens the runbook in VS Code at that step, and no Button is drawn', async ($, on) => {
  const { state } = engine(on)
  await start($)
  await runSkill($, 'TASKS/dev-runbook.md')
  const line = RUNBOOK.split('\n').findIndex(text => text.startsWith('### 2.2')) + 1
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as never)
  expect(await ui.findAll({ type: 'Button' })).toEqual([])
  expect(String((await ui.find({ key: 'open-2.2' }))?.props.text)).toBe(`**[2.2 Merge and wait for the AMI build](file://${PATH})**`)
  await ui.press({ key: 'open-2.2', link: { href: `file://${PATH}` } })
  // The runbook's name heads the pane, and opens the file at its top.
  expect(String((await ui.find({ key: 'open-file' }))?.props.text)).toBe(`**[dev-runbook.md](file://${PATH})**`)
  await ui.press({ key: 'open-file', link: { href: `file://${PATH}` } })
  await ui.unmount()
  expect(state.ran).toEqual([
    ['open', `vscode://file${PATH}:${line}`],
    ['open', `vscode://file${PATH}:1`],
  ])
})

test('on the terminal a name is a plain Button, so no file address is printed where the terminal has no hyperlinks', async ($, on) => {
  const { state } = engine(on)
  await start($)
  await runSkill($, 'TASKS/dev-runbook.md')
  const line = (heading: string) => RUNBOOK.split('\n').findIndex(text => text.startsWith(heading)) + 1
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' } as never)
  // A link is what such a terminal draws as its text then its address: none is drawn, in any element.
  expect(await ui.findAll({ type: 'Markdown' })).toEqual([])
  expect(JSON.stringify(await ui.drawn())).not.toContain('file://')
  const names = await ui.findAll({ type: 'Button' })
  expect(names.map(el => [el.props.key, el.props.label, el.props.plain])).toEqual([
    ['open-file', 'dev-runbook.md', true],
    ['phase-0', 'Phase 0: Prepare', true],
    ['open-0.1', '0.1 Session directory and helpers', true],
    ['open-0.2', '0.2 Tools and identity', true],
    ['phase-1', 'Phase 2: The golden AMI', true],
    ['open-2.1', '2.1 PR: minimum PHP version check', true],
    ['open-2.2', '2.2 Merge and wait for the AMI build', true],
    ['open-2.3', '2.3 Check the new AMI', true],
    ['phase-2', 'Phase 3: Deploy', true],
    ['open-3.1', '3.1 Deploy', true],
    ['open-status', 'Run status table', true],
    ['open-issues', 'Issues log (1)', true],
  ])
  await ui.press({ key: 'open-2.2' })
  await ui.press({ key: 'phase-1' })
  await ui.press({ key: 'open-issues' })
  await ui.unmount()
  expect(state.ran).toEqual([
    ['open', `vscode://file${PATH}:${line('### 2.2')}`],
    ['open', `vscode://file${PATH}:${line('## Phase 2')}`],
    ['open', `vscode://file${PATH}:${line('### Issues log')}`],
  ])
})

test('Claude’s report fills the step’s bar, and only for a step in the table', async ($, on) => {
  engine(on)
  await start($)
  await runSkill($, 'TASKS/dev-runbook.md')
  const reported = await $.tool.call({ tool: 'mcp__runbook-progress__step', step: '2.2', done: 9, total: 14, note: 'AMI build running' } as never)
  expect(reported.result).toBe('ok')
  expect(await drawn($, 'terminal')).toContain('Step 2.2: 9 of 14 · AMI build running')
  const stray = await $.tool.call({ tool: 'mcp__runbook-progress__step', step: '7.7', note: 'x' } as never)
  expect(stray.result).toBe('ignored: no step 7.7 in the Run status table')
})

test('a save of the runbook redraws the pane and a blocked step is announced', async ($, on) => {
  const { clock, disk, state } = engine(on)
  await start($)
  await runSkill($, 'TASKS/dev-runbook.md')
  disk.file = RUNBOOK.replace('| 2.2 | Merge and wait for the AMI build | in progress |', '| 2.2 | Merge and wait for the AMI build | blocked |')
  disk.mtimeMs = 2
  await clock.advance(1500)
  expect(state.toasts).toEqual(['Step 2.2 blocked: Merge and wait for the AMI build'])
  expect(await drawn($, 'terminal')).toContain('3 of 6 done · 1 under way · 1 blocked or failed · 1 open issue')
})

test('a resumed session follows its runbook again without being asked', async ($, on) => {
  // A new process for the same session: its state starts empty, and the store still names the runbook.
  const { state } = engine(on, { 'runbook:session-1': PATH })
  await start($)
  expect(state.open).toEqual(['runbook-progress'])
  expect(await drawn($, 'terminal')).toContain('rebuild the dev server')
})

test('/runbook-progress stop lets go of the runbook', async ($, on) => {
  const { state } = engine(on)
  await start($)
  await runSkill($, 'TASKS/dev-runbook.md')
  expect((await $.command.run({ command: 'runbook-progress', args: 'stop' } as never)).text).toContain('stopped following')
  expect(state.open).toEqual([])
  expect(await drawn($, 'terminal')).toContain('No runbook followed')
  await start($)
  expect(state.open).toEqual([])
})
