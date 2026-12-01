import { expect, mock, test } from 'claude-code/testing'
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

// The machine beneath: canned command output, and Clawd's band drawn as "clawd".
const standIns = (on: On) => {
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
    return <Text>clawd</Text>
  })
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
