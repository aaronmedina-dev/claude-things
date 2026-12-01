import { expect, test } from 'claude-code/testing'

const PANE = {
  component: 'Pane',
  requestId: 'commit-guard',
  props: {
    title: 'Commit check',
    isFocused: true,
    bodyColumns: 90,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
  viewport: { columns: 200, rows: 50, isFullscreen: true },
} as const

test('with nothing held the pane says so on every surface', async $ => {
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'commit-guard', surface, ...PANE })
    expect((await ui.find({ type: 'Text', text: /No commit is waiting/ }))?.text).toBe('No commit is waiting for review.')
    await ui.unmount()
  }
})
