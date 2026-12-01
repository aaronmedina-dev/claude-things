import { expect, test } from 'claude-code/testing'

const PANE = {
  component: 'Pane',
  requestId: 'approval-stats',
  props: {
    title: 'Approval stats',
    isFocused: true,
    bodyColumns: 70,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
  viewport: { columns: 200, rows: 50, isFullscreen: true },
} as const

test('the pane draws both charts and switches period with its buttons, on every surface', async $ => {
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'approval-stats', surface, ...PANE })
    await ui.press({ key: 'period-week' })
    expect(await ui.find({ type: 'Text', text: /Prompts answered by hand/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Time waiting on you/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /This week/ })).toBeDefined()
    await ui.press({ key: 'period-day' })
    expect(await ui.find({ type: 'Text', text: /Today/ })).toBeDefined()
    expect((await ui.findAll({ type: 'Text', text: /│/ })).length).toBeGreaterThanOrEqual(28)
    await ui.unmount()
  }
})
