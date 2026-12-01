import { expect, test } from 'claude-code/testing'

const PANE = {
  component: 'Pane',
  requestId: 'idea-jar',
  props: {
    title: 'Idea jar',
    isFocused: true,
    bodyColumns: 70,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
  viewport: { columns: 200, rows: 40, isFullscreen: true },
} as const

test('the empty jar shows its bins and the add box on every surface', async $ => {
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'idea-jar', surface, ...PANE })
    expect((await ui.find({ type: 'Text', text: /^List 0$/ }))?.text).toBe('List 0')
    expect(await ui.find({ key: 'tab-list' })).toBeUndefined()
    expect(await ui.find({ key: 'tab-trash' })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /jar is empty/ }))?.text).toContain('The jar is empty')
    expect((await ui.find({ type: 'Text', text: /J A R/ }))?.text).toBe('✦ I D E A   J A R')
    await ui.unmount()
  }
})
