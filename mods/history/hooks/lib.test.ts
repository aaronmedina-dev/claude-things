import { describe, expect, test } from 'claude-code/testing'

import type { HistoryEntry } from '../types'
import {
  dayLabel,
  groupByDay,
  isSessionTranscript,
  matchOffset,
  matchesQuery,
  openFolderArgv,
  promptText,
  queryWords,
  registryEntry,
  resumeCommand,
  sessionMonitorOpenWith,
  sessionOfPath,
  sessionsHoldingAll,
  shellQuote,
  shortPath,
  snippetAround,
  summarizeTranscript,
  titleOf,
} from './lib'

const ID = '0e751dd1-803e-496d-a66f-ec0daa3ce765'
const lines = (...entries: unknown[]) => entries.map(e => JSON.stringify(e)).join('\n') + '\n'

function entry(overrides: Partial<HistoryEntry>): HistoryEntry {
  return {
    sessionId: ID,
    cwd: '/work/app',
    shortCwd: '/work/app',
    title: 'fix the build',
    lastPrompt: '',
    startedAt: 0,
    lastActiveAt: 0,
    isRunning: false,
    isSelf: false,
    resumeCommand: '',
    ...overrides,
  }
}

describe('isSessionTranscript', () => {
  test('only <dir>/<uuid>.jsonl counts, not subagent or workflow transcripts', () => {
    expect(isSessionTranscript(`-Users-me-app/${ID}.jsonl`)).toBe(true)
    expect(isSessionTranscript(`-Users-me-app/${ID}/subagents/agent-a1.jsonl`)).toBe(false)
    expect(isSessionTranscript('-Users-me-app/notes.jsonl')).toBe(false)
    expect(isSessionTranscript(`${ID}.jsonl`)).toBe(false)
  })
})

describe('promptText', () => {
  test('takes typed text and slash commands, skips tool results, meta and notifications', () => {
    expect(promptText({ type: 'user', message: { content: '  fix the build ' } })).toBe('fix the build')
    expect(
      promptText({ type: 'user', message: { content: '<command-name>/review</command-name><command-args>42</command-args>' } }),
    ).toBe('/review 42')
    expect(promptText({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } })).toBe(undefined)
    expect(promptText({ type: 'user', isMeta: true, message: { content: 'hidden' } })).toBe(undefined)
    expect(promptText({ type: 'user', origin: { kind: 'task-notification' }, message: { content: 'done' } })).toBe(undefined)
  })
})

describe('summarizeTranscript', () => {
  test('reads the folder, times and first prompt from the head and titles from the tail', () => {
    const head = lines(
      { type: 'user', sessionId: ID, cwd: '/work/app', timestamp: '2026-10-13T01:00:00Z', message: { content: 'fix the build' } },
      { type: 'assistant', cwd: '/work/other', timestamp: '2026-10-13T01:01:00Z' },
    )
    const tail = lines(
      { type: 'custom-title', customTitle: 'Build fix' },
      { type: 'last-prompt', lastPrompt: 'ship it' },
      { type: 'assistant', timestamp: '2026-10-13T02:00:00Z' },
    )
    const summary = summarizeTranscript(head, tail)
    expect(summary.cwd).toBe('/work/app')
    expect(summary.firstPrompt).toBe('fix the build')
    expect(summary.lastPrompt).toBe('ship it')
    expect(summary.startedAt).toBe(Date.parse('2026-10-13T01:00:00Z'))
    expect(summary.lastActiveAt).toBe(Date.parse('2026-10-13T02:00:00Z'))
    expect(titleOf(summary)).toBe('Build fix')
  })

  test('a user line cut off mid-image still gives its typed text', () => {
    const cut = `{"type":"user","cwd":"/w","message":{"content":[{"type":"text","text":"look at this"},{"type":"image","source":{"data":"iVBOR`
    expect(summarizeTranscript(cut, cut).firstPrompt).toBe('look at this')
  })

  test('the title falls back to the AI title, then the first prompt', () => {
    expect(titleOf({ aiTitle: 'Mods panel colour', firstPrompt: 'make it grey' })).toBe('Mods panel colour')
    expect(titleOf({ firstPrompt: 'make it grey' })).toBe('make it grey')
  })
})

