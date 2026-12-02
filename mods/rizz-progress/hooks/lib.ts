// Parts of the pricing table, the context-window rule and the text fitting are adapted from
// savvy-progress (https://github.com/JohnnyVizz/claude-kit, plugins/savvy-progress), MIT licensed,
// Copyright (c) johnnyvizz.

import type { AgentRun, Costume, ItemStatus, Panel, Plan, PlanItem, PlanSource, Plans, RunStatus, Usage } from '../types'

// A tool's schema is advice to the model, not a check: what a call may ask the bar and panel to draw is
// bounded here.
export const MAX_ITEMS = 200
export const MAX_TITLE = 120
export const MAX_AGENTS = 200

export function clip(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, Math.max(1, max - 1))}…` : line
}

const STATUSES: readonly ItemStatus[] = ['pending', 'in_progress', 'completed']
const statusOf = (value: unknown): ItemStatus => (STATUSES.includes(value as ItemStatus) ? (value as ItemStatus) : 'pending')

// The item as it now stands, keeping when it started and finished across updates that leave its status.
function stamp(prev: PlanItem | undefined, next: PlanItem, now: number): PlanItem {
  const startedAt = next.status === 'pending' ? undefined : prev?.status === 'pending' || !prev ? now : (prev.startedAt ?? now)
  const completedAt = next.status === 'completed' ? (prev?.status === 'completed' ? (prev.completedAt ?? now) : now) : undefined
  return {
    ...next,
    ...(startedAt !== undefined ? { startedAt } : {}),
    ...(completedAt !== undefined ? { completedAt } : {}),
  }
}

const isAllDone = (items: readonly PlanItem[]): boolean => items.length > 0 && items.every(item => item.status === 'completed')

function plan(source: PlanSource, title: string, items: PlanItem[], prev: Plan | undefined, now: number): Plan {
  const isRestart = !prev || prev.isFinished
  return {
    source,
    title,
    items,
    startedAt: isRestart ? now : prev.startedAt,
    updatedAt: now,
    isFinished: isAllDone(items),
  }
}

// TodoWrite sends the whole list each time. Todos have no ids, so an item is the same one while its text is.
export function planFromTodos(todos: unknown, prev: Plan | undefined, now: number): Plan | undefined {
  if (!Array.isArray(todos)) return prev
  const before = new Map((prev?.isFinished ? [] : (prev?.items ?? [])).map(item => [item.title, item]))
  const items = todos
    .filter((todo): todo is { content: string; status?: unknown } => typeof todo?.content === 'string' && todo.content.trim() !== '')
    .slice(0, MAX_ITEMS)
    .map((todo, i) => {
      const title = clip(todo.content, MAX_TITLE)
      return stamp(before.get(title), { id: `todo-${i + 1}`, title, status: statusOf(todo.status) }, now)
    })
  if (items.length === 0) return undefined
  return plan('todos', 'Todo list', items, prev, now)
}

export function applyTaskCreate(prev: Plan | undefined, id: string, subject: string, now: number): Plan {
  const items = prev && !prev.isFinished ? prev.items : []
  if (items.length >= MAX_ITEMS || items.some(item => item.id === id)) return prev ?? plan('tasks', 'Tasks', items, prev, now)
  const item = stamp(undefined, { id, title: clip(subject, MAX_TITLE) || `Task ${id}`, status: 'pending' }, now)
  return { ...plan('tasks', 'Tasks', [...items, item], prev, now), isFinished: false }
}

export function applyTaskUpdate(prev: Plan | undefined, input: { taskId?: unknown; status?: unknown; subject?: unknown }, now: number): Plan | undefined {
  if (!prev || typeof input.taskId !== 'string') return prev
  const id = input.taskId
  if (!prev.items.some(item => item.id === id)) return prev
  const items =
    input.status === 'deleted'
      ? prev.items.filter(item => item.id !== id)
      : prev.items.map(item => {
          if (item.id !== id) return item
          const title = typeof input.subject === 'string' && input.subject.trim() ? clip(input.subject, MAX_TITLE) : item.title
          return stamp(item, { ...item, title, status: input.status === undefined ? item.status : statusOf(input.status) }, now)
        })
  return { ...prev, items, updatedAt: now, isFinished: isAllDone(items) }
}

export type ProgressInput = {
  title?: unknown
  tasks?: unknown
  done?: unknown
  current?: unknown
  finished?: unknown
}

const taskNumbers = (value: unknown): Set<number> =>
  new Set(Array.isArray(value) ? value.filter((n): n is number => Number.isInteger(n) && n > 0 && n <= MAX_ITEMS) : [])

// The `progress` tool: `tasks` (re)plans, `done` lists the finished task numbers, `current` the ones under
// way. A new title starts a new plan; fields left out keep what they were.
export function applyProgress(prev: Plan | undefined, input: ProgressInput, now: number): Plan | undefined {
  const title = typeof input.title === 'string' && input.title.trim() ? clip(input.title, MAX_TITLE) : undefined
  const isNew = !prev || prev.isFinished || (title !== undefined && title !== prev.title)
  const base = isNew ? [] : prev.items
  const listed = Array.isArray(input.tasks)
    ? input.tasks
        .map(task => (typeof task === 'string' ? task : typeof task?.title === 'string' ? task.title : ''))
        .filter(text => text.trim() !== '')
        .slice(0, MAX_ITEMS)
        .map((text, i) => ({ id: `task-${i + 1}`, title: clip(text, MAX_TITLE), status: base[i]?.status ?? ('pending' as ItemStatus) }))
    : base
  if (listed.length === 0 && title === undefined) return prev
  const done = taskNumbers(input.done)
  const current = taskNumbers(input.current)
  const isFinished = input.finished === true
  const items = listed.map((item, i) => {
    const status: ItemStatus = isFinished || done.has(i + 1) ? 'completed' : current.has(i + 1) ? 'in_progress' : item.status
    return stamp(base[i], { ...item, status }, now)
  })
  return {
    source: 'progress',
    title: title ?? prev?.title ?? 'Progress',
    items,
    startedAt: isNew ? now : prev.startedAt,
    updatedAt: now,
    isFinished: isFinished || isAllDone(items),
  }
}

// A workflow's phase titles, read from the script's `export const meta = { ..., phases: [{ title }] }`.
export function workflowMeta(script: unknown): { name?: string; phases: string[] } {
  if (typeof script !== 'string') return { phases: [] }
  const meta = /export\s+const\s+meta\s*=\s*\{([\s\S]*?)\n\}/.exec(script)?.[1] ?? ''
  const name = /\bname\s*:\s*['"`]([^'"`]+)['"`]/.exec(meta)?.[1]
  const phasesBlock = /\bphases\s*:\s*\[([\s\S]*?)\]/.exec(meta)?.[1] ?? ''
  const phases = [...phasesBlock.matchAll(/\btitle\s*:\s*['"`]([^'"`]+)['"`]/g)].map(m => clip(m[1] ?? '', 40)).slice(0, 20)
  return { ...(name ? { name: clip(name, MAX_TITLE) } : {}), phases }
}

// A Workflow call, before any of its agents has started.
export function startWorkflow(key: string, script: unknown, name: unknown, now: number): Plan {
  const meta = workflowMeta(script)
  const title = meta.name ?? (typeof name === 'string' && name.trim() ? clip(name, MAX_TITLE) : 'Workflow')
  return {
    source: 'workflow',
    title,
    items: [],
    startedAt: now,
    updatedAt: now,
    isFinished: false,
    isOpenEnded: true,
    ...(meta.phases.length ? { phases: meta.phases } : {}),
    ...(key ? { key } : {}),
  }
}

// How long a workflow's agents must all have been settled before it counts as finished: between phases
// none may run for a moment, and the engine does not say when the script ended.
export const WORKFLOW_QUIET_MS = 60_000

// A workflow's plan is its agents: one item each, done as each settles. Its total grows as agents start.
export function planFromWorkflow(prev: Plan, agents: readonly AgentRun[], now: number): Plan {
  const items = agents.slice(0, MAX_ITEMS).map(
    (run): PlanItem => ({
      id: run.id,
      title: run.description || run.type,
      status: run.status === 'running' || run.status === 'waiting' ? 'in_progress' : 'completed',
      startedAt: run.startedAt,
      ...(run.endedAt !== undefined ? { completedAt: run.endedAt } : {}),
    }),
  )
  const isSettled = items.length > 0 && items.every(item => item.status === 'completed')
  const lastEnd = Math.max(0, ...items.map(item => item.completedAt ?? 0))
  const isFinished = prev.isFinished || (isSettled && now - lastEnd >= WORKFLOW_QUIET_MS)
  const isChanged = isFinished !== prev.isFinished || JSON.stringify(items) !== JSON.stringify(prev.items)
  return { ...prev, items, isFinished, updatedAt: isChanged ? now : prev.updatedAt }
}

// The plan the bar shows: the unfinished one updated last, else the one that finished last.
export function activePlan(plans: Plans): Plan | undefined {
  const all = Object.values(plans).filter((p): p is Plan => p !== undefined && p.items.length > 0)
  const latest = (list: Plan[]) => list.sort((a, b) => b.updatedAt - a.updatedAt)[0]
  return latest(all.filter(p => !p.isFinished)) ?? latest(all)
}

export type PlanProgress = { done: number; running: number; total: number; ratio: number }

export function progressOf(p: Plan): PlanProgress {
  const total = p.items.length
  const done = p.items.filter(item => item.status === 'completed').length
  const running = p.items.filter(item => item.status === 'in_progress').length
  return { done, running, total, ratio: p.isFinished ? 1 : total ? done / total : 0 }
}

// Time left at the pace so far: the time per finished item since the plan started, times what is left. None
// until one item is finished, for a finished plan, or for a workflow whose total can still grow.
export function etaOf(p: Plan, now: number): number | undefined {
  if (p.isFinished) return undefined
  if (p.isOpenEnded) return openEndedEta(p, now)
  const { done, total } = progressOf(p)
  if (done === 0 || done >= total) return undefined
  const lastDone = Math.max(...p.items.map(item => item.completedAt ?? 0))
  const perItem = (lastDone - p.startedAt) / done
  if (!(perItem > 0)) return undefined
  return Math.max(0, perItem * (total - done) - (now - lastDone))
}

// A workflow's total grows as it starts agents, so what is left is unknown. What can be told: how long its
// finished agents took on average, and so when the ones running now should be done. More may follow (the `+`
// fmtPlanEta adds). Undefined until one has finished, and once every running one has overrun the average.
function openEndedEta(p: Plan, now: number): number | undefined {
  const took = p.items.flatMap(item => (item.completedAt !== undefined && item.startedAt !== undefined ? [item.completedAt - item.startedAt] : []))
  const running = p.items.filter(item => item.status === 'in_progress' && item.startedAt !== undefined)
  if (took.length === 0 || running.length === 0) return undefined
  const average = took.reduce((sum, ms) => sum + ms, 0) / took.length
  const left = Math.max(...running.map(item => average - (now - (item.startedAt ?? now))))
  return left > 0 ? left : undefined
}

export type Mode = 'progress' | 'activity' | 'idle'

// Progress needs a list of steps to count; agents at work with none show as activity, never as a percentage.
export function modeOf(p: Plan | undefined, agents: readonly AgentRun[]): Mode {
  if (p && p.items.length > 0) return 'progress'
  return agents.some(isLive) ? 'activity' : 'idle'
}

export const isLive = (run: Pick<AgentRun, 'status'>): boolean => run.status === 'running' || run.status === 'waiting'

// Not at work, and not finished either: the end of the background work it left behind wakes it.
export const isParked = (run: Pick<AgentRun, 'status'>): boolean => run.status === 'parked'

// How long after a run's turn ends the engine's list is still read for it: the engine lists an agent that
// left background work behind as `waiting` only once that turn is over.
export const SETTLE_MS = 5_000

// Whether the engine's list can still change what the run shows. A parked run is watched for as long as it
// is parked: stopped, it leaves the list with no event.
export const isWatched = (run: Pick<AgentRun, 'status' | 'endedAt'>, now: number): boolean =>
  isLive(run) || isParked(run) || (run.endedAt !== undefined && now - run.endedAt < SETTLE_MS)

// The plan item an agent works on, when its description starts with the item's number (`3: Wire the CLI`).
export function taskNumberOf(description: string): number | undefined {
  const n = Number(/^\s*#?(\d{1,3})\s*[.:)\]-]\s/.exec(`${description} `)?.[1])
  return Number.isInteger(n) && n > 0 && n <= MAX_ITEMS ? n : undefined
}

// The engine's agent status, as the panel groups it.
export function runStatusOf(status: string): RunStatus {
  if (status === 'completed') return 'done'
  if (status === 'failed') return 'failed'
  if (status === 'killed') return 'stopped'
  if (status === 'waiting' || status === 'idle') return 'waiting'
  return 'running'
}

// The status a run takes from the engine's list. After a run's turn has ended, the engine's `waiting` is on
// background work the agent owns (a shell that never returned keeps it there for hours): parked, where the
// same word during a turn is an agent held at work.
export const listedStatusOf = (run: Pick<AgentRun, 'status'>, status: string): RunStatus =>
  status === 'waiting' && !isLive(run) ? 'parked' : runStatusOf(status)

// The costume by the agent type's own name (a plugin's `plugin:name` by `name`), first match wins.
const COSTUME_RULES: readonly [RegExp, Costume][] = [
  [/explor|search|analy[sz]|investigat/, 'detective'],
  [/review|verif|audit|secur/, 'police'],
  [/plan|design|architect/, 'architect'],
  [/generat|build|implement|fix/, 'hammer'],
  [/^(general-purpose|claude|fork)$/, 'hardhat'],
]

// A workflow's agents mostly share one type, so their label says what each does (`survey:history`,
// `check:readme`, `verify:auth`). These verbs are the ones workflow labels use; a label none of them names, nor
// the rules above, runs as a racer.
const LABEL_RULES: readonly [RegExp, Costume][] = [
  [/survey|scan|find|explor|search|analy[sz]|investigat|research/, 'detective'],
  [/check|review|verif|audit|secur|test|valid|judge/, 'police'],
  [/plan|design|architect|outline|draft/, 'architect'],
  [/report|summar|write|generat|build|implement|fix|apply|edit|synth/, 'hammer'],
]

export function costumeOf(type: string, kind: { isWorkflow?: boolean; isFork?: boolean; label?: string } = {}): Costume {
  if (kind.isWorkflow) {
    const label = (kind.label ?? '').toLowerCase()
    return LABEL_RULES.find(([pattern]) => pattern.test(label))?.[1] ?? 'racer'
  }
  if (kind.isFork) return 'hardhat'
  const name = (type.split(':').pop() ?? '').toLowerCase()
  return COSTUME_RULES.find(([pattern]) => pattern.test(name))?.[1] ?? 'plain'
}

// USD per million tokens: input, output, cache read, cache write. The first row matching a model id wins,
// so a release sits above its family. List prices as savvy-progress had them on 2026-10-10; cache writes at
// the 1-hour rate, which is what Claude Code writes on a subscription.
type Price = readonly [input: number, output: number, cacheRead: number, cacheWrite: number]

const PRICES: readonly [RegExp, Price][] = [
  [/(fable|mythos)-5-1/, [10, 50, 0.25, 20]],
  [/fable|mythos/, [10, 50, 1, 20]],
  [/opus-5-5/, [4, 20, 0.2, 8]],
  [/opus/, [5, 25, 0.5, 10]],
  [/sonnet-5-5/, [2, 10, 0.1, 4]],
  [/sonnet-5/, [2, 10, 0.2, 4]],
  [/sonnet/, [3, 15, 0.3, 6]],
  [/haiku-5-5/, [0.1, 0.5, 0.01, 0.2]],
  [/haiku/, [1, 5, 0.1, 2]],
]

// Haiku 5.5 is priced by prompt length: a request whose prompt (input, cache reads and writes) is over
// 100,000 tokens pays these prices instead.
const HAIKU_LONG_PROMPT = 100_000
const HAIKU_LONG: Price = [0.5, 2.5, 0.05, 1]

export type TokenUsage = {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
}

const n = (value: number | undefined): number => (Number.isFinite(value) ? (value as number) : 0)

export const promptTokens = (u: TokenUsage): number => n(u.input_tokens) + n(u.cache_read_input_tokens) + n(u.cache_creation_input_tokens)

export const totalTokens = (u: TokenUsage): number => promptTokens(u) + n(u.output_tokens)

// The estimated cost of a usage, or undefined for a model the table does not price: a guess at another
// model's prices would read as a figure. `isRequest` says it is one model request, which is what sets a
// prompt-length price; a turn's sum is priced at the ordinary prices.
export function costOf(model: string, u: TokenUsage, isRequest: boolean): number | undefined {
  const id = model.toLowerCase()
  const price = isRequest && promptTokens(u) > HAIKU_LONG_PROMPT && /haiku-5-5/.test(id) ? HAIKU_LONG : PRICES.find(([re]) => re.test(id))?.[1]
  if (!price) return undefined
  const [i, o, r, w] = price
  return (n(u.input_tokens) * i + n(u.output_tokens) * o + n(u.cache_read_input_tokens) * r + n(u.cache_creation_input_tokens) * w) / 1e6
}

// Haiku 4.5 and the Claude 3 models have a 200K window; the rest 1M.
export const windowOf = (model: string): number => (/haiku-4|claude-3/i.test(model) ? 200_000 : 1_000_000)

// An agent's figures after one model request.
export function withRequest(run: AgentRun, model: string, u: TokenUsage, effort?: string): AgentRun {
  const cost = costOf(model, u, true)
  return {
    ...run,
    model,
    ...(effort !== undefined ? { effort } : {}),
    contextTokens: totalTokens(u),
    contextMax: windowOf(model),
    tokens: run.tokens + totalTokens(u),
    ...(run.costUsd === undefined && run.requests > 0 ? {} : { costUsd: cost === undefined ? undefined : (run.costUsd ?? 0) + cost }),
    requests: run.requests + 1,
  }
}

// Agents kept for the panel: the newest MAX_AGENTS, a replaced id swapped in place.
export function upsertRun(list: readonly AgentRun[], run: AgentRun): AgentRun[] {
  const at = list.findIndex(item => item.id === run.id)
  const next = at === -1 ? [...list, run] : list.map((item, i) => (i === at ? run : item))
  return next.slice(-MAX_AGENTS)
}

export type Totals = { tokens: number; agentCostUsd?: number; isCostPartial: boolean }

// What the session's agents add up to. A run with no price leaves the sum partial rather than low.
export function agentTotals(list: readonly AgentRun[]): Totals {
  const tokens = list.reduce((sum, run) => sum + run.tokens, 0)
  const priced = list.filter(run => run.costUsd !== undefined)
  const agentCostUsd = priced.length ? priced.reduce((sum, run) => sum + (run.costUsd ?? 0), 0) : undefined
  return { tokens, ...(agentCostUsd !== undefined ? { agentCostUsd } : {}), isCostPartial: priced.length < list.filter(run => run.requests > 0).length }
}

export const fmtTokens = (count: number): string =>
  count >= 1e6 ? `${(count / 1e6).toFixed(1)}M` : count >= 1e3 ? `${Math.round(count / 1e3)}k` : `${Math.round(count)}`

export const fmtCost = (usd: number): string => `$${usd < 10 ? usd.toFixed(2) : usd.toFixed(1)}`

// `4:05`, or `1:02:09` past the hour.
export function fmtClock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

// `~40s`, `~6m`, `~1h20m`: an ETA reads as an estimate, to the minute past the first.
// An open-ended plan's estimate covers only the agents running now: `~2m+`.
export const fmtPlanEta = (p: Plan, ms: number): string => `${fmtEta(ms)}${p.isOpenEnded ? '+' : ''}`

export function fmtEta(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `~${Math.max(5, Math.round(s / 5) * 5)}s`
  const m = Math.round(s / 60)
  if (m < 60) return `~${m}m`
  return m % 60 ? `~${Math.floor(m / 60)}h${m % 60}m` : `~${m / 60}h`
}

// ---------------------------------------------------------------------------
// The bar above the prompt.

// A finished plan stays on the bar this long, then the bar steps aside until the next one.
export const FINISHED_SHOWN_MS = 5 * 60_000

// What the bar shows, named so a dismissal holds for it alone: the next plan or bout of activity shows again.
export function bandKey(mode: Mode, p: Plan | undefined, agents: readonly AgentRun[]): string {
  if (mode === 'progress' && p) return `${p.source}:${p.startedAt}:${p.title}`
  const first = agents.filter(isLive).sort((a, b) => a.startedAt - b.startedAt)[0]
  return first ? `activity:${first.id}` : ''
}

export function isBandShown(mode: Mode, p: Plan | undefined, key: string, panel: Pick<Panel, 'dismissedFor'>, now: number): boolean {
  if (mode === 'idle' || key === '' || panel.dismissedFor === key) return false
  return !(mode === 'progress' && p?.isFinished && now - p.updatedAt > FINISHED_SHOWN_MS)
}

export type CostDisplay = 'dollars' | 'rateLimit'

const LIMIT_NAMES: Record<string, string> = { five_hour: '5h', seven_day: '7d', spend_limit: '$' }

// The money figure: the engine's ledger for the whole session, else the agents' estimate (marked `≈`, and
// `+` when some agent ran on a model with no known price). In rate-limit mode, each window's use; off a
// subscription there are none, and it falls back to dollars.
export function moneyText(display: CostDisplay, usage: Usage, agents: readonly AgentRun[]): string {
  if (display === 'rateLimit' && usage.rateLimits.length > 0) {
    return usage.rateLimits.map(limit => `${LIMIT_NAMES[limit.kind] ?? limit.kind} ${Math.round(limit.percentUsed)}%`).join(' · ')
  }
  if (usage.costUsd !== undefined) return fmtCost(usage.costUsd)
  const totals = agentTotals(agents)
  if (totals.agentCostUsd === undefined) return ''
  return `≈${fmtCost(totals.agentCostUsd)}${totals.isCostPartial ? '+' : ''}`
}

export type BandFacts = {
  title: string
  /** `4/7`, `Done`, or for activity `3 agents`. */
  label: string
  /** 0..1, absent for activity. */
  ratio?: number
  /** Started but not finished, as a share of the whole: the bar's faint layer. */
  runningRatio?: number
  percent?: string
  eta?: string
  /** `4:12` since the plan or the first live agent started. */
  elapsed: string
  isFinished: boolean
}

export function bandFacts(mode: Mode, p: Plan | undefined, agents: readonly AgentRun[], now: number): BandFacts {
  if (mode === 'progress' && p) {
    const { done, running, total, ratio } = progressOf(p)
    const eta = etaOf(p, now)
    const end = p.isFinished ? p.updatedAt : now
    return {
      title: p.title,
      label: p.isFinished ? 'Done' : p.isOpenEnded ? `${done}/${total} so far` : `${done}/${total}`,
      ratio,
      runningRatio: total ? Math.min(1, (done + running) / total) : 0,
      percent: `${Math.round(ratio * 100)}%`,
      ...(eta !== undefined ? { eta: fmtPlanEta(p, eta) } : {}),
      elapsed: fmtClock(end - p.startedAt),
      isFinished: p.isFinished,
    }
  }
  const live = agents.filter(isLive)
  const since = Math.min(now, ...live.map(run => run.startedAt))
  return {
    title: live.length === 1 ? (live[0]?.description || live[0]?.type || 'Agent') : 'Agents working',
    label: `${live.length} agent${live.length === 1 ? '' : 's'}`,
    elapsed: fmtClock(now - since),
    isFinished: false,
  }
}

// A text bar for the terminal: done in full blocks, started in shade, the rest light.
// How wide the terminal row's bar can be so the whole row fits on one line: the title, the bar, its label,
// the tail, the two buttons (drawn as `[ label ]`), a gap between each, and Claude Code's own `[-]` control
// at the end of the band. Between 6 and 40 cells; below 6 the tail, which truncates, gives way.
export function terminalBarWidth(cols: number, titleW: number, parts: { label: string; tail: string; buttons: readonly string[] }): number {
  const buttons = parts.buttons.reduce((sum, label) => sum + [...label].length + 4, 0)
  const gaps = 3 + parts.buttons.length
  const engine = 4
  const fixed = titleW + [...parts.label].length + [...parts.tail].length + buttons + gaps + engine
  return Math.max(6, Math.min(40, cols - fixed))
}

export function textBar(ratio: number, runningRatio: number, width: number): string {
  const done = Math.round(width * Math.max(0, Math.min(1, ratio)))
  const started = Math.max(done, Math.round(width * Math.max(0, Math.min(1, runningRatio))))
  return '█'.repeat(done) + '▒'.repeat(started - done) + '░'.repeat(Math.max(0, width - started))
}

// ---------------------------------------------------------------------------
// The panel.

// `Opus 5.5` from `claude-opus-5-5`; any other id as it came, without its `claude-` and `[1m]`.
export function modelName(id: string): string {
  const m = /(fable|mythos|opus|sonnet|haiku)-(\d+)(?:-(\d{1,2})(?!\d))?/i.exec(id)
  const [, family = '', major = '', minor] = m ?? []
  if (!family) return id.replace(/^claude-/, '').replace(/\[.*\]$/, '') || '—'
  return `${family.charAt(0).toUpperCase()}${family.slice(1).toLowerCase()} ${major}${minor ? `.${minor}` : ''}`
}

export const STATUS_GLYPH: Record<RunStatus | ItemStatus, string> = {
  running: '●',
  waiting: '◔',
  parked: '‖',
  done: '✓',
  failed: '✗',
  stopped: '■',
  in_progress: '●',
  completed: '✓',
  pending: '◷',
}

export type TreeRow = { run: AgentRun; depth: number }

// Runs in the order the panel lists them, each agent's own subagents under it. A run whose parent is not
// among them (it was dropped, or is in the other section) sits at the top level.
export function treeOrder(runs: readonly AgentRun[]): TreeRow[] {
  const ids = new Set(runs.map(run => run.id))
  const children = new Map<string, AgentRun[]>()
  const roots: AgentRun[] = []
  for (const run of runs) {
    if (run.parentId && ids.has(run.parentId) && run.parentId !== run.id) {
      children.set(run.parentId, [...(children.get(run.parentId) ?? []), run])
    } else roots.push(run)
  }
  const out: TreeRow[] = []
  const seen = new Set<string>()
  const walk = (run: AgentRun, depth: number) => {
    if (seen.has(run.id)) return
    seen.add(run.id)
    out.push({ run, depth: Math.min(depth, 4) })
    for (const child of children.get(run.id) ?? []) walk(child, depth + 1)
  }
  for (const run of roots) walk(run, 0)
  // Runs whose parents point at each other have no root to reach them from: they start at the top.
  for (const run of runs) walk(run, 0)
  return out
}

export const ctxPercent = (run: Pick<AgentRun, 'contextTokens' | 'contextMax'>): number =>
  run.contextMax ? Math.min(100, Math.round((run.contextTokens / run.contextMax) * 100)) : 0

// The run's own progress when it reports steps; a finished run is full; else none (the bar shows context).
export function stepRatio(run: AgentRun): number | undefined {
  if (run.status === 'done') return 1
  if (run.stepTotal) return Math.min(1, (run.stepDone ?? 0) / run.stepTotal)
  return undefined
}

// `Opus 5.5 · high · background · error: refused`
export function runMeta(run: AgentRun): string {
  return [
    modelName(run.model),
    run.effort,
    run.isBackground ? 'background' : undefined,
    run.status === 'stopped' ? 'stopped' : undefined,
    run.status === 'failed' ? `failed${run.failReason ? `: ${run.failReason}` : ''}` : undefined,
  ]
    .filter(Boolean)
    .join(' · ')
}

// `ctx 12% · 120k · ≈$0.42 · 3:05`
export function runStats(run: AgentRun, now: number): string {
  const end = run.endedAt ?? Math.max(now, run.startedAt)
  return [
    `ctx ${ctxPercent(run)}%`,
    fmtTokens(run.tokens),
    run.costUsd !== undefined ? `≈${fmtCost(run.costUsd)}` : run.requests > 0 ? '$?' : undefined,
    fmtClock(end - run.startedAt),
  ]
    .filter(Boolean)
    .join(' · ')
}

export const runSteps = (run: AgentRun): string =>
  run.stepTotal ? `${run.stepDone ?? 0}/${run.stepTotal}${run.stepNote ? ` · ${run.stepNote}` : ''}` : ''

// The agent working on each plan item: by the task number its description starts with, for the progress
// tool's plan; by its run, for a workflow's.
export function itemRun(p: Plan, index: number, runs: readonly AgentRun[]): AgentRun | undefined {
  const item = p.items[index]
  if (!item) return undefined
  if (p.source === 'workflow') return runs.find(run => run.id === item.id)
  if (p.source !== 'progress') return undefined
  return [...runs].reverse().find(run => run.task === index + 1)
}

// The panel opens by itself once per plan the model laid out on purpose: a `progress` plan or a workflow.
// A todo list is the model's routine bookkeeping and would open it on nearly every task.
export const autoOpenKey = (p: Plan | undefined): string =>
  p && !p.isFinished && (p.source === 'progress' || p.source === 'workflow') ? `${p.source}:${p.startedAt}:${p.title}` : ''

// Alerts

export type Alerts = 'toast' | 'notify' | 'off'

// The plans an update finished: each was open before it and is the same plan (same start) after it. A plan that
// arrives already finished, or that a new one replaced, finished nothing anyone watched.
export function finishedPlans(before: Plans, after: Plans): Plan[] {
  return (Object.keys(after) as PlanSource[]).flatMap(source => {
    const was = before[source]
    const is = after[source]
    return is?.isFinished && was && !was.isFinished && was.startedAt === is.startedAt ? [is] : []
  })
}

// Timed to the last item's completion: a workflow is called finished a quiet minute after it.
export function planDoneText(p: Plan): string {
  const lastDone = Math.max(0, ...p.items.map(item => item.completedAt ?? 0))
  const took = fmtClock(Math.max(0, (lastDone || p.updatedAt) - p.startedAt))
  return `Done: ${p.title} · ${p.items.length} ${p.items.length === 1 ? 'task' : 'tasks'} in ${took}`
}

export const agentFailText = (run: AgentRun): string => `Agent failed: ${run.description || run.type} (${run.failReason ?? 'error'})`

// The plan's state beside its title: done, waiting on the person (an agent is held on a permission or a
// question), or in progress; and how many of its agents failed. Agents that started before the plan are not its.
export type PlanState = { word: 'done' | 'waiting on you' | 'in progress'; tone: 'success' | 'warning' | 'active'; failed: number }

export function planState(p: Plan, agents: readonly AgentRun[]): PlanState {
  const own = agents.filter(run => run.startedAt >= p.startedAt)
  const failed = own.filter(run => run.status === 'failed').length
  if (p.isFinished) return { word: 'done', tone: 'success', failed }
  if (own.some(run => run.status === 'waiting')) return { word: 'waiting on you', tone: 'warning', failed }
  return { word: 'in progress', tone: 'active', failed }
}
