import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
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

// A drawn band as plain data, read for where its parts sit.
type Drawn = string | { type: string; props?: Record<string, unknown>; children?: Drawn[] }
type Is = (node: Drawn) => boolean

const shown = (node: Drawn): string => (typeof node === 'string' ? node : (node.children ?? []).map(shown).join(''))
const holds = (node: Drawn, is: Is): boolean => is(node) || (typeof node !== 'string' && (node.children ?? []).some(child => holds(child, is)))
const isClawd: Is = node => typeof node !== 'string' && (node.type === 'Svg' || (node.type === 'Text' && BODY.test(shown(node))))
const says = (text: string): Is => node => typeof node !== 'string' && node.type === 'Text' && shown(node) === text

// How the nearest Box around both lays them out: `row` side by side, `column` one over the other.
const laidOut = (node: Drawn, a: Is, b: Is): unknown => {
  if (typeof node === 'string') return undefined
  const inner = (node.children ?? []).find(child => holds(child, a) && holds(child, b))
  return inner === undefined ? node.props?.flexDirection : laidOut(inner, a, b)
}

const drawnBand = async ($: Engine, surface: 'terminal' | 'desktop'): Promise<Drawn> => {
  const ui = await $.ui.mount({ plugin: 'clawd-wave', surface, ...BAND })
  const band = (await ui.drawn()) as Drawn
  await ui.unmount()
  return band
}

// The band's other tenants are stand-ins: another mod's status row, and a panel a mod pushes to the band's
// right edge around what is beneath its hook, as system-monitor does.
test('a panel at the band’s right edge stays beside Clawd when its mod’s hook is beneath Clawd’s', async ($, on) => {
  mock.clock(on)
  mock.store(on)
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="row" justifyContent="space-between">
        <Box flexDirection="column">
          <Text>status</Text>
        </Box>
        <Box flexDirection="column" marginLeft={2} flexShrink={0}>
          <Text>panel</Text>
        </Box>
      </Box>
    )
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    await $.command.run(typed(''))
    const band = await drawnBand($, surface)
    expect(laidOut(band, isClawd, says('panel'))).toBe('row')
    // The other mod's row is still there, under Clawd.
    expect(laidOut(band, isClawd, says('status'))).toBe('column')
  }
})

test(
  'and when that mod’s hook is above Clawd’s, the band reads the same',
  {
    plugins: [
      {
        name: 'panel-stand-in',
        tier: 'prepend',
        register(on) {
          on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
            const { Box, Text } = $.ui.resolve(e)
            return (
              <Box flexDirection="row" justifyContent="space-between">
                <Box flexDirection="column">{await next(e)}</Box>
                <Box flexDirection="column" marginLeft={2} flexShrink={0}>
                  <Text>panel</Text>
                </Box>
              </Box>
            )
          })
        },
      },
    ],
  },
  async ($, on) => {
    mock.clock(on)
    mock.store(on)
    on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
      const { Text } = $.ui.resolve(e)
      return <Text>status</Text>
    })

    for (const surface of ['terminal', 'desktop'] as const) {
      await $.command.run(typed(''))
      const band = await drawnBand($, surface)
      expect(laidOut(band, isClawd, says('panel'))).toBe('row')
      expect(laidOut(band, isClawd, says('status'))).toBe('column')
    }
  },
)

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
