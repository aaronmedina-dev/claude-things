import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const PROGRESS = 'mcp__rizz-progress__progress'
const PANE = {
  plugin: 'rizz-progress',
  component: 'Pane',
  requestId: 'rizz-progress',
  props: { title: 'Progress', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const
const BAND = {
  plugin: 'rizz-progress',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 100, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const
const SURFACES = ['terminal', 'desktop', 'vscode'] as const

// The engine beneath the plugin: tools answer, agents start under their description, panes open and close.
function engine(on: On, { viewDeny }: { viewDeny?: string } = {}) {
  const store = new Map<string, unknown>()
  // What `$.agent.list()` answers: a test pushes each agent as the engine would list it, and drops it again.
  const listed: { id: string; status: string }[] = []
  const state = { open: [] as string[], viewed: [] as string[], store, listed, clock: mock.clock(on, { now: Date.parse('2026-11-16T00:00:00Z') }) }
  on('agent.list', () => ({ value: listed }) as never)
  on('store.get', (_$, e) => ({ value: store.get((e as { key: string }).key) }) as never)
  on('store.set', (_$, e) => {
    const { key, value } = e as { key: string; value: unknown }
    store.set(key, value)
    return { value: undefined } as never
  })
  on('ui.toast', () => ({ value: undefined }) as never)
  on('tool.call', () => ({ result: {} }))
  on('agent.spawn', (_$, e) => ({ model: 'claude-opus-5-5', agentId: e.description }))
  on('ui.panes', () => ({ value: state.open.map(id => ({ id })) }) as never)
  on('ui.open', (_$, e) => {
    state.open.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('ui.close', (_$, e) => {
    state.open = state.open.filter(id => id !== e.id)
    return { value: undefined } as never
  })
  on('ui.view', (_$, e) => {
    state.viewed.push(String((e as { agentId?: string }).agentId))
    return { value: viewDeny ? { deny: viewDeny } : {} } as never
  })
  on('command.register', () => ({ value: { command: 'rizz-progress' } }) as never)
  on('turn.complete', () => ({ text: '' }))
  return state
}

// Everything the pane draws on a surface as one string: SVG sources on the desktop, text in the terminal.
async function drawn($: Engine, surface: (typeof SURFACES)[number]): Promise<string> {
  const ui = await $.ui.mount({ ...PANE, surface } as never)
  const svg = (await ui.findAll({ type: 'Svg' })).map(el => String(el.props.source))
  const text = (await ui.findAll({ type: 'Text' })).map(el => el.text)
  const buttons = (await ui.findAll({ type: 'Button' })).map(el => String(el.props.label))
  await ui.unmount()
  return [...svg, ...text, ...buttons].join('\n')
}

// Lets work a hook left running unawaited land.
const settle = () => new Promise(resolve => (globalThis as unknown as { setTimeout: (fn: (v?: unknown) => void, ms: number) => void }).setTimeout(resolve, 0))

const spawn = ($: Engine, description: string, subagentType: string, more: Record<string, unknown> = {}) =>
  $.agent.spawn({ prompt: 'p', description, subagentType, ...more } as never)

const endTurn = ($: Engine, agentId: string, reason = 'answer') =>
  ($.turn.complete as (e: unknown) => Promise<unknown>)({ agentId, reason, answer: '', durationMs: 1, isAborted: false, turnId: 't' })

// A session whose one-second clock is running, which is what reads the engine's list.
async function started($: Engine, on: On) {
  const state = engine(on)
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  // The engine's own drawing above the prompt: all that is left there when the bar steps aside.
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true } as never)
  return state
}

test('/rizz-progress opens the panel, then closes it', async ($, on) => {
  const state = engine(on)
  expect(await $.command.run({ command: 'rizz-progress', args: '' } as never)).toMatchObject({ text: 'Progress panel opened (opens at session start: off).' })
  expect(state.open).toEqual(['rizz-progress'])
  expect(await $.command.run({ command: 'rizz-progress', args: '' } as never)).toMatchObject({ text: 'Progress panel closed (opens at session start: off).' })
  expect(state.open).toEqual([])
})

test('/rizz-progress on opens the panel with each new session; a bare /rizz-progress leaves the setting', async ($, on) => {
  const state = engine(on)
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true } as never)
  expect(state.open).toEqual([])
  expect((await $.command.run({ command: 'rizz-progress', args: 'on' } as never)).text).toContain('opens at the start of every session')
  expect(state.open).toEqual(['rizz-progress'])
  expect((await $.command.run({ command: 'rizz-progress', args: '' } as never)).text).toBe('Progress panel closed (opens at session start: on).')
  expect(state.store.get('openOnStart')).toBe(true)
  // A reload runs session.start again in the same session: the panel the person closed stays closed.
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true } as never)
  await settle()
  expect(state.open).toEqual([])
  expect((await $.command.run({ command: 'rizz-progress', args: 'off' } as never)).text).toContain('no longer opens')
  expect(state.store.get('openOnStart')).toBe(false)
  expect((await $.command.run({ command: 'rizz-progress', args: 'sideways' } as never)).text).toContain('Usage')
})

