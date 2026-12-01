import { expect, test } from 'claude-code/testing'

const PANE = {
  component: 'Pane',
  requestId: 'history',
  props: {
    title: 'History',
    isFocused: true,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
  viewport: { columns: 200, rows: 40, isFullscreen: true },
} as const

test('the history pane draws its heading, search box and a status line on every surface', async $ => {
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'history', surface, ...PANE })
    expect((await ui.find({ type: 'Text', text: /H I S T O R Y/ }))?.text).toBe('H I S T O R Y')
    expect(await ui.find({ key: 'history-search' })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /session|transcripts/ }))?.text).toBeDefined()
    await ui.unmount()
  }
})

test('the search box takes the keyboard when the pane does, so typing filters without a Tab', async $ => {
  const ui = await $.ui.mount({ plugin: 'history', surface: 'terminal', ...PANE })
  expect((await ui.find({ type: 'Input' }))?.props.autoFocus).toBe(true)
  await ui.unmount()
})

test('typing in the search box keeps the words as the search', async $ => {
  const ui = await $.ui.mount({ plugin: 'history', surface: 'terminal', ...PANE })
  await ui.input({ key: 'history-search', text: 'zzqq-no-such-session', kind: 'change' })
  expect((await ui.find({ key: 'history-search' }))?.text).toBe('zzqq-no-such-session')
  await ui.unmount()
})

test('Enter keeps the words in the search box: it is drawn as a new field holding them', async ($, on) => {
  // The terminal empties a field on Enter, so the same field drawn again would show its placeholder.
  on('env.get', () => ({ value: '/home/tester' }))
  on('fs.exists', () => ({ value: false }))

  const ui = await $.ui.mount({ plugin: 'history', surface: 'terminal', ...PANE })
  await ui.input({ key: 'history-search', text: 'zzqq-no-such-session', kind: 'change' })
  await ui.input({ key: 'history-search', text: 'zzqq-no-such-session' })
  const box = await ui.find({ type: 'Input' })
  expect(box?.key).not.toBe('history-search')
  expect(box?.props.value).toBe('zzqq-no-such-session')
  expect(box?.props.autoFocus).toBe(true)
  await ui.unmount()
})
