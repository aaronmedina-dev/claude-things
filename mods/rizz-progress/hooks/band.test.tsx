import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const PROGRESS = 'mcp__rizz-progress__progress'
const BAND = {
  plugin: 'rizz-progress',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 100, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const
const SURFACES = ['terminal', 'desktop', 'vscode'] as const

// What the band draws on a surface, as one string: the desktop row's SVG source, or the terminal row's text.
async function drawn($: Engine, surface: (typeof SURFACES)[number]): Promise<string | undefined> {
  const ui = await $.ui.mount({ ...BAND, surface } as never)
  const isShown = (await ui.find({ key: 'rizz-dismiss' })) !== undefined
  // Words are Text on every surface; on the desktop and in the editor the bar's count rides in its Svg.
  // The plan's title is not drawn there (the panel names it) but the bar's alt carries it for a screen reader.
  const svg =
    surface !== 'terminal'
      ? (await ui.findAll({ type: 'Svg' })).map(el => `${String(el.props.alt)} ${String(el.props.source).match(/<text[^>]*>[^<]*/g)?.join(' ') ?? ''}`)
      : []
  const text = [...(await ui.findAll({ type: 'Text' })).map(el => el.text), ...svg].join(' ')
  await ui.unmount()
  return isShown ? text : undefined
}

function engine(on: On) {
  // Nothing sits beneath the plugin: these stand for the engine.
  on('tool.call', () => ({ result: {} }))
  on('agent.spawn', (_$, e) => ({ model: 'claude-opus-5-5', agentId: `agent-${e.description}` }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('ui.toast', () => ({ value: undefined }) as never)
  return mock.clock(on, { now: Date.parse('2026-11-16T00:00:00Z') })
}

for (const surface of SURFACES) {
  test(`${surface}: nothing to show draws nothing`, async ($, on) => {
    engine(on)
    expect(await drawn($, surface)).toBeUndefined()
  })

  test(`${surface}: the todo list drives the bar`, async ($, on) => {
    engine(on)
    const todos = [
      { content: 'Parse input', status: 'completed', activeForm: '' },
      { content: 'Wire the CLI', status: 'in_progress', activeForm: '' },
      { content: 'Write tests', status: 'pending', activeForm: '' },
    ]
    await $.tool.call({ tool: 'TodoWrite', todos } as never)
    const row = await drawn($, surface)
    // The plan's title: the terminal's row names it; the desktop and editor give the bar the room (the panel names it).
    if (surface === 'terminal') expect(row).toContain('Todo list')
    expect(row).toContain('1/3')
    expect(row).toContain('33%')
    if (surface !== 'terminal') {
      // The bar is a line of the band's full width, its done share a percentage of it, so a resize keeps it whole.
      const ui = await $.ui.mount({ ...BAND, surface } as never)
      const widths = (await ui.findAll({ type: 'Box' })).map(el => el.props.width)
      await ui.unmount()
      expect(widths).toContain('100%')
      expect(widths).toContain('33%')
    }
  })

  test(`${surface}: a subagent's todo list is not the session's plan`, async ($, on) => {
    engine(on)
    await $.tool.call({ tool: 'TodoWrite', agentId: 'a1', todos: [{ content: 'Theirs', status: 'pending', activeForm: '' }] } as never)
    expect(await drawn($, surface)).toBeUndefined()
  })

  test(`${surface}: the progress tool's plan, with an ETA once a task is done`, async ($, on) => {
    const clock = engine(on)
    await $.tool.call({ tool: PROGRESS, title: 'Ship it', tasks: ['Parse', 'Wire', 'Test', 'Docs'] } as never)
    await clock.advance(10 * 60_000)
    await $.tool.call({ tool: PROGRESS, done: [1, 2], current: [3] } as never)
    const row = await drawn($, surface)
    if (surface === 'terminal') expect(row).toContain('Ship it')
    expect(row).toContain('2/4')
    expect(row).toContain('~10m')
  })

  test(`${surface}: agents with no plan show as activity, not a percentage`, async ($, on) => {
    engine(on)
    await $.agent.spawn({ prompt: 'p', description: 'Scan the repo', subagentType: 'Explore' } as never)
    const row = await drawn($, surface)
    expect(row).toContain('Scan the repo')
    expect(row).toContain('1 agent')
    // A percentage in the words drawn, not in the CSS: inside a <text> element on the desktop.
    expect(row).not.toMatch(/\d+%/)
  })

  test(`${surface}: the panel button says what it opens, apart from Hide`, async ($, on) => {
    engine(on)
    await $.tool.call({ tool: PROGRESS, title: 'Ship it', tasks: ['a', 'b'] } as never)
    const ui = await $.ui.mount({ ...BAND, surface } as never)
    expect((await ui.find({ key: 'rizz-crew' }))?.props.label).toBe('Details ›')
    expect((await ui.find({ key: 'rizz-dismiss' }))?.props.label).toBe('✕ Hide')
    await ui.unmount()
    await $.agent.spawn({ prompt: 'p', description: 'Scan', subagentType: 'Explore' } as never)
    const after = await $.ui.mount({ ...BAND, surface } as never)
    expect((await after.find({ key: 'rizz-crew' }))?.props.label).toBe('1 agent ›')
    await after.unmount()
  })

  test(`${surface}: dismissed, the bar stays away until the next plan`, async ($, on) => {
    engine(on)
    await $.tool.call({ tool: PROGRESS, title: 'First', tasks: ['a', 'b'] } as never)
    const ui = await $.ui.mount({ ...BAND, surface } as never)
    await ui.press({ key: 'rizz-dismiss' })
    await ui.unmount()
    expect(await drawn($, surface)).toBeUndefined()

    await $.tool.call({ tool: PROGRESS, title: 'Second', tasks: ['c'] } as never)
    expect(await drawn($, surface)).toContain('0/1')
  })

  test(`${surface}: /rizz-progress brings back a bar hidden for its plan`, async ($, on) => {
    engine(on)
    mock.store(on)
    on('ui.panes', () => ({ value: [] }) as never)
    on('ui.open', () => ({ value: { isPlaced: true } }) as never)
    await $.tool.call({ tool: PROGRESS, title: 'First', tasks: ['a', 'b'] } as never)
    const ui = await $.ui.mount({ ...BAND, surface } as never)
    await ui.press({ key: 'rizz-dismiss' })
    await ui.unmount()
    await $.tool.call({ tool: PROGRESS, title: 'First', tasks: ['a', 'b'], done: [1] } as never)
    expect(await drawn($, surface)).toBeUndefined()
    await $.command.run({ command: 'rizz-progress', args: '' } as never)
    expect(await drawn($, surface)).toContain('1/2')
  })

  test(`${surface}: a finished plan shows Done, then steps aside`, async ($, on) => {
    const clock = engine(on)
    await $.tool.call({ tool: PROGRESS, title: 'Ship it', tasks: ['a'] } as never)
    await $.tool.call({ tool: PROGRESS, finished: true } as never)
    expect(await drawn($, surface)).toContain('Done')
    await clock.advance(6 * 60_000)
    expect(await drawn($, surface)).toBeUndefined()
  })

  test(`${surface}: dollars by default, no rate limits`, async ($, on) => {
    engine(on)
    await $.tool.call({ tool: PROGRESS, title: 'Ship it', tasks: ['a', 'b'] } as never)
    expect(await drawn($, surface)).not.toContain('5h')
  })
}

test('rate-limit mode reads the session measure', { options: { costDisplay: 'rateLimit' } }, async ($, on) => {
  engine(on)
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  await $.tool.call({ tool: PROGRESS, title: 'Ship it', tasks: ['a', 'b'] } as never)
  await ($.session.measure as (e: unknown) => Promise<unknown>)({
    context: { window: 1_000_000, tokens: 50_000, percent: 5 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 42 },
      { kind: 'seven_day', percentUsed: 18.4 },
    ],
    cost: { usd: 1.23 },
    changed: ['rateLimits'],
  })
  for (const surface of SURFACES) {
    const row = await drawn($, surface)
    expect(row).toContain('5h 42% · 7d 18%')
    expect(row).not.toContain('$1.23')
  }
})

test('dollars mode shows the engine ledger', async ($, on) => {
  engine(on)
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  await $.tool.call({ tool: PROGRESS, title: 'Ship it', tasks: ['a', 'b'] } as never)
  await ($.session.measure as (e: unknown) => Promise<unknown>)({ context: { window: 1_000_000 }, rateLimits: [], cost: { usd: 1.23 }, changed: ['cost'] })
  for (const surface of SURFACES) expect(await drawn($, surface)).toContain('$1.23')
})
