import { describe, expect, test } from 'claude-code/testing'

import { countsOf, newsOf, parseRunbook, phaseState, reportText, resolvePath, statusOf, vscodeUrl, whenMs } from './runbook'
import { DONE, FAIL, LIVE, WAITING, phaseMark, stepMark } from './draw'
import { RUNBOOK } from './fixture'

describe('parseRunbook', () => {
  const runbook = parseRunbook(RUNBOOK)
  const lineOf = (text: string) => RUNBOOK.split('\n').findIndex(line => line.startsWith(text)) + 1

  test('reads the title, the table and the line above it', () => {
    expect(runbook.title).toBe('rebuild the dev server')
    expect(runbook.summary).toBe('Current step: 2.2 (merge and wait). Progress: 3 of 6 steps done.')
    expect(runbook.steps.map(step => `${step.id} ${step.status}`)).toEqual([
      '0.1 done',
      '0.2 done',
      '2.1 done',
      '2.2 in progress',
      '2.3 in progress',
      '3.1 pending',
    ])
    expect(runbook.steps[1]?.what).toBe('Tools and identity')
    expect(runbook.steps[0]?.when).toBe('2026-11-16 22:10 ACDT')
    expect(runbook.statusLine).toBe(lineOf('## Run status'))
  })

  test('finds each step heading, skipping comments inside code blocks', () => {
    expect(runbook.steps.map(step => step.line)).toEqual([
      lineOf('### 0.1'),
      lineOf('### 0.2'),
      lineOf('### 2.1'),
      lineOf('### 2.2'),
      lineOf('### 2.3'),
      lineOf('### 3.1'),
    ])
  })

  test('groups steps by the phase heading above them, without its parenthesis', () => {
    expect(runbook.phases.map(phase => `${phase.title}: ${phase.steps.join(',')}`)).toEqual([
      'Phase 0: Prepare: 0,1',
      'Phase 2: The golden AMI: 2,3,4',
      'Phase 3: Deploy: 5',
    ])
    expect(runbook.phases[1]?.line).toBe(lineOf('## Phase 2'))
  })

  test('counts the open issues and finds the Issues log', () => {
    expect(runbook.openIssues).toBe(1)
    expect(runbook.issuesLine).toBe(lineOf('### Issues log'))
  })

  test('a runbook with no table has no steps, and steps with no heading go under Other steps', () => {
    expect(parseRunbook('# Plain\n\nNothing here.').steps).toEqual([])
    const bare = parseRunbook('# X\n\n## Run status\n\n| Step | What | Status |\n|---|---|---|\n| 1 | One | done |\n')
    expect(bare.phases).toEqual([{ title: 'Other steps', steps: [0] }])
  })
})

test('statuses are read as /runbook writes them, anything else pending', () => {
  expect(['done', '**Done**', 'in progress', 'in_progress', 'running', 'blocked (waiting on Anne)', 'skipped: n/a', 'failed', '', 'later'].map(statusOf)).toEqual([
    'done',
    'done',
    'in progress',
    'in progress',
    'in progress',
    'blocked',
    'skipped',
    'failed',
    'pending',
    'pending',
  ])
})

test('a phase is done, under way, in trouble or not started by its steps', () => {
  const runbook = parseRunbook(RUNBOOK)
  expect(runbook.phases.map(phase => phaseState(runbook, phase))).toEqual(['done', 'running', 'pending'])
  const blocked = parseRunbook(RUNBOOK.replace('| 3.1 | Deploy | pending |', '| 3.1 | Deploy | failed |'))
  expect(blocked.phases.map(phase => phaseState(blocked, phase))).toEqual(['done', 'running', 'trouble'])
  expect(countsOf(runbook.steps)).toEqual({ done: 3, total: 6, running: 2, trouble: 0 })
})

