import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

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

// A finished task with two assumptions, on an engine that answers every open "placed" and lists the pane as shown
// but without the keyboard: what it says of a pane under Claude Code's own diff panel, which it never draws.
function coveredEngine(on: On) {
  const clock = mock.clock(on)
  const state = { toasts: [] as string[], isFocused: false }
  on('model.fork', () => ({ value: { isAnswered: true, text: '["I assumed A.", "I assumed B."]' } }) as never)
  on('env.get', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.panes', () => ({ value: [{ id: 'assumptions', title: 'Assumptions', isShown: true, isFocused: state.isFocused, isPlaced: true }] }))
  on('ui.status', () => ({ value: undefined }) as never)
  on('ui.toast', (_$, e) => {
    state.toasts.push(e.text)
    return { value: undefined } as never
  })
  on('turn.complete', () => ({ text: '' }) as never)
  return { clock, state }
}

const finish = ($: Engine, turnId: string) => $.turn.complete({ reason: 'answer', isAborted: false, answer: 'Done.', turnId } as never)
const typed = ($: Engine) => $.command.run({ command: 'assumption-review', args: '', presentation: { isFullscreen: true, columns: 150 } } as never)

test('a review the surface never draws is announced, and /assumption-review does not claim it is up', async ($, on) => {
  const { clock, state } = coveredEngine(on)
  await finish($, 'covered')
  await clock.advance(10)
  expect(state.toasts).toEqual([])
  await clock.advance(2000)
  expect(state.toasts).toEqual(['2 assumptions to review, but not on screen. If the "files changed" panel is in the way, run /diff.'])

  const reply = typed($)
  await clock.advance(1000)
  expect((await reply).text).toBe(
    '2 assumptions to review, but the pane did not come to the front. If the "files changed" panel is in the way, /diff or its ✕ closes it.',
  )

  // The keyboard reaches a pane that did come to the front a moment after the open resolves.
  void clock.sleep(150).then(() => {
    state.isFocused = true
  })
  const lateReply = typed($)
  await clock.advance(1000)
  expect((await lateReply).text).toBe('2 assumptions to review.')
  expect((await typed($)).text).toBe('2 assumptions to review.')
})

test('a review the surface draws in time is not announced', async ($, on) => {
  const { clock, state } = coveredEngine(on)
  await finish($, 'drawn')
  await clock.advance(10)
  const ui = await $.ui.mount({ plugin: 'assumption-review', surface: 'terminal', ...PANE })
  await ui.unmount()
  await clock.advance(2000)
  expect(state.toasts).toEqual([])
})

// The one command does both jobs: no argument opens the review, "on" and "off" switch the check for the session.
test('/assumption-review off drops the review and stops the check, and on brings the check back', async ($, on) => {
  const { clock } = coveredEngine(on)
  on('ui.close', () => ({ value: undefined }) as never)
  const run = (args: string) => $.command.run({ command: 'assumption-review', args, presentation: { isFullscreen: false, columns: 150 } } as never)

  expect((await run('')).text).toBe('No assumptions to review. Assumption review is on for this session.')
  expect((await run('maybe')).text).toBe('Usage: /assumption-review [on|off]')

  await finish($, 'first')
  await clock.advance(10)
  expect((await run('')).text).toBe('2 assumptions to review.')

  expect((await run('off')).text).toBe('Assumption review is off for this session. Turn it back on with /assumption-review on.')
  expect((await run('')).text).toBe('No assumptions to review. Assumption review is off for this session: /assumption-review on turns it on.')
  await finish($, 'while-off')
  await clock.advance(10)
  expect((await run('')).text).toContain('off for this session')

  expect((await run(' ON ')).text).toBe('Assumption review is on: finished tasks will be checked for assumptions.')
  await finish($, 'back-on')
  await clock.advance(10)
  expect((await run('')).text).toBe('2 assumptions to review.')
})