describe('search and resume', () => {
  test('every word must appear in the title, last prompt or folder', () => {
    const one = entry({ title: 'ACME-5367 redirect maps', cwd: '/work/SHOP-HELPER-REPO' })
    expect(matchesQuery(one, 'redirect shop')).toBe(true)
    expect(matchesQuery(one, 'redirect cart')).toBe(false)
    expect(matchesQuery(one, '  ')).toBe(true)
  })

  test('the resume command quotes the folder so nothing in it expands', () => {
    expect(shellQuote("it's $HOME")).toBe(`'it'\\''s $HOME'`)
    expect(resumeCommand('/work/my app', ID)).toBe(`cd '/work/my app' && claude --resume ${ID}`)
  })
})

describe('searching inside transcripts', () => {
  const OTHER = '97fb62d4-f959-4d34-b1e2-ce8947fb1c4e'

  test('subagent, workflow and tool-result files belong to the session folder they sit in', () => {
    expect(sessionOfPath(`-Users-me-app/${ID}.jsonl`)).toEqual({ sessionId: ID, isMain: true })
    expect(sessionOfPath(`-Users-me-app/${ID}/subagents/workflows/wf_1/agent-a1.jsonl`)).toEqual({ sessionId: ID, isMain: false })
    expect(sessionOfPath('-Users-me-app/memory/notes.jsonl')).toBe(undefined)
    expect(sessionOfPath(`${ID}.jsonl`)).toBe(undefined)
  })

  test('a session matches when its files hold every word between them, quoting its own transcript first', () => {
    const hits = sessionsHoldingAll([
      [`d/${ID}/subagents/agent-a1.jsonl`, `d/${ID}.jsonl`, `d/${OTHER}/subagents/agent-b.jsonl`],
      [`d/${ID}/subagents/agent-a2.jsonl`],
    ])
    expect([...hits.keys()]).toEqual([ID])
    expect(hits.get(ID)).toEqual({ file: `d/${ID}.jsonl`, isMain: true })
    expect(sessionsHoldingAll([]).size).toBe(0)
  })

  test('words are lower-cased once each', () => {
    expect(queryWords('  PHP2Shell runbook php2shell ')).toEqual(['php2shell', 'runbook'])
  })

  test("the first hit's byte offset is read from grep -ob output", () => {
    expect(matchOffset('13827501:Postage\n13827519:postage\n')).toBe(13827501)
    expect(matchOffset('0:postage\n')).toBe(0)
    expect(matchOffset('')).toBe(undefined)
    expect(matchOffset('grep: no such file\n')).toBe(undefined)
  })
})

describe('quoting a hit', () => {
  // A stretch as it is cut from a transcript: it starts and ends partway through a line.
  const PROMPT =
    'sage":{"role":"user","content":"Sort the parcel list by weight, postage and delivery day"},"uuid":"5b1e0c9a-0000-4000-8000-00000000","ti'

  test('a hit in a prompt quotes the prompt, not the JSON around it, with the word near the start', () => {
    const snippet = snippetAround(PROMPT, 'postage')
    expect(snippet).toBe('…parcel list by weight, postage and delivery day')
    expect(snippet.indexOf('postage') <= 25).toBe(true)
  })

  test('a short string is quoted whole, and the case of the transcript is kept', () => {
    expect(snippetAround('{"type":"last-prompt","lastPrompt":"Check Postage rates"}', 'postage')).toBe('Check Postage rates')
  })

  test('JSON escapes are undone, and an escape the cut went through is left off', () => {
    expect(snippetAround('"text":"run \\"lint\\"\\nthen postage at the caf\\u00e9"}', 'postage')).toBe('run "lint" then postage at the café')
    expect(snippetAround('"text":"postage for caf\\u00', 'postage')).toBe('postage for caf…')
  })

  test('a hit deep in a long string shows both ends going on', () => {
    expect(snippetAround('eigh each parcel, then add postage for every zone it cro', 'postage')).toBe(
      '…each parcel, then add postage for every zone it cro…',
    )
  })

  test('a character the cut went through is dropped', () => {
    expect(snippetAround('\uFFFD\uFFFD at the kiosk, postage paid\uFFFD', 'postage')).toBe('…at the kiosk, postage paid…')
  })

  test("only the hit's own line is quoted when the stretch runs over others", () => {
    const stretch = 'at":"done"}\n{"type":"last-prompt","lastPrompt":"postage table"}\n{"type":"ai-title","aiTitle":"Postage"}'
    expect(snippetAround(stretch, 'postage')).toBe('postage table')
  })

  test('a hit in a key or between strings is quoted raw, never as if it were text', () => {
    expect(snippetAround('"uuid":"5b1e","postageCost":12,"note":"none"},"x', 'postage')).toBe('…"uuid":"5b1e","postageCost":12,"note":"none"},"x…')
    expect(snippetAround('d":"5b1e","isMeta":true,"note":"none"}\n', 'true')).toBe('…d":"5b1e","isMeta":true,"note":"none"}')
  })

  test('a stretch without the word quotes nothing', () => {
    expect(snippetAround('{"type":"user"}', 'postage')).toBe('')
    expect(snippetAround('', 'postage')).toBe('')
  })
})