test('a step going blocked and a run finishing are news', () => {
  const before = parseRunbook(RUNBOOK)
  const blocked = parseRunbook(RUNBOOK.replace('| 2.2 | Merge and wait for the AMI build | in progress |', '| 2.2 | Merge and wait for the AMI build | blocked |'))
  expect(newsOf(before, blocked)).toEqual(['Step 2.2 blocked: Merge and wait for the AMI build'])
  const finished = parseRunbook(RUNBOOK.replace(/\| (in progress|`in-progress`|pending) \|/g, '| done |'))
  expect(newsOf(before, finished)).toEqual(['rebuild the dev server: all 6 steps done'])
  expect(newsOf(before, before)).toEqual([])
})

test('paths resolve against the session folder and home', () => {
  expect(resolvePath('TASKS/a.md', '/repo', '/home/me')).toBe('/repo/TASKS/a.md')
  expect(resolvePath('../x/./b.md', '/repo/sub', '/home/me')).toBe('/repo/x/b.md')
  expect(resolvePath('~/notes/c.md', '/repo', '/home/me')).toBe('/home/me/notes/c.md')
  expect(resolvePath('/abs/d.md', '/repo', '/home/me')).toBe('/abs/d.md')
  expect(vscodeUrl('/repo/My Runbook.md', 42)).toBe('vscode://file/repo/My%20Runbook.md:42')
})

test('a When cell reads as local time, and a report as its figure and note', () => {
  expect(whenMs('2026-11-16 22:10 ACDT')).toBe(new Date(2026, 10, 16, 22, 10).getTime())
  expect(whenMs('')).toBeUndefined()
  expect(reportText({ done: 9, total: 14, note: 'build running', at: 0 })).toBe('9 of 14 · build running')
  expect(reportText({ note: 'waiting on DNS', at: 0 })).toBe('waiting on DNS')
  expect(reportText({ at: 0 })).toBeUndefined()
})

test('a phase is a green, blinking blue, red or empty yellow circle', () => {
  expect((['done', 'running', 'trouble', 'pending'] as const).map(state => phaseMark(state, 0))).toEqual([
    { glyph: '●', color: DONE, isDim: false },
    { glyph: '●', color: LIVE, isDim: false },
    { glyph: '●', color: FAIL, isDim: false },
    { glyph: '○', color: WAITING, isDim: false },
  ])
  expect(phaseMark('running', 1000).isDim).toBe(true)
  expect(stepMark('done', 0).glyph).toBe('✓')
})

test('an umbrella runbook shows each runbook it covers as a phase, read from its own table alone', () => {
  const umbrella = parseRunbook(
    [
      '# Release 2.4 runbook',
      '',
      '## Run status',
      '',
      'Current step: api.1. Progress: 2 of 5 steps done.',
      '',
      '| Step | What | Status | When | Notes |',
      '| --- | --- | --- | --- | --- |',
      '| db.1 | Snapshot the database | done | | |',
      '| db.2 | Run the migration | done | | |',
      '| api.1 | Roll out the API | in progress | | |',
      '| api.2 | Smoke test the API | pending | | |',
      '| web.1 | Deploy the storefront | pending | | |',
      '',
      '## Database migration',
      '',
      'Full steps: [database-runbook.md](runbooks/database-runbook.md)',
      '',
      '### db.1 Snapshot the database',
      '### db.2 Run the migration',
      '',
      '## API rollout',
      '',
      'Full steps: [api-runbook.md](runbooks/api-runbook.md)',
      '',
      '### api.1 Roll out the API',
      '### api.2 Smoke test the API',
      '',
      '## Storefront',
      '',
      'Full steps: [storefront-runbook.md](runbooks/storefront-runbook.md)',
      '',
      '### web.1 Deploy the storefront',
    ].join('\n'),
  )
  expect(umbrella.title).toBe('Release 2.4')
  expect(umbrella.phases.map(phase => `${phase.title}: ${phase.steps.join(',')}`)).toEqual([
    'Database migration: 0,1',
    'API rollout: 2,3',
    'Storefront: 4',
  ])
  expect(umbrella.phases.map(phase => phaseState(umbrella, phase))).toEqual(['done', 'running', 'pending'])
  expect(countsOf(umbrella.steps)).toEqual({ done: 2, total: 5, running: 1, trouble: 0 })
})
