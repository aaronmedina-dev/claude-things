import { describe, expect, test } from 'claude-code/testing'

import { checkSubmit, correctionPrompt, idleReply, parseAssumptions, parseCommand, reviewPrompt, submitSummary, toAssumptions } from './lib'

describe('assumption-review', () => {
  test('reads the JSON list out of the reply, dropping blanks, duplicates and non-strings', async () => {
    const reply = 'Here you go:\n["Assumed Node 20", "  Assumed   Node 20 ", "", 3, "Assumed the main branch"]'
    expect(parseAssumptions(reply)).toEqual(['Assumed Node 20', 'Assumed the main branch'])
    expect(parseAssumptions('[]')).toEqual([])
    expect(parseAssumptions('No assumptions.')).toEqual([])
    expect(parseAssumptions('[not json')).toEqual([])
  })

  test('caps the list and cuts a very long answer in the review prompt', async () => {
    const many = JSON.stringify(Array.from({ length: 12 }, (_, i) => `Assumed ${i}`))
    expect(parseAssumptions(many)).toHaveLength(8)
    expect(reviewPrompt('x'.repeat(7000))).toContain('[answer cut for length]')
  })

  test('submit needs every item tagged; a wrong one may be left without a correction', async () => {
    const items = toAssumptions('t1', ['A', 'B'])
    expect(checkSubmit(items)).toEqual({ isReady: false, problem: 'Tag every assumption first (2 left)' })

    const tagged = [
      { ...items[0]!, verdict: 'correct' as const },
      { ...items[1]!, verdict: 'wrong' as const, correction: '  ' },
    ]
    expect(checkSubmit(tagged)).toEqual({ isReady: true })
    expect(checkSubmit([tagged[0]!, { ...tagged[1]!, correction: 'Use B2' }])).toEqual({ isReady: true })
  })

  test('reads /assumption-review arguments', async () => {
    expect(parseCommand('')).toEqual({ kind: 'open' })
    expect(parseCommand(' ON ')).toEqual({ kind: 'set', isEnabled: true })
    expect(parseCommand('off')).toEqual({ kind: 'set', isEnabled: false })
    expect(parseCommand('maybe')).toEqual({ kind: 'usage' })
  })

  test('with no review to open, says why and whether the check is on', async () => {
    expect(idleReply(false, true)).toBe('No assumptions to review. Assumption review is on for this session.')
    expect(idleReply(true, true)).toBe('Still checking the last task for assumptions.')
    expect(idleReply(false, false)).toContain('off for this session: /assumption-review on turns it on')
    expect(idleReply(true, false)).toContain('off for this session')
  })

  test('builds the rerun prompt only when something was wrong', async () => {
    const [a, b] = toAssumptions('t1', ['the API is v1', 'tests use Jest'])
    expect(correctionPrompt([{ ...a!, verdict: 'correct' }, { ...b!, verdict: 'correct' }])).toBeUndefined()

    const prompt = correctionPrompt([
      { ...a!, verdict: 'wrong', correction: 'It is v2' },
      { ...b!, verdict: 'correct' },
    ])
    expect(prompt).toContain('1. You assumed: the API is v1')
    expect(prompt).toContain('   Correction: It is v2')
    expect(prompt).toContain('- tests use Jest')
    expect(prompt).toContain('Redo the steps of the last task')
    expect(prompt).not.toContain('ask me what is right')
  })

  test('asks the model to question the user about wrong assumptions left without a correction', async () => {
    const [a, b] = toAssumptions('t1', ['the API is v1', 'tests use Jest'])
    const prompt = correctionPrompt([
      { ...a!, verdict: 'wrong', correction: '' },
      { ...b!, verdict: 'wrong', correction: 'Use Vitest' },
    ])
    expect(prompt).toContain('1. You assumed: the API is v1')
    expect(prompt).toContain('   Correction: not given yet, ask me what is right.')
    expect(prompt).toContain('   Correction: Use Vitest')
    expect(prompt).toContain('Before redoing anything, ask me what is right for the assumption')
  })
})

test('the summary says what Submit will do', () => {
  const items = toAssumptions('t', ['a', 'b', 'c'])
  expect(submitSummary(items)).toBe('Tag 3 more to submit.')
  const correct = items.map(item => ({ ...item, verdict: 'correct' as const }))
  expect(submitSummary(correct)).toBe('Submit confirms all 3; nothing is rerun.')
  const fixed = [{ ...correct[0]!, verdict: 'wrong' as const, correction: 'use b' }, ...correct.slice(1)]
  expect(submitSummary(fixed)).toBe('Claude redoes the affected steps with your 1 correction.')
  const asked = [...fixed.slice(0, 2), { ...correct[2]!, verdict: 'wrong' as const }]
  expect(submitSummary(asked)).toBe('Claude first asks you what is right for the one marked Wrong without a correction, then redoes the affected steps.')
})
