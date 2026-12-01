import { describe, expect, test } from 'claude-code/testing'

import {
  addIdea,
  barWidth,
  progressBar,
  relativeTime,
  countBins,
  deleteForever,
  editIdea,
  formatStamp,
  inBin,
  moveToBin,
  parseIdeas,
  shiftInBin,
  splitIdea,
} from './lib'

const seed = () => {
  let ideas = addIdea([], 'first', 100, 'a')
  ideas = addIdea(ideas, 'second', 200, 'b')
  ideas = addIdea(ideas, '  third  ', 300, 'c')
  return ideas
}

describe('idea-jar', () => {
  test('adds trimmed ideas to the list with a created timestamp, ignoring blanks', async () => {
    const ideas = addIdea(seed(), '   ', 400, 'd')
    expect(ideas.map(i => i.text)).toEqual(['first', 'second', 'third'])
    expect(ideas[2]).toEqual({ id: 'c', text: 'third', body: '', bin: 'list', createdAt: 300, updatedAt: 300 })
  })

  test('editing changes the text and the updated timestamp only', async () => {
    const edited = editIdea(seed(), 'b', { text: 'second, refined' }, 500)
    expect(edited[1]).toEqual({ id: 'b', text: 'second, refined', body: '', bin: 'list', createdAt: 200, updatedAt: 500 })
    expect(editIdea(seed(), 'b', { text: 'second' }, 500)[1]?.updatedAt).toBe(200)
    expect(editIdea(seed(), 'b', { text: '   ' }, 500)[1]?.text).toBe('second')

    const detailed = editIdea(seed(), 'a', { body: '  More about it  ' }, 600)
    expect(detailed[0]).toMatchObject({ text: 'first', body: 'More about it', updatedAt: 600 })
    expect(editIdea(detailed, 'a', { body: '' }, 700)[0]).toMatchObject({ body: '', updatedAt: 700 })
  })

  test('done, archive and trash move to their bins and back to the end of the list', async () => {
    let ideas = moveToBin(seed(), 'a', 'done', 600)
    ideas = moveToBin(ideas, 'b', 'trash', 700)
    ideas = moveToBin(ideas, 'c', 'archived', 800)
    expect(countBins(ideas)).toEqual({ list: 0, done: 1, archived: 1, trash: 1 })
    expect(inBin(ideas, 'trash')[0]?.updatedAt).toBe(700)

    ideas = moveToBin(ideas, 'b', 'list', 900)
    ideas = moveToBin(ideas, 'a', 'list', 950)
    expect(inBin(ideas, 'list').map(i => i.id)).toEqual(['b', 'a'])
  })

  test('moves an idea up or down within its own bin and stamps it', async () => {
    let ideas = moveToBin(seed(), 'b', 'done', 400)
    ideas = shiftInBin(ideas, 'c', -1, 500)
    expect(inBin(ideas, 'list').map(i => i.id)).toEqual(['c', 'a'])
    expect(inBin(ideas, 'done').map(i => i.id)).toEqual(['b'])
    expect(ideas.find(i => i.id === 'c')?.updatedAt).toBe(500)
    expect(shiftInBin(ideas, 'c', -1, 600)).toEqual(ideas)
  })

  test('deletes forever, reads a saved jar defensively and formats stamps', async () => {
    expect(deleteForever(seed(), 'b').map(i => i.id)).toEqual(['a', 'c'])
    expect(parseIdeas('[{"id":"x","text":"t","bin":"weird","createdAt":5},{"text":"no id"},3]')).toEqual([
      { id: 'x', text: 't', body: '', bin: 'list', createdAt: 5, updatedAt: 5 },
    ])
    expect(parseIdeas('not json')).toEqual([])
    expect(formatStamp(new Date(2026, 9, 12, 9, 5).getTime())).toBe('12 Oct 2026 09:05')
  })

  test('splits "title | details" input and keeps the queue-vs-done bar proportional', async () => {
    expect(splitIdea('  Dark mode | support system theme | and toggle ')).toEqual({
      title: 'Dark mode',
      body: 'support system theme | and toggle',
    })
    expect(splitIdea('Just a title')).toEqual({ title: 'Just a title', body: '' })
    expect(addIdea([], 'Dark mode', 1, 'x', ' details ')[0]?.body).toBe('details')

    expect(progressBar(3, 1)).toEqual({ done: '█████', queue: '███████████████', empty: '', percentDone: 25 })
    expect(progressBar(0, 0)).toEqual({ done: '', queue: '', empty: '░'.repeat(20), percentDone: 0 })
  })

  test('shows friendly relative times', async () => {
    const now = new Date(2026, 9, 12, 12, 0).getTime()
    expect(relativeTime(now - 10_000, now)).toBe('just now')
    expect(relativeTime(now - 5 * 60_000, now)).toBe('5m ago')
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe('3h ago')
    expect(relativeTime(now - 2 * 86_400_000, now)).toBe('2d ago')
  })

  test('scales the bar to the pane, leaving room for the label', async () => {
    expect(barWidth(80)).toBe(60)
    expect(barWidth(40)).toBe(27)
    expect(barWidth(15)).toBe(8)
    expect(progressBar(1, 1, barWidth(40))).toEqual({ done: '█'.repeat(14), queue: '█'.repeat(13), empty: '', percentDone: 50 })
  })
})
