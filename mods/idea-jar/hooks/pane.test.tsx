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

// A drawn pane as plain data, read for how its parts are laid out.
type Drawn = string | { type: string; props?: Record<string, unknown>; children?: Drawn[] }

const keyOf = (node: Drawn) => (typeof node === 'string' ? undefined : node.props?.key)
const boxOf = (node: Drawn, firstKey: string): Exclude<Drawn, string> | undefined => {
  if (typeof node === 'string') return undefined
  if (node.children?.[0] !== undefined && keyOf(node.children[0]) === firstKey) return node
  for (const child of node.children ?? []) {
    const found = boxOf(child, firstKey)
    if (found !== undefined) return found
  }
  return undefined
}

test('the tab row breaks between tabs, never inside one, where the pane is too narrow for all four', async $ => {
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'idea-jar', surface, ...PANE })
    const row = boxOf((await ui.drawn()) as Drawn, 'tab-list-chip')
    // Each tab is one Box of the row. A row that may not wrap squeezes them until their labels break.
    expect(row?.children?.map(keyOf)).toEqual(['tab-list-chip', 'tab-done-chip', 'tab-archived-chip', 'tab-trash-chip'])
    expect(row?.props).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap', columnGap: 2 })
    // A gap between rows too would leave blank rows between the wrapped tabs.
    expect(row?.props).not.toHaveProperty('gap')
    expect(row?.props).not.toHaveProperty('rowGap')
    await ui.unmount()
  }
})
