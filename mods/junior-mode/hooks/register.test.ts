import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { AGENT_MARK, OFF_NOTE, agentNote, mainNote } from './lib'

const typed = (args: string) =>
  ({ command: 'junior-mode', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 160 } }) as const

// The engine beneath the mod: it records the notes that entered beside each prompt, the prompt each
// agent started with, and every write to the status line.
const beneath = (on: On) => {
  const seen = {
    contexts: [] as (readonly string[] | undefined)[],
    agentPrompts: [] as string[],
    statuses: [] as (string | undefined)[],
  }
  on('prompt.submit', (_, e) => {
    seen.contexts.push(e.context)
    return { text: e.text, context: e.context }
  })
  on('agent.spawn', (_, e) => {
    seen.agentPrompts.push(e.prompt)
    return { model: 'claude-opus-5-5', agentId: 'a1' }
  })
  on('ui.status', (_, e) => {
    seen.statuses.push(e.text)
    return { value: undefined } as never
  })
  return seen
}

const say = ($: Engine, text: string) => $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
const spawn = ($: Engine, extra: Record<string, unknown> = {}) =>
  $.agent.spawn({ prompt: 'Write the README', description: 'docs', subagentType: 'general-purpose', ...extra } as never)

test('the mode starts off: a prompt and an agent go through as they came', async ($, on) => {
  const seen = beneath(on)
  await say($, 'hello')
  await spawn($)
  expect(seen.contexts).toEqual([undefined])
  expect(seen.agentPrompts).toEqual(['Write the README'])
  expect((await $.command.run(typed(''))).text).toContain('Junior mode is off. /junior-mode on starts it at level 3.')
})

test('on puts the level note beside every prompt and on the status line', async ($, on) => {
  const seen = beneath(on)
  const answer = await $.command.run(typed('on'))
  expect(answer.text).toContain('Junior mode on at level 3 of 5 (junior developer)')
  expect(seen.statuses).toEqual(['junior mode 3 · junior developer'])

  await say($, 'what is a webhook?')
  await say($, 'and a queue?')
  expect(seen.contexts).toEqual([[mainNote(3)], [mainNote(3)]])
  expect((await $.command.run(typed(''))).text).toContain('Junior mode is on at level 3 of 5 (junior developer).')
})

test('a note is added after the context a prompt already carries', async ($, on) => {
  const seen = beneath(on)
  await $.command.run(typed('2'))
  await $.prompt.submit({ text: 'hi', wait: false, origin: { kind: 'composer' }, context: ['from another mod'] })
  expect(seen.contexts).toEqual([['from another mod', mainNote(2)]])
})

test('a level turns the mode on at that level, and a new level replaces it', async ($, on) => {
  const seen = beneath(on)
  await $.command.run(typed('1'))
  await say($, 'one')
  await $.command.run(typed('level 5'))
  await say($, 'two')
  expect(seen.contexts).toEqual([[mainNote(1)], [mainNote(5)]])
  expect(seen.statuses).toEqual(['junior mode 1 · new to tech', 'junior mode 5 · strong junior'])
})

test('off stops the notes, clears the status line and tells the model the earlier notes are over', async ($, on) => {
  const seen = beneath(on)
  await $.command.run(typed('4'))
  const answer = await $.command.run(typed('off'))
  expect(answer.text).toBe('Junior mode off.')
  expect(answer.context).toEqual([OFF_NOTE])
  expect(seen.statuses).toEqual(['junior mode 4 · junior on this stack', undefined])

  await say($, 'hello')
  await spawn($)
  expect(seen.contexts).toEqual([undefined])
  expect(seen.agentPrompts).toEqual(['Write the README'])

  const again = await $.command.run(typed('off'))
  expect(again.text).toBe('Junior mode is already off.')
  expect(again.context).toBeUndefined()
})

test('on goes back to the level last used in the session', async ($, on) => {
  const seen = beneath(on)
  await $.command.run(typed('5'))
  await $.command.run(typed('off'))
  expect((await $.command.run(typed(''))).text).toContain('/junior-mode on starts it at level 5.')
  await $.command.run(typed('on'))
  await say($, 'hello')
  expect(seen.contexts).toEqual([[mainNote(5)]])
})

test('the default level setting decides where on starts', { options: { defaultLevel: '1' } }, async ($, on) => {
  const seen = beneath(on)
  await $.command.run(typed('on'))
  await say($, 'hello')
  expect(seen.contexts).toEqual([[mainNote(1)]])
})

test('an agent started while the mode is on is handed the level at the end of its task', async ($, on) => {
  const seen = beneath(on)
  await $.command.run(typed('2'))
  await spawn($)
  expect(seen.agentPrompts).toEqual([`Write the README\n\n${agentNote(2)}`])
})

test('a fork and a prompt that already carries the note are left as they are', async ($, on) => {
  const seen = beneath(on)
  await $.command.run(typed('3'))
  await spawn($, { subagentType: 'fork' })
  const noted = `Write the guide\n\n${AGENT_MARK} 3 of 5`
  await spawn($, { prompt: noted })
  expect(seen.agentPrompts).toEqual(['Write the README', noted])
})

test('the mode’s own command line gets no note, and a wrong argument changes nothing', async ($, on) => {
  const seen = beneath(on)
  await $.command.run(typed('3'))
  await $.prompt.submit({
    text: '/junior-mode 4',
    wait: false,
    origin: { kind: 'composer' },
    command: { name: 'junior-mode', args: '4' },
  } as never)
  expect(seen.contexts).toEqual([undefined])

  expect((await $.command.run(typed('9'))).text).toBe('Usage: /junior-mode [on|off|1-5]')
  await say($, 'hello')
  expect(seen.contexts[1]).toEqual([mainNote(3)])
})

test('a reload puts the status line back while the mode is on', async ($, on) => {
  const seen = beneath(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }) as never)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true } as never)
  expect(seen.statuses).toEqual([])
  await $.command.run(typed('2'))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true } as never)
  expect(seen.statuses).toEqual(['junior mode 2 · knows the basic terms', 'junior mode 2 · knows the basic terms'])
})
