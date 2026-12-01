import { describe, expect, test } from 'claude-code/testing'

import type { AgentRun, Plan } from '../types'
import { DONE, LIVE, WAITING, itemMark } from './draw'
import {
  activePlan,
  agentTotals,
  applyProgress,
  applyTaskCreate,
  applyTaskUpdate,
  costOf,
  costumeOf,
  etaOf,
  fmtClock,
  fmtEta,
  fmtPlanEta,
  isLive,
  isWatched,
  listedStatusOf,
  MAX_ITEMS,
  modelName,
  modeOf,
  moneyText,
  planFromTodos,
  planFromWorkflow,
  planState,
  progressOf,
  runStatusOf,
  SETTLE_MS,
  startWorkflow,
  taskNumberOf,
  terminalBarWidth,
  textBar,
  treeOrder,
  withRequest,
  WORKFLOW_QUIET_MS,
  workflowMeta,
} from './lib'

const T0 = Date.parse('2026-11-16T00:00:00Z')
const MIN = 60_000

const run = (over: Partial<AgentRun> = {}): AgentRun => ({
  id: 'a1',
  type: 'general-purpose',
  description: 'Do it',
  model: 'claude-opus-5-5',
  costume: 'hardhat',
  isBackground: false,
  toolUseId: 't1',
  status: 'running',
  startedAt: T0,
  contextTokens: 0,
  contextMax: 1_000_000,
  tokens: 0,
  requests: 0,
  ...over,
})

describe('todos', () => {
  const todos = (...statuses: string[]) => statuses.map((status, i) => ({ content: `Step ${i + 1}`, status, activeForm: '' }))

  test('a todo keeps when it started and finished while its text stays', () => {
    const first = planFromTodos(todos('in_progress', 'pending'), undefined, T0)
    const second = planFromTodos(todos('completed', 'in_progress'), first, T0 + 3 * MIN)
    expect(second?.items[0]).toMatchObject({ status: 'completed', startedAt: T0, completedAt: T0 + 3 * MIN })
    expect(second?.items[1]).toMatchObject({ status: 'in_progress', startedAt: T0 + 3 * MIN })
    expect(second?.startedAt).toBe(T0)
  })

  test('an all-done list is finished, and the next list starts a new plan', () => {
    const done = planFromTodos(todos('completed', 'completed'), undefined, T0)
    expect(done?.isFinished).toBe(true)
    const next = planFromTodos(todos('pending'), done, T0 + MIN)
    expect(next).toMatchObject({ isFinished: false, startedAt: T0 + MIN })
  })

  test('an empty or malformed list leaves no plan', () => {
    expect(planFromTodos([], undefined, T0)).toBeUndefined()
    expect(planFromTodos([{ status: 'pending' }, { content: '  ' }], undefined, T0)).toBeUndefined()
    expect(planFromTodos('nope', undefined, T0)).toBeUndefined()
  })

  test('the list is capped and an unknown status reads as pending', () => {
    const many = Array.from({ length: MAX_ITEMS + 50 }, (_, i) => ({ content: `T${i}`, status: '__proto__' }))
    const p = planFromTodos(many, undefined, T0)
    expect(p?.items).toHaveLength(MAX_ITEMS)
    expect(p?.items[0]?.status).toBe('pending')
  })
})

describe('tasks', () => {
  test('created tasks are counted, updated, and a deleted one leaves', () => {
    let p: Plan | undefined = applyTaskCreate(undefined, '1', 'Parse', T0)
    p = applyTaskCreate(p, '2', 'Wire', T0)
    p = applyTaskUpdate(p, { taskId: '1', status: 'completed' }, T0 + MIN)
    expect(progressOf(p as Plan)).toMatchObject({ done: 1, total: 2 })
    p = applyTaskUpdate(p, { taskId: '2', status: 'deleted' }, T0 + MIN)
    expect(p).toMatchObject({ isFinished: true })
    expect(p?.items.map(item => item.id)).toEqual(['1'])
  })

  test('an update for a task it never saw changes nothing', () => {
    const p = applyTaskCreate(undefined, '1', 'Parse', T0)
    expect(applyTaskUpdate(p, { taskId: '9', status: 'completed' }, T0)).toBe(p)
  })
})

