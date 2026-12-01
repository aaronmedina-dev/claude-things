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

test('typing in the search box keeps the words as the search', async $ => {
  const ui = await $.ui.mount({ plugin: 'history', surface: 'terminal', ...PANE })
  await ui.input({ key: 'history-search', text: 'zzqq-no-such-session', kind: 'change' })
  expect((await ui.find({ key: 'history-search' }))?.text).toBe('zzqq-no-such-session')
  await ui.unmount()
})
