import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const band = (bodyColumns: number) =>
  ({
    component: 'AbovePrompt',
    props: {
      hasSurvey: false,
      isWorking: false,
      maxRows: 20,
      bodyColumns,
      scroll: { offset: 0, bodyRows: 20 },
      view: {},
    },
    viewport: { columns: bodyColumns, rows: 40, isFullscreen: false },
  }) as const

const OUTPUT: Record<string, string> = {
  sysctl: `${48 * 1024 ** 3}\n`,
  iostat: ' us sy id   1m   5m   15m\n 20 10 70  4.6 3.8 3.6\n',
  vm_stat:
    'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages wired down: 1.\nPages purgeable: 0.\n' +
    'Anonymous pages: 786431.\nPages occupied by compressor: 0.\n',
  ping: 'round-trip min/avg/max/stddev = 9.000/9.000/9.000/nan ms\n',
}

// The machine beneath: canned command output, and Clawd's band drawn as "clawd" (or another mod's row).
const standIns = (on: On, beneath = 'clawd') => {
  on('process.run', (_, e) => ({
    value: {
      exitCode: 0,
      stdout: OUTPUT[e.argv[0] ?? ''] ?? '',
      stderr: '',
      isStdoutTruncated: false,
      isStderrTruncated: false,
    },
  }))
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>{beneath}</Text>
  })
}

const typed = (args: string) =>
  ({ command: 'system-monitor', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 160 } }) as const

// A drawn band as plain data, read for where its parts sit.
type Drawn = string | { type: string; props?: Record<string, unknown>; children?: Drawn[] }

const shown = (node: Drawn): string => (typeof node === 'string' ? node : (node.children ?? []).map(shown).join(''))
const holds = (node: Drawn, text: RegExp): boolean =>
  typeof node !== 'string' && ((node.type === 'Text' && text.test(shown(node))) || (node.children ?? []).some(child => holds(child, text)))

// How the nearest Box around both texts lays them out: `row` side by side, `column` one over the other.
const laidOut = (node: Drawn, a: RegExp, b: RegExp): unknown => {
  if (typeof node === 'string') return undefined
  const inner = (node.children ?? []).find(child => holds(child, a) && holds(child, b))
  return inner === undefined ? node.props?.flexDirection : laidOut(inner, a, b)
}

const drawnBand = async ($: Engine, bodyColumns: number): Promise<Drawn> => {
  const ui = await $.ui.mount({ plugin: 'system-monitor', surface: 'terminal', ...band(bodyColumns) })
  const tree = (await ui.drawn()) as Drawn
  await ui.unmount()
  return tree
}

test('the panel sits beside Clawd on a wide band and under it on a narrow one', async ($, on) => {
  mock.clock(on)
  mock.store(on)
  mock.env(on, {})
  standIns(on)
  await $.command.run({
    command: 'system-monitor',
    args: 'on',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 160 },
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    const wide = await $.ui.mount({ plugin: 'system-monitor', surface, ...band(160) })
    expect(await wide.find({ type: 'Text', text: 'clawd' })).toBeDefined()
    expect(await wide.find({ type: 'Text', text: '███░░░░░░░ 30%' })).toBeDefined()
    expect(await wide.find({ type: 'Text', text: '● online 9ms' })).toBeDefined()
    await wide.unmount()

    const narrow = await $.ui.mount({ plugin: 'system-monitor', surface, ...band(90) })
    expect(await narrow.find({ type: 'Text', text: 'clawd' })).toBeDefined()
    expect(await narrow.find({ type: 'Text', text: '30%' })).toBeDefined()
    await narrow.unmount()
  }

  await $.command.run({
    command: 'system-monitor',
    args: 'off',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 160 },
  })
  const hidden = await $.ui.mount({ plugin: 'system-monitor', surface: 'terminal', ...band(160) })
  expect(await hidden.find({ type: 'Text', text: /30%/ })).toBeUndefined()
  await hidden.unmount()
})

test('the panel is at Clawd’s side when Clawd’s hook is beneath the panel’s', async ($, on) => {
  mock.clock(on)
  mock.store(on)
  mock.env(on, {})
  standIns(on)
  await $.command.run(typed('on'))

  expect(laidOut(await drawnBand($, 160), /^clawd$/, /30%/)).toBe('row')
  expect(laidOut(await drawnBand($, 90), /^clawd$/, /30%/)).toBe('column')
})

test(
  'and when Clawd’s hook is above it: the panel hands over the band split in two, for Clawd to stand over the left side',
  {
    plugins: [
      {
        // Stands as clawd-wave does: over the left side of a band split in two, else over all of it.
        name: 'clawd-stand-in',
        tier: 'prepend',
        register(on) {
          on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
            const { Box, Text } = $.ui.resolve(e)
            const below = await next(e)
            const isSplit =
              below.type === 'Box' && below.props?.flexDirection === 'row' && below.props.justifyContent === 'space-between' && below.children?.length === 2
            const [left, right] = isSplit ? (below.children ?? []) : [below]
            const stack = (
              <Box flexDirection="column">
                <Text>clawd</Text>
                {left}
              </Box>
            )
            return right === undefined ? (
              stack
            ) : (
              <Box flexDirection="row" justifyContent="space-between">
                {stack}
                {right}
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
    mock.env(on, {})
    standIns(on, 'status')
    await $.command.run(typed('on'))

    const wide = await drawnBand($, 160)
    expect(laidOut(wide, /^clawd$/, /30%/)).toBe('row')
    // Another mod's row beneath both is still there, under Clawd.
    expect(laidOut(wide, /^clawd$/, /^status$/)).toBe('column')
    const narrow = await drawnBand($, 90)
    expect(laidOut(narrow, /^clawd$/, /30%/)).toBe('column')
    expect(holds(narrow, /^status$/)).toBe(true)
  },
)