describe('progress tool', () => {
  test('plans, then moves by task number', () => {
    let p = applyProgress(undefined, { title: 'Ship it', tasks: ['Parse', 'Wire', 'Test'] }, T0)
    p = applyProgress(p, { done: [1], current: [2] }, T0 + MIN)
    expect(p?.items.map(item => item.status)).toEqual(['completed', 'in_progress', 'pending'])
    expect(p?.title).toBe('Ship it')
  })

  test('a new title starts over; finished completes every task', () => {
    const p = applyProgress(undefined, { title: 'A', tasks: ['x', 'y'], done: [1] }, T0)
    expect(progressOf(applyProgress(p, { title: 'B', tasks: ['z'] }, T0) as Plan)).toMatchObject({ done: 0, total: 1 })
    expect(applyProgress(p, { finished: true }, T0)).toMatchObject({ isFinished: true })
  })

  test('input outside the schema is bounded', () => {
    const p = applyProgress(undefined, { title: 'X'.repeat(500), tasks: [{ title: 'ok' }, 7, null, ''], done: [0, -1, 1.5, 999] }, T0)
    expect(p?.title.length).toBeLessThanOrEqual(120)
    expect(p?.items.map(item => item.title)).toEqual(['ok'])
    expect(progressOf(p as Plan).done).toBe(0)
  })
})

describe('workflow', () => {
  const script = `export const meta = {
  name: 'review-changes',
  description: 'Review',
  phases: [{ title: 'Review' }, { title: 'Verify', detail: 'x' }],
}
await agent('x')`

  test('the name and phases come from the script meta', () => {
    expect(workflowMeta(script)).toEqual({ name: 'review-changes', phases: ['Review', 'Verify'] })
    expect(workflowMeta(undefined)).toEqual({ phases: [] })
  })

  test('its agents are its items, and it finishes once all are settled and quiet', () => {
    const w = { ...startWorkflow('t1', script, undefined, T0), runId: 'wf_1' }
    const agents = [run({ id: 'a', status: 'done', endedAt: T0 + MIN }), run({ id: 'b' })]
    const busy = planFromWorkflow(w, agents, T0 + MIN)
    expect(progressOf(busy)).toMatchObject({ done: 1, running: 1, total: 2 })
    expect(etaOf(busy, T0 + MIN)).toBeUndefined()

    const settled = [agents[0] as AgentRun, run({ id: 'b', status: 'done', endedAt: T0 + 2 * MIN })]
    expect(planFromWorkflow(busy, settled, T0 + 2 * MIN).isFinished).toBe(false)
    expect(planFromWorkflow(busy, settled, T0 + 2 * MIN + WORKFLOW_QUIET_MS).isFinished).toBe(true)
  })
})

describe('which plan and which mode', () => {
  test('the unfinished plan updated last wins over a finished one', () => {
    const todos = planFromTodos([{ content: 'a', status: 'pending' }], undefined, T0)
    const done = applyProgress(undefined, { title: 'Old', tasks: ['x'], finished: true }, T0 + MIN)
    expect(activePlan({ todos, progress: done })?.source).toBe('todos')
    expect(activePlan({ progress: done })?.source).toBe('progress')
    expect(activePlan({})).toBeUndefined()
  })

  test('no plan with agents at work is activity, never a percentage', () => {
    expect(modeOf(undefined, [run()])).toBe('activity')
    expect(modeOf(undefined, [run({ status: 'done' })])).toBe('idle')
    expect(modeOf(applyProgress(undefined, { title: 'A', tasks: ['x'] }, T0), [])).toBe('progress')
  })
})