test('/rizz-progress on, then a new session opens the panel by itself', async ($, on) => {
  const state = engine(on)
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  state.store.set('openOnStart', true)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true } as never)
  // The open is not awaited at session start (an unasked pane may wait for room): let it land.
  await settle()
  expect(state.open).toEqual(['rizz-progress'])
})

test('a host that refuses ↗ once loses the buttons for the session', async ($, on) => {
  engine(on, { viewDeny: 'no main view here' })
  await spawn($, 'Scan', 'Explore')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as never)
  await ui.press({ key: 'view-Scan' })
  await ui.unmount()
  const after = await $.ui.mount({ ...PANE, surface: 'desktop' } as never)
  expect(await after.find({ key: 'view-Scan' })).toBeUndefined()
  await after.unmount()
})

test('a progress plan opens the panel by itself, once', async ($, on) => {
  const state = engine(on)
  await $.tool.call({ tool: PROGRESS, title: 'Ship it', tasks: ['a', 'b'] } as never)
  await $.tool.call({ tool: PROGRESS, done: [1] } as never)
  expect(state.open).toEqual(['rizz-progress'])
})

test('a todo list does not open the panel', async ($, on) => {
  const state = engine(on)
  await $.tool.call({ tool: 'TodoWrite', todos: [{ content: 'a', status: 'pending', activeForm: '' }] } as never)
  expect(state.open).toEqual([])
})

