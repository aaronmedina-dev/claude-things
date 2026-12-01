import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const PROGRESS = 'mcp__rizz-progress__progress'

// The engine beneath the plugin, keeping each toast and notification raised.
function engine(on: On) {
  const state = { toasts: [] as string[], notes: [] as string[] }
  on('tool.call', () => ({ result: {} }))
  on('agent.spawn', (_$, e) => ({ model: 'claude-opus-5-5', agentId: e.description }))
  on('turn.complete', () => ({ text: '' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', (_$, e) => {
    state.toasts.push(e.text)
    return { value: undefined } as never
  })
  on('ui.notify', (_$, e) => {
    state.notes.push(e.text)
    return { value: { isSent: true, channel: 'iterm2' } }
  })
  mock.clock(on, { now: Date.parse('2026-11-16T00:00:00Z') })
  return state
}

const todos = (...statuses: string[]) => ({
  tool: 'TodoWrite',
  todos: statuses.map((status, i) => ({ content: `step ${i + 1}`, status, activeForm: '' })),
})

const fail = ($: Engine, agentId: string, reason: string) =>
  ($.turn.complete as (e: unknown) => Promise<unknown>)({ agentId, reason, answer: '', durationMs: 1, isAborted: reason === 'aborted', turnId: 't' })

test('a todo list that finishes is announced once', async ($, on) => {
  const state = engine(on)
  await $.tool.call(todos('completed', 'in_progress') as never)
  expect(state.toasts).toEqual([])
  await $.tool.call(todos('completed', 'completed') as never)
  await $.tool.call(todos('completed', 'completed') as never)
  expect(state.toasts).toHaveLength(1)
  expect(state.toasts[0]).toContain('Done: Todo list · 2 tasks')
  expect(state.notes).toEqual([])
})

test('a list that arrives already done is not news', async ($, on) => {
  const state = engine(on)
  await $.tool.call(todos('completed') as never)
  expect(state.toasts).toEqual([])
})

test('a progress plan marked finished is announced', async ($, on) => {
  const state = engine(on)
  await $.tool.call({ tool: PROGRESS, title: 'Ship it', tasks: ['a', 'b', 'c'] } as never)
  await $.tool.call({ tool: PROGRESS, finished: true } as never)
  expect(state.toasts).toEqual([expect.stringContaining('Done: Ship it · 3 tasks')])
})

test('a failed agent is announced with its reason; a stopped one is not', async ($, on) => {
  const state = engine(on)
  await $.agent.spawn({ prompt: 'p', description: 'Build the docs', subagentType: 'docs-generator-agent' } as never)
  await $.agent.spawn({ prompt: 'p', description: 'Scan', subagentType: 'Explore' } as never)
  await fail($, 'Build the docs', 'error')
  await fail($, 'Scan', 'aborted')
  expect(state.toasts).toEqual(['Agent failed: Build the docs (error)'])
})

test('notify also raises a native notification', { options: { alerts: 'notify' } }, async ($, on) => {
  const state = engine(on)
  await $.agent.spawn({ prompt: 'p', description: 'Build the docs', subagentType: 'docs-generator-agent' } as never)
  await fail($, 'Build the docs', 'refusal')
  expect(state.toasts).toEqual(['Agent failed: Build the docs (refused)'])
  expect(state.notes).toEqual(['Agent failed: Build the docs (refused)'])
})

test('off keeps quiet', { options: { alerts: 'off' } }, async ($, on) => {
  const state = engine(on)
  await $.tool.call(todos('in_progress') as never)
  await $.tool.call(todos('completed') as never)
  await $.agent.spawn({ prompt: 'p', description: 'x', subagentType: 'Explore' } as never)
  await fail($, 'x', 'error')
  expect(state.toasts).toEqual([])
  expect(state.notes).toEqual([])
})