describe('eta', () => {
  test('time per finished item since the start, times what is left, less time since the last one', () => {
    let p = applyProgress(undefined, { title: 'A', tasks: ['1', '2', '3', '4'] }, T0)
    expect(etaOf(p as Plan, T0)).toBeUndefined()
    p = applyProgress(p, { done: [1, 2] }, T0 + 10 * MIN)
    expect(etaOf(p as Plan, T0 + 10 * MIN)).toBe(10 * MIN)
    expect(etaOf(p as Plan, T0 + 14 * MIN)).toBe(6 * MIN)
    expect(etaOf(applyProgress(p, { finished: true }, T0) as Plan, T0)).toBeUndefined()
  })

  test('a workflow: the running agents against how long the finished ones took, marked + for those to come', () => {
    const w = { ...startWorkflow('t1', undefined, undefined, T0), runId: 'wf_1' }
    // Two finished in 4 and 6 minutes (5 on average); one started 2 minutes ago, one 1 minute ago.
    const agents = [
      run({ id: 'a', status: 'done', startedAt: T0, endedAt: T0 + 4 * MIN }),
      run({ id: 'b', status: 'done', startedAt: T0, endedAt: T0 + 6 * MIN }),
      run({ id: 'c', startedAt: T0 + 6 * MIN }),
      run({ id: 'd', startedAt: T0 + 7 * MIN }),
    ]
    const p = planFromWorkflow(w, agents, T0 + 8 * MIN)
    expect(etaOf(p, T0 + 8 * MIN)).toBe(4 * MIN)
    expect(fmtPlanEta(p, 4 * MIN)).toBe('~4m+')
    // Every running one past the average: no estimate rather than a wrong one.
    expect(etaOf(p, T0 + 13 * MIN)).toBeUndefined()
    // None finished yet: nothing to go by.
    expect(etaOf(planFromWorkflow(w, [run({ id: 'c' })], T0 + MIN), T0 + MIN)).toBeUndefined()
  })

  test('formats', () => {
    expect(fmtEta(12_000)).toBe('~10s')
    expect(fmtEta(6 * MIN)).toBe('~6m')
    expect(fmtEta(80 * MIN)).toBe('~1h20m')
    expect(fmtClock(245_000)).toBe('4:05')
    expect(fmtClock(3_729_000)).toBe('1:02:09')
  })
})