for (const surface of SURFACES) {
  test(`${surface}: the plan, the main session and each agent in its costume`, async ($, on) => {
    engine(on)
    await $.tool.call({ tool: PROGRESS, title: 'Ship it', tasks: ['Survey the code', 'Review the change'] } as never)
    await spawn($, '1: Survey the code', 'Explore')
    await spawn($, '2: Review the change', 'grounding-verifier-agent', { background: true })
    const pane = await drawn($, surface)
    expect(pane).toContain('Ship it')
    expect(pane).toContain('Main session')
    expect(pane).toContain('maestro')
    expect(pane).toContain('Plan · 0/2')
    expect(pane).toContain('in progress')
    expect(pane).toContain('Survey the code')
    expect(pane).toContain('detective')
    expect(pane).toContain('police')
    expect(pane).toContain('background')
    expect(pane).toContain('Running · 2')
    // The main row counts the agents; their token sum (every request resending a whole conversation) is not shown.
    expect(pane).toContain('2 agents')
  })

  test(`${surface}: no words inside a drawing, so the host's theme colours them all`, async ($, on) => {
    engine(on)
    await $.tool.call({ tool: PROGRESS, title: 'Ship it', tasks: ['Survey the code'] } as never)
    await spawn($, '1: Survey the code', 'Explore')
    const ui = await $.ui.mount({ ...PANE, surface } as never)
    const sources = (await ui.findAll({ type: 'Svg' })).map(el => String(el.props.source))
    await ui.unmount()
    expect(sources.filter(source => source.includes('<text'))).toEqual([])
  })

  test(`${surface}: a failed agent says why, and finished agents fold away`, async ($, on) => {
    engine(on)
    await spawn($, 'Build the docs', 'docs-generator-agent')
    await ($.turn.complete as (e: unknown) => Promise<unknown>)({ agentId: 'Build the docs', reason: 'error', answer: '', durationMs: 1, isAborted: false, turnId: 't' })
    expect(await drawn($, surface)).toContain('failed: error')

    const ui = await $.ui.mount({ ...PANE, surface } as never)
    await ui.press({ key: 'rizz-done' })
    await ui.unmount()
    const folded = await drawn($, surface)
    expect(folded).toContain('Finished · 1')
    expect(folded).toContain('Show')
    expect(folded).not.toContain('Build the docs')
  })

  test(`${surface}: ↗ shows the agent in the main view, where there is one`, async ($, on) => {
    const state = engine(on)
    await spawn($, 'Scan', 'Explore')
    const ui = await $.ui.mount({ ...PANE, surface } as never)
    if (surface === 'vscode') {
      // The editor has no main view to switch: no button that can only fail.
      expect(await ui.find({ key: 'view-Scan' })).toBeUndefined()
      await ui.unmount()
      return
    }
    await ui.press({ key: 'view-Scan' })
    await ui.unmount()
    expect(state.viewed).toEqual(['Scan'])
  })

  // Seen live: an agent answers and reports back while a shell it started in the background still runs. The
  // engine then lists it as `waiting` for as long as that shell lives, hours for one that never returns.
  test(`${surface}: an agent that left a shell running is not Running, and its clock stops where its turn ended`, async ($, on) => {
    const { clock, listed } = await started($, on)
    await spawn($, 'Hang a shell', 'general-purpose', { background: true })
    await spawn($, 'Slow worker', 'general-purpose', { background: true })
    listed.push({ id: 'Hang a shell', status: 'running' }, { id: 'Slow worker', status: 'running' })
    await clock.advance(5_000)
    await endTurn($, 'Hang a shell')
    listed[0]!.status = 'waiting'
    await clock.advance(10 * 60_000)

    const pane = await drawn($, surface)
    expect(pane).toContain('Running · 1')
    expect(pane).toContain('Waiting on background work · 1')
    expect(pane).toContain('1 live / 2')
    // Five seconds of work, however long the shell goes on; the agent still at work counts on.
    expect(pane).toContain('· 0:05')
    expect(pane).toContain('· 10:05')
    expect(pane).not.toContain('Finished')
  })

  // The engine lists an agent until some time after it ends. A row still at work for one it has stopped
  // listing missed that end: seen as two rows running for 21 hours after a reload carried them over.
  test(`${surface}: a row at work for an agent the engine has stopped listing moves to Finished`, async ($, on) => {
    const { clock, listed } = await started($, on)
    await spawn($, 'Lost its ending', 'general-purpose', { background: true })
    listed.push({ id: 'Lost its ending', status: 'running' })
    await clock.advance(3_000)
    expect(await drawn($, surface)).toContain('Running · 1')
    listed.pop()
    // Missing for a moment is not yet missing: the engine may still be registering an agent.
    await clock.advance(3_000)
    expect(await drawn($, surface)).toContain('Running · 1')
    await clock.advance(5_000)

    const pane = await drawn($, surface)
    expect(pane).toContain('Finished · 1')
    expect(pane).toContain('0 live / 1')
    expect(pane).not.toContain('Running')
  })

  test(`${surface}: a workflow's agent, which the engine never lists, stays at work`, async ($, on) => {
    const { clock } = await started($, on)
    await spawn($, 'review:bugs', 'general-purpose', { tool_use_id: 'wf-call', workflow: { runId: 'wf_1', agentIndex: 1 } })
    await clock.advance(60_000)

    const pane = await drawn($, surface)
    expect(pane).toContain('Running · 1')
    expect(pane).not.toContain('Finished')
  })

  test(`${surface}: with no other agent at work, the one that left a shell running still waits, with no clock ticking`, async ($, on) => {
    const { clock, listed } = await started($, on)
    await spawn($, 'Hang a shell', 'general-purpose', { background: true })
    listed.push({ id: 'Hang a shell', status: 'running' })
    await clock.advance(5_000)
    await endTurn($, 'Hang a shell')
    listed[0]!.status = 'waiting'
    await clock.advance(10 * 60_000)

    const pane = await drawn($, surface)
    expect(pane).toContain('Waiting on background work · 1')
    expect(pane).toContain('0 live / 1')
    expect(pane).toContain('· 0:05')
    expect(pane).not.toContain('Running')
    expect(pane).not.toContain('Finished')
    // Nothing is at work: the bar above the prompt does not stay up as activity.
    const band = await $.ui.mount({ ...BAND, surface } as never)
    expect(await band.find({ key: 'rizz-dismiss' })).toBeUndefined()
    await band.unmount()
  })

  test(`${surface}: a waiting agent the engine resumes runs again, then finishes`, async ($, on) => {
    const { clock, listed } = await started($, on)
    await spawn($, 'Hang a shell', 'general-purpose', { background: true })
    listed.push({ id: 'Hang a shell', status: 'running' })
    await clock.advance(5_000)
    await endTurn($, 'Hang a shell')
    listed[0]!.status = 'waiting'
    await clock.advance(60_000)
    expect(await drawn($, surface)).toContain('Waiting on background work · 1')

    // The shell ended: the engine starts the agent again under its id, for a turn on what the shell said.
    await spawn($, 'Hang a shell', 'general-purpose', { background: true, resume: { agentId: 'Hang a shell' } })
    listed[0]!.status = 'running'
    await clock.advance(3_000)
    const resumed = await drawn($, surface)
    expect(resumed).toContain('Running · 1')
    expect(resumed).not.toContain('Waiting on background work')
    expect(resumed).toContain('· 1:08')

    await endTurn($, 'Hang a shell')
    listed[0]!.status = 'completed'
    await clock.advance(60_000)
    const finished = await drawn($, surface)
    expect(finished).toContain('Finished · 1')
    expect(finished).not.toContain('Running')
    expect(finished).not.toContain('Waiting on background work')
    expect(finished).toContain('· 1:08')
  })

  test(`${surface}: a waiting agent that is stopped, or that the engine no longer lists, is finished`, async ($, on) => {
    const { clock, listed } = await started($, on)
    await spawn($, 'Hang a shell', 'general-purpose', { background: true })
    await spawn($, 'Leave a monitor', 'general-purpose', { background: true })
    listed.push({ id: 'Hang a shell', status: 'running' }, { id: 'Leave a monitor', status: 'running' })
    await clock.advance(5_000)
    await endTurn($, 'Hang a shell')
    await endTurn($, 'Leave a monitor')
    for (const info of listed) info.status = 'waiting'
    await clock.advance(60_000)
    expect(await drawn($, surface)).toContain('Waiting on background work · 2')

    // No event says either: a stopped agent raises no turn's end, and the engine drops an ended one in time.
    listed[0]!.status = 'killed'
    listed.pop()
    await clock.advance(60_000)
    const pane = await drawn($, surface)
    expect(pane).toContain('Finished · 2')
    expect(pane).toContain('stopped')
    expect(pane).not.toContain('Waiting on background work')
    expect(pane).not.toContain('Running')
  })

  test(`${surface}: a subagent sits under the agent that started it`, async ($, on) => {
    engine(on)
    await spawn($, 'Parent', 'general-purpose')
    await spawn($, 'Child', 'Explore', { parentAgentId: 'Parent' })
    const pane = await drawn($, surface)
    expect(pane.indexOf('Parent')).toBeLessThan(pane.indexOf('Child'))
    if (surface === 'terminal') expect(pane).toContain('  ')
    else expect(pane).toContain('↳')
  })

  test(`${surface}: a workflow shows its phases and its agents by their labels, with no view button`, async ($, on) => {
    engine(on)
    const script = "export const meta = {\n  name: 'review',\n  description: 'r',\n  phases: [{ title: 'Review' }, { title: 'Verify' }],\n}\n"
    await $.tool.call({ tool: 'Workflow', script, tool_use_id: 'wf-call' } as never)
    await spawn($, 'review:bugs', 'general-purpose', { tool_use_id: 'wf-call', workflow: { runId: 'wf_1', agentIndex: 1 } })
    const ui = await $.ui.mount({ ...PANE, surface } as never)
    expect(await ui.find({ key: 'view-review:bugs' })).toBeUndefined()
    await ui.unmount()
    const pane = await drawn($, surface)
    expect(pane).toContain('Plan · 0/1 so far · Review → Verify')
    expect(pane).toContain('police')
  })
}

