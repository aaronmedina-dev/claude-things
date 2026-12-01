import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const BAND = {
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isWorking: false,
    maxRows: 20,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
  viewport: { columns: 100, rows: 40, isFullscreen: false },
} as const

// /clawd-wave as the person types it at the terminal.
const typed = (args: string) => ({
  command: 'clawd-wave',
  args,
  origin: { kind: 'composer' },
  presentation: { isFullscreen: false, columns: 100 },
}) as const

// What the engine would draw when the mod passes the band through.
const standInForEngine = (on: On) =>
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>stock</Text>
  })

// Clawd's body row, drawn whatever pose it is in.
const BODY = /█████/

// Clawd as each surface draws it: the terminal's block characters, elsewhere a picture of them.
const clawdOn = (surface: 'terminal' | 'desktop') => (surface === 'terminal' ? { type: 'Text', text: BODY } : { type: 'Svg' })

test('Clawd greets, then keeps animating after prompts', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  standInForEngine(on)
  on('prompt.submit', (_, e) => ({ text: e.text }))

  for (const surface of ['terminal', 'desktop'] as const) {
    await $.command.run(typed(''))
    const waving = await $.ui.mount({ plugin: 'clawd-wave', surface, ...BAND })
    expect(await waving.find({ type: 'Text', text: /Hi there/ })).toBeDefined()
    // The terminal draws the bubble's frame in box-drawing characters; elsewhere the host draws it.
    expect(await waving.find({ type: 'Text', text: /╭─/ })).toEqual(surface === 'terminal' ? expect.anything() : undefined)
    expect(await waving.find({ type: 'Text', text: 'stock' })).toBeDefined()
    await waving.unmount()

    await clock.advance(60_000)
    const idle = await $.ui.mount({ plugin: 'clawd-wave', surface, ...BAND })
    expect(await idle.find(clawdOn(surface) as never)).toBeDefined()
    await idle.unmount()

    await $.prompt.submit({ text: 'hello', wait: false, origin: { kind: 'composer' } })
    await clock.advance(30_000)
    const after = await $.ui.mount({ plugin: 'clawd-wave', surface, ...BAND })
    expect(await after.find(clawdOn(surface) as never)).toBeDefined()
    expect(await after.find({ type: 'Text', text: 'stock' })).toBeDefined()
    await after.unmount()
  }
})

test('/clawd-wave off hides Clawd and /clawd-wave on brings the wave back', async ($, on) => {
  mock.clock(on)
  mock.store(on)
  standInForEngine(on)

  for (const surface of ['terminal', 'desktop'] as const) {
    await $.command.run(typed(''))
    const off = await $.command.run(typed('off'))
    expect(off.text).toMatch(/hidden/)
    const still = await $.ui.mount({ plugin: 'clawd-wave', surface, ...BAND })
    expect(await still.find(clawdOn(surface) as never)).toBeUndefined()
    await still.unmount()

    await $.command.run(typed('on'))
    const back = await $.ui.mount({ plugin: 'clawd-wave', surface, ...BAND })
    expect(await back.find({ type: 'Text', text: /Hi there/ })).toBeDefined()
    await back.unmount()
  }
})