describe('agents', () => {
  test('costumes by agent type, first match wins', () => {
    expect(costumeOf('Explore')).toBe('detective')
    expect(costumeOf('project-analyzer-agent')).toBe('detective')
    expect(costumeOf('grounding-verifier-agent')).toBe('police')
    expect(costumeOf('code-review:security-reviewer')).toBe('police')
    expect(costumeOf('Plan')).toBe('architect')
    expect(costumeOf('docs-generator-agent')).toBe('hammer')
    expect(costumeOf('general-purpose')).toBe('hardhat')
    expect(costumeOf('Explore', { isFork: true })).toBe('hardhat')
    expect(costumeOf('Explore', { isWorkflow: true })).toBe('racer')
    // A workflow's agents share a type: the label picks the costume, and a racer is the one no verb matched.
    expect(costumeOf('general-purpose', { isWorkflow: true, label: 'survey:history' })).toBe('detective')
    expect(costumeOf('general-purpose', { isWorkflow: true, label: 'check:readme' })).toBe('police')
    expect(costumeOf('general-purpose', { isWorkflow: true, label: 'design:api' })).toBe('architect')
    expect(costumeOf('general-purpose', { isWorkflow: true, label: 'report' })).toBe('hammer')
    expect(costumeOf('general-purpose', { isWorkflow: true, label: 'shard-3' })).toBe('racer')
    expect(costumeOf('meta-improver-agent')).toBe('plain')
  })

  test('the task number an Agent description starts with', () => {
    expect(taskNumberOf('3: Wire the CLI')).toBe(3)
    expect(taskNumberOf('#12. Docs')).toBe(12)
    expect(taskNumberOf('Fix 3 bugs')).toBeUndefined()
    expect(taskNumberOf('2026: plan')).toBeUndefined()
  })

  test('the tree: children under their parent, an orphan at the top, a loop drawn once each', () => {
    const rows = treeOrder([run({ id: 'p' }), run({ id: 'c', parentId: 'p' }), run({ id: 'o', parentId: 'gone' })])
    expect(rows.map(r => `${r.run.id}:${r.depth}`)).toEqual(['p:0', 'c:1', 'o:0'])
    const loop = treeOrder([run({ id: 'x', parentId: 'y' }), run({ id: 'y', parentId: 'x' })])
    expect(loop.map(r => `${r.run.id}:${r.depth}`)).toEqual(['x:0', 'y:1'])
  })

  test('model names', () => {
    expect(modelName('claude-opus-5-5')).toBe('Opus 5.5')
    expect(modelName('claude-haiku-4-5-20251001')).toBe('Haiku 4.5')
    expect(modelName('claude-fable-5-1[1m]')).toBe('Fable 5.1')
    expect(modelName('mystery-1')).toBe('mystery-1')
  })

  test('engine statuses as the panel groups them', () => {
    expect(['pending', 'running', 'waiting', 'idle', 'completed', 'failed', 'killed'].map(runStatusOf)).toEqual([
      'running',
      'running',
      'waiting',
      'waiting',
      'done',
      'failed',
      'stopped',
    ])
  })

  // The engine's `waiting` means two things, told apart by whether the run's turn has ended.
  test('a run whose turn ended is parked by the engine\'s waiting; one still at work is held', () => {
    expect(listedStatusOf(run({ status: 'running' }), 'waiting')).toBe('waiting')
    expect(listedStatusOf(run({ status: 'done', endedAt: T0 }), 'waiting')).toBe('parked')
    expect(listedStatusOf(run({ status: 'parked', endedAt: T0 }), 'waiting')).toBe('parked')
    // Resumed, stopped or finished, it takes the engine's word as any run does.
    expect(['running', 'killed', 'completed'].map(status => listedStatusOf(run({ status: 'parked', endedAt: T0 }), status))).toEqual(['running', 'stopped', 'done'])

    const parked = run({ status: 'parked', endedAt: T0 })
    expect(isLive(parked)).toBe(false)
    // Its agent is not held on the person, and a workflow does not wait for the shell it left.
    expect(planState({ source: 'progress', title: 'P', items: [], startedAt: T0 - MIN, updatedAt: T0, isFinished: false }, [parked]).word).toBe('in progress')
    expect(planFromWorkflow(startWorkflow('k', undefined, undefined, T0 - MIN), [parked], T0).items[0]?.status).toBe('completed')
    // The engine's list is read for a parked run however long it waits; for an ended one, only just after.
    expect(isWatched(parked, T0 + 60 * MIN)).toBe(true)
    expect(isWatched(run({ status: 'done', endedAt: T0 }), T0 + SETTLE_MS - 1)).toBe(true)
    expect(isWatched(run({ status: 'done', endedAt: T0 }), T0 + SETTLE_MS)).toBe(false)
  })
})