// The main row's crab alone: it walks (the `run` class) while the main session's own turn is running.
test('the maestro walks while the main session works with no agent running, and rests when the turn ends', async ($, on) => {
  engine(on)
  on('turn.start', (_$, e) => ({ turnId: e.turnId }) as never)
  const maestro = async () => {
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as never)
    const sources = (await ui.findAll({ type: 'Svg' })).map(el => String(el.props.source))
    await ui.unmount()
    return sources.find(source => source.includes('c-maestro')) ?? ''
  }
  const startTurn = (more: Record<string, unknown> = {}) => ($.turn.start as (e: unknown) => Promise<unknown>)({ text: 'go', turnId: 't', ...more })
  const completeMain = (reason: string) =>
    ($.turn.complete as (e: unknown) => Promise<unknown>)({ reason, answer: '', durationMs: 1, isAborted: reason === 'aborted', turnId: 't' })

  expect(await maestro()).toContain('c-maestro"')
  await startTurn()
  expect(await maestro()).toContain('c-maestro run"')
  await completeMain('answer')
  expect(await maestro()).toContain('c-maestro"')

  // A stopped turn ends it too, and a subagent's turn starting is not the main session working.
  await startTurn()
  await completeMain('aborted')
  expect(await maestro()).toContain('c-maestro"')
  await startTurn({ agentId: 'a-1' })
  expect(await maestro()).toContain('c-maestro"')

  // An agent at work keeps the maestro moving after the main turn has ended.
  await spawn($, 'Survey the code', 'Explore')
  expect(await maestro()).toContain('c-maestro run"')
})
