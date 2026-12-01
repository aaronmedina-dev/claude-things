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
const SURFACES = ['terminal', 'desktop', 'vscode'] as const

// The engine beneath the plugin: tools answer, agents start under their description, panes open and close.
function engine(on: On, { viewDeny }: { viewDeny?: string } = {}) {
  const store = new Map<string, unknown>()
  const state = { open: [] as string[], viewed: [] as string[], store }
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
  mock.clock(on, { now: Date.parse('2026-11-16T00:00:00Z') })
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