describe('cost', () => {
  // Dollars as whole units of 1/scale, so float sums compare exactly.
  const cents = (usd: number | undefined, scale = 100) => (usd === undefined ? undefined : Math.round(usd * scale))
  const M ={ input_tokens: 1e6, output_tokens: 1e6, cache_read_input_tokens: 2e6, cache_creation_input_tokens: 1e6 }

  test('known models are priced; an unknown one is unknown, not guessed', () => {
    expect(cents(costOf('claude-opus-5-5', M, false))).toBe(3240)
    expect(cents(costOf('claude-sonnet-5-5', M, false))).toBe(1620)
    expect(costOf('some-other-model', M, false)).toBeUndefined()
  })

  test('a Haiku 5.5 request over 100K prompt tokens pays the long-prompt prices', () => {
    const long = { input_tokens: 20_000, output_tokens: 10_000, cache_read_input_tokens: 50_000, cache_creation_input_tokens: 50_000 }
    // (20K × 0.50 + 10K × 2.50 + 50K × 0.05 + 50K × 1.00) / 1M = 0.0875; at the short-prompt prices 0.0175.
    expect(cents(costOf('claude-haiku-5-5', long, true), 10_000)).toBe(875)
    expect(cents(costOf('claude-haiku-5-5', long, false), 10_000)).toBe(175)
  })

  test('the money figure: ledger first, then the agents estimate, rate limits only when there are some', () => {
    const usage = { rateLimits: [], measuredAt: 0 }
    const priced = withRequest(run(), 'claude-opus-5-5', { input_tokens: 100_000, output_tokens: 10_000 })
    const unpriced = withRequest(run({ id: 'b' }), 'mystery-1', { input_tokens: 1000 })
    expect(moneyText('dollars', { ...usage, costUsd: 1.234 }, [priced])).toBe('$1.23')
    expect(moneyText('dollars', usage, [priced])).toBe('≈$0.60')
    expect(moneyText('dollars', usage, [priced, unpriced])).toBe('≈$0.60+')
    expect(moneyText('dollars', usage, [])).toBe('')
    expect(moneyText('rateLimit', { ...usage, costUsd: 2 }, [])).toBe('$2.00')
    expect(moneyText('rateLimit', { ...usage, rateLimits: [{ kind: 'five_hour', percentUsed: 41.6 }] }, [])).toBe('5h 42%')
  })

  test('the terminal bar: done, started, the rest', () => {
    expect(textBar(0.25, 0.5, 8)).toBe('██▒▒░░░░')
    expect(textBar(1, 1, 4)).toBe('████')
    expect(textBar(0, 0, 3)).toBe('░░░')
  })

  test('one unpriced request leaves the agent and the sum unknown or partial', () => {
    const u = { input_tokens: 1000, output_tokens: 1000 }
    const priced = withRequest(run(), 'claude-opus-5-5', u)
    expect(priced.costUsd).toBeGreaterThan(0)
    const mixed = withRequest(priced, 'mystery-1', u)
    expect(mixed.costUsd).toBeUndefined()
    expect(withRequest(mixed, 'claude-opus-5-5', u).costUsd).toBeUndefined()
    expect(agentTotals([priced, mixed])).toMatchObject({ tokens: 6000, isCostPartial: true })
  })
})

describe('plan state', () => {
  const p = applyProgress(undefined, { title: 'A', tasks: ['x', 'y'] }, T0) as Plan
  test('in progress, waiting on the person, done; failures counted among its own agents only', () => {
    expect(planState(p, [run()])).toEqual({ word: 'in progress', tone: 'active', failed: 0 })
    expect(planState(p, [run({ status: 'waiting' })])).toMatchObject({ word: 'waiting on you', tone: 'warning' })
    const done = applyProgress(p, { finished: true }, T0 + MIN) as Plan
    expect(planState(done, [run({ status: 'failed' }), run({ id: 'old', status: 'failed', startedAt: T0 - MIN })])).toEqual({ word: 'done', tone: 'success', failed: 1 })
  })
})

test('a plan item is marked with a green tick, a blinking blue dot or a yellow ring', () => {
  expect(itemMark('completed', 0)).toEqual({ glyph: '✓', color: DONE, isDim: false })
  expect(itemMark('pending', 0)).toEqual({ glyph: '○', color: WAITING, isDim: false })
  expect(itemMark('in_progress', 4000)).toEqual({ glyph: '●', color: LIVE, isDim: false })
  expect(itemMark('in_progress', 5000).isDim).toBe(true)
})

test('the terminal bar leaves room for the label, the tail, both buttons and the [-] control', () => {
  const parts = { label: '1/4', tail: '25% · ≈$0.01', buttons: ['2 agents ›', '✕ Hide'] }
  const tailW = [...parts.tail].length
  // Everything but the bar: title, label, tail, the buttons as `[ label ]`, five gaps and the [-] control.
  const rest = 20 + 3 + tailW + (10 + 4) + (6 + 4) + 5 + 4
  // With room to spare, the whole row fits on one line.
  expect(rest + terminalBarWidth(90, 20, parts)).toBeLessThanOrEqual(90)
  // A pane open beside the band leaves about 70: the bar keeps its minimum and the tail, which
  // truncates, gives way, so nothing wraps.
  expect(terminalBarWidth(70, 20, parts)).toBe(6)
  expect(rest - tailW + 6).toBeLessThanOrEqual(70)
  expect(terminalBarWidth(155, 32, parts)).toBe(40)
  expect(terminalBarWidth(40, 20, parts)).toBe(6)
})
