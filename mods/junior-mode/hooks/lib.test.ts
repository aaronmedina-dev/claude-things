import { expect, test } from 'claude-code/testing'

import { AGENT_MARK, LEVELS, OFF_NOTE, agentNote, levelList, mainNote, parseArgs, statusText, toLevel } from './lib'

test('no argument asks for the state, and on and off are read in any case', () => {
  expect(parseArgs('')).toEqual({ kind: 'show' })
  expect(parseArgs('   ')).toEqual({ kind: 'show' })
  expect(parseArgs('on')).toEqual({ kind: 'on' })
  expect(parseArgs(' ON ')).toEqual({ kind: 'on' })
  expect(parseArgs('off')).toEqual({ kind: 'off' })
})

test('a level turns the mode on at that level, however it is spelled', () => {
  for (const level of LEVELS) {
    expect(parseArgs(String(level))).toEqual({ kind: 'on', level })
    expect(parseArgs(`on ${level}`)).toEqual({ kind: 'on', level })
    expect(parseArgs(`level ${level}`)).toEqual({ kind: 'on', level })
    expect(parseArgs(`on level ${level}`)).toEqual({ kind: 'on', level })
  }
})

test('anything else is answered with the usage line', () => {
  for (const args of ['0', '6', '3.5', '33', 'max', 'level', 'on 9', 'off 3', '3 on', 'on 3 now', 'toggle']) {
    expect(parseArgs(args)).toEqual({ kind: 'usage' })
  }
})

test('a setting spells a level only as one digit from 1 to 5', () => {
  expect(toLevel('1')).toBe(1)
  expect(toLevel(' 5 ')).toBe(5)
  for (const value of ['0', '6', '', 'three', 3, undefined, null]) expect(toLevel(value)).toBeUndefined()
})

test('every level has a note of its own, for the main thread and for an agent', () => {
  expect(new Set(LEVELS.map(mainNote)).size).toBe(LEVELS.length)
  expect(new Set(LEVELS.map(agentNote)).size).toBe(LEVELS.length)
  for (const level of LEVELS) {
    expect(mainNote(level)).toContain(`level ${level} of 5`)
    expect(agentNote(level)).toContain(`${AGENT_MARK} ${level} of 5`)
  }
})

test('the main note covers explanations, questions and documentation, and leaves code and commits alone', () => {
  const note = mainNote(3)
  expect(note).toContain('questions you ask them')
  expect(note).toContain('documentation you write or edit')
  expect(note).toContain('does not apply to code, identifiers, commands, commit messages or pull request descriptions')
  expect(note).toContain('never less information')
})

test('an agent is told the level is for what people read, not for its own report', () => {
  const note = agentNote(2)
  expect(note).toContain('documentation files')
  expect(note).toContain('Your final report to the agent that started you is not for that reader')
  expect(mainNote(2)).not.toContain(AGENT_MARK)
})

test('the status line, the level list and the off note name what they are', () => {
  expect(statusText(3)).toBe('junior mode 3 · junior developer')
  expect(levelList()).toBe('1 new to tech · 2 knows the basic terms · 3 junior developer · 4 junior on this stack · 5 strong junior')
  expect(OFF_NOTE).toContain('no longer apply')
})
