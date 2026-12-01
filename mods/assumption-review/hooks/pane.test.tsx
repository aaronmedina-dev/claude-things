import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  component: 'Pane',
  requestId: 'assumptions',
  props: {
    title: 'Assumptions',
    isFocused: true,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
  viewport: { columns: 200, rows: 40, isFullscreen: true },
} as const

test('the pane says when there is nothing to review, on every surface', async $ => {
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'assumption-review', surface, ...PANE })
    expect((await ui.find({ type: 'Text', text: /No assumptions/ }))?.text).toBe('No assumptions to review.')
    await ui.unmount()
  }
})

// A finished task with two assumptions: the pane draws a card for each, a correction box for a wrong one, and
// says what Submit will do.
test('the review draws a card per assumption and a correction box for a wrong one', async ($, on) => {
  const clock = mock.clock(on)
  on('model.fork', () => ({ value: { isAnswered: true, text: '["I assumed A.", "I assumed B."]' } }) as never)
  on('env.get', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  on('turn.complete', () => ({ text: '' }) as never)
  await $.turn.complete({ reason: 'answer', isAborted: false, answer: 'Done.', turnId: 't1' } as never)
  await clock.advance(10)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'assumption-review', surface, ...PANE })
    expect(await ui.find({ type: 'Text', text: /0 of 2 reviewed/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /2\. I assumed B\./ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Tag 2 more to submit.' })).toBeDefined()
    expect(await ui.find({ type: 'Input' })).toBeUndefined()
    await ui.unmount()
  }

  const terminal = await $.ui.mount({ plugin: 'assumption-review', surface: 'terminal', ...PANE })
  await terminal.press({ key: 'wrong-t1-1' })
  await terminal.unmount()
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'assumption-review', surface, ...PANE })
    expect(await ui.find({ type: 'Text', text: /1 of 2 reviewed · 1 wrong/ })).toBeDefined()
    expect(await ui.find({ type: 'Input' })).toBeDefined()
    await ui.unmount()
  }
})