describe('folders', () => {
  test('paths under home are shortened and the open command takes the folder last', () => {
    expect(shortPath('/Users/me/.claude', '/Users/me')).toBe('~/.claude')
    expect(shortPath('/work/app', '/Users/me')).toBe('/work/app')
    expect(openFolderArgv('', '/work/app')).toEqual(['open', '/work/app'])
    expect(openFolderArgv('code --reuse-window', '/work/app')).toEqual(['code', '--reuse-window', '/work/app'])
  })

  test("falls back to the session-monitor mod's Open folders with, its @inline entry first", () => {
    const settings = {
      pluginConfigs: {
        'session-monitor': { options: { openFolderWith: 'cursor' } },
        'session-monitor@inline': { options: { openFolderWith: 'code' } },
      },
    }
    expect(sessionMonitorOpenWith(settings)).toBe('code')
    expect(sessionMonitorOpenWith({ pluginConfigs: { 'session-monitor': { options: { openFolderWith: 'cursor' } } } })).toBe('cursor')
    expect(sessionMonitorOpenWith(undefined)).toBe('')
    expect(sessionMonitorOpenWith({})).toBe('')
  })

  test('a registry file needs both a pid and a session id', () => {
    expect(registryEntry(JSON.stringify({ pid: 5, sessionId: ID }))).toEqual({ pid: 5, sessionId: ID })
    expect(registryEntry(JSON.stringify({ pid: 5 }))).toBe(undefined)
    expect(registryEntry('not json')).toBe(undefined)
  })
})

describe('days', () => {
  test('labels today and yesterday by name and older days by date', () => {
    const now = new Date(2026, 9, 13, 15, 0).getTime()
    expect(dayLabel(new Date(2026, 9, 13, 0, 5).getTime(), now)).toBe('Today')
    expect(dayLabel(new Date(2026, 9, 12, 23, 59).getTime(), now)).toBe('Yesterday')
    expect(dayLabel(new Date(2026, 9, 9, 12, 0).getTime(), now)).toBe('Fri 9 Oct')
    expect(dayLabel(new Date(2025, 11, 31, 12, 0).getTime(), now)).toBe('Wed 31 Dec 2025')
  })

  test('groups newest-first entries by day, keeping their order', () => {
    const now = new Date(2026, 9, 13, 15, 0).getTime()
    const groups = groupByDay(
      [
        entry({ sessionId: 'a', lastActiveAt: new Date(2026, 9, 13, 14, 0).getTime() }),
        entry({ sessionId: 'b', lastActiveAt: new Date(2026, 9, 13, 9, 0).getTime() }),
        entry({ sessionId: 'c', lastActiveAt: new Date(2026, 9, 12, 9, 0).getTime() }),
      ],
      now,
    )
    expect(groups.map(g => g.label)).toEqual(['Today', 'Yesterday'])
    expect(groups[0]?.entries.map(e => e.sessionId)).toEqual(['a', 'b'])
  })
})
