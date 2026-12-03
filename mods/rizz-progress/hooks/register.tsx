import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { AgentRun, Plan, Plans, Usage } from '../types'
import { COSTUME_COLOR, COSTUME_NAME } from './crabs'
import { ACCENT, BAND_CRAB_W, BAND_H, DONE, FAIL, METER_H, MARK, crabSize, crabSvg, crewSvg, itemMark, markSvg, meterSvg, textWidth } from './draw'
import type { AgentRowText } from './draw'
import {
  activePlan,
  agentTotals,
  applyProgress,
  applyTaskCreate,
  applyTaskUpdate,
  autoOpenKey,
  bandFacts,
  bandKey,
  costumeOf,
  ctxPercent,
  etaOf,
  fmtClock,
  fmtCost,
  fmtPlanEta,
  fmtTokens,
  isBandShown,
  isLive,
  isParked,
  isWatched,
  itemRun,
  listedStatusOf,
  modeOf,
  modelName,
  moneyText,
  progressOf,
  runMeta,
  runStats,
  runSteps,
  STATUS_GLYPH,
  stepRatio,
  terminalBarWidth,
  textBar,
  treeOrder,
  planFromTodos,
  planState,
  planFromWorkflow,
  startWorkflow,
  taskNumberOf,
  upsertRun,
  windowOf,
  withRequest,
  agentFailText,
  finishedPlans,
  planDoneText,
} from './lib'
import type { Alerts, CostDisplay, ProgressInput, TreeRow } from './lib'

const plans = atom({ plugin: 'rizz-progress', key: 'plans' } as const, {})
const agents = atom({ plugin: 'rizz-progress', key: 'agents' } as const, [])
const usage = atom({ plugin: 'rizz-progress', key: 'usage' } as const, { rateLimits: [], measuredAt: 0 })
const panel = atom({ plugin: 'rizz-progress', key: 'panel' } as const, { isDoneCollapsed: false, autoOpenedFor: '', dismissedFor: '', isViewRefused: false })
const sessionStartedAt = atom({ plugin: 'rizz-progress', key: 'sessionStartedAt' } as const, 0)
const now = atom({ plugin: 'rizz-progress', key: 'now' } as const, 0)
const isMainWorking = atom({ plugin: 'rizz-progress', key: 'isMainWorking' } as const, false)

export const PROGRESS_TOOL = 'mcp__rizz-progress__progress'
export const STEP_TOOL = 'mcp__rizz-progress__step'

// Added to a subagent's prompt when `stepReports` is on: a line in the brief is followed where a tool's
// description alone is not.
const STEP_BRIEF = `

Progress reporting: before other work, call \`${STEP_TOOL}\` with \`total\` (your plan in 3-8 steps) and \`done: 0\`; call it again with \`done\` and a few-word \`note\` as each step finishes. It only draws a progress bar.`

// Set from register: how a finished plan or a failed agent is announced.
let alerts: Alerts = 'toast'
// Set at session start: whether the step tool was registered (on, and not refused by policy).
let hasStepTool = false

async function alert($: EngineInterface, text: string): Promise<void> {
  if (alerts === 'off') return
  $.ui.toast(text, { timeoutMs: 6000 })
  // The native notification is for when the person looks away; a surface with no channel keeps the toast.
  if (alerts === 'notify') await $.ui.notify(text, { title: 'Rizz progress' }).catch(() => undefined)
}

// Every change to the plans goes through here, so a plan that finishes is announced once, wherever it finished.
async function setPlans($: EngineInterface, fn: (p: Plans) => Plans): Promise<Plans> {
  let before: Plans = {}
  const after = await update($, plans, (p: Plans) => {
    before = p
    return fn(p)
  })
  for (const p of finishedPlans(before, after)) await alert($, planDoneText(p))
  return after
}

// The workflow plan follows its run's agents.
async function refreshWorkflow($: EngineInterface, at: number): Promise<void> {
  const { workflow } = await read($, plans)
  if (!workflow?.runId) return
  const runs = (await read($, agents)).filter(run => run.workflowRunId === workflow.runId)
  await setPlans($, p => (p.workflow ? { ...p, workflow: planFromWorkflow(p.workflow, runs, at) } : p))
}

// Each watched agent's status as the engine now has it: waiting, idle, killed, parked on background work it
// left behind, or resumed after it ended.
// How many checks in a row, a second apart, a run at work must be missing from the engine's list before it
// is taken as ended: long enough that an agent the engine is still registering is never caught.
const UNLISTED_CHECKS = 5
// For each run at work the engine does not list, how many checks in a row it has been missing.
const unlistedChecks = new Map<string, number>()

/*
 * The runs still shown at work that the engine has stopped listing. It lists an agent from its start until
 * some time after it ends, so one that stays missing has ended with its end unseen here: a turn that
 * completed while the mod was reloading, or a row an earlier version left at work. A workflow's agents are
 * never listed, so their absence says nothing.
 */
function unlistedRuns(runs: readonly AgentRun[], listed: ReadonlyMap<string, string>): Set<string> {
  const gone = new Set<string>()
  for (const run of runs) {
    if (!isLive(run) || run.workflowRunId !== undefined || listed.has(run.id)) {
      unlistedChecks.delete(run.id)
      continue
    }
    const checks = (unlistedChecks.get(run.id) ?? 0) + 1
    if (checks < UNLISTED_CHECKS) {
      unlistedChecks.set(run.id, checks)
      continue
    }
    unlistedChecks.delete(run.id)
    gone.add(run.id)
  }
  return gone
}

async function reconcile($: EngineInterface, at: number): Promise<void> {
  const listed = new Map((await $.agent.list()).map(info => [info.id, info.status]))
  const gone = unlistedRuns(await read($, agents), listed)
  await update($, agents, (list: AgentRun[]) =>
    list.map((run): AgentRun => {
      const engineStatus = listed.get(run.id)
      if (engineStatus === undefined) {
        // The engine drops an agent a while after it ends: a parked run it no longer lists waits on nothing.
        if (isParked(run)) return { ...run, status: 'done' }
        return gone.has(run.id) && isLive(run) ? { ...run, status: 'done', endedAt: run.endedAt ?? at } : run
      }
      const status = listedStatusOf(run, engineStatus)
      if (status === run.status) return run
      const isEnded = (it: Pick<AgentRun, 'status'>) => !isLive(it) && !isParked(it)
      // A run that ended and is listed as ended keeps its own ending (turn.complete's reason is fuller).
      if (isEnded(run) && isEnded({ status })) return run
      // A parked run's clock stays where its turn ended: the shell it waits on is not its work.
      return { ...run, status, ...(isLive({ status }) ? { endedAt: undefined } : { endedAt: run.endedAt ?? at }) }
    }),
  )
}

const PANE = 'rizz-progress'
const PANE_TITLE = 'Progress'
// `$.store` key: true when `/rizz-progress on` asked for the panel at the start of every session.
const OPEN_ON_START = 'openOnStart'

async function isPaneOpen($: EngineInterface): Promise<boolean> {
  return (await $.ui.panes()).some(pane => pane.id === PANE)
}

async function openPane($: EngineInterface): Promise<void> {
  const at = await $.clock.now()
  await update($, now, () => at)
  await $.ui.open({ id: PANE, title: PANE_TITLE })
}

// Opens the panel, or closes it when it is up; true when it ends up open.
async function togglePane($: EngineInterface): Promise<boolean> {
  if (await isPaneOpen($)) {
    await $.ui.close({ id: PANE })
    return false
  }
  await openPane($)
  return true
}

// `/rizz-progress on` and `/rizz-progress off` set whether the panel opens with each session, and open or close it now;
// a bare `/rizz-progress` toggles it for this session and leaves the setting as it is. Any of them shows a
// hidden bar again.
async function runProgressCommand($: EngineInterface, args: string): Promise<string> {
  const word = args.trim().toLowerCase()
  // A bar hidden with ✕ Hide stays away for its plan; asking for the panel brings it back.
  await update($, panel, prev => (prev.dismissedFor === '' ? prev : { ...prev, dismissedFor: '' }))
  if (word === 'on') {
    await $.store.set(OPEN_ON_START, true)
    if (!(await isPaneOpen($))) await openPane($)
    return 'Progress panel on: it opens at the start of every session. `/rizz-progress off` stops that.'
  }
  if (word === 'off') {
    await $.store.set(OPEN_ON_START, false)
    if (await isPaneOpen($)) await $.ui.close({ id: PANE })
    return 'Progress panel off: it no longer opens at session start. `/rizz-progress` still opens it for now.'
  }
  if (word) return 'Usage: `/rizz-progress` toggles the panel; `/rizz-progress on` or `/rizz-progress off` sets whether it opens with each session.'
  const isOpen = await togglePane($)
  const setting = (await $.store.get(OPEN_ON_START)) === true ? 'on' : 'off'
  return `Progress panel ${isOpen ? 'opened' : 'closed'} (opens at session start: ${setting}).`
}

// Opens the panel by itself once per plan the model laid out on purpose (autoOpenKey).
async function autoOpen($: EngineInterface, p: Plan | undefined): Promise<void> {
  const key = autoOpenKey(p)
  if (!key || (await read($, panel)).autoOpenedFor === key) return
  await update($, panel, prev => ({ ...prev, autoOpenedFor: key }))
  // Not awaited: an unasked pane may wait for room to seat. A surface that cannot open it leaves the bar.
  void $.ui.open({ id: PANE, title: PANE_TITLE }).catch(() => undefined)
}

export const register: Register = (on, options) => {
  const isStepReports = options.stepReports === true
  const costDisplay: CostDisplay = options.costDisplay === 'rateLimit' ? 'rateLimit' : 'dollars'
  alerts = options.alerts === 'notify' || options.alerts === 'off' ? options.alerts : 'toast'

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    const at = await $.clock.now()
    // A reload runs session.start again with the session's state kept: only a new session opens the panel.
    const isNewSession = (await read($, sessionStartedAt)) === 0
    await update($, sessionStartedAt, prev => prev || at)
    // A session that ended mid-turn never heard that turn complete: no turn is running as one starts.
    await update($, isMainWorking, () => false)
    // An organization's MCP policy can refuse a plugin's tools. The bar and panel still follow todos, tasks,
    // workflows and agents without them, so a refusal must not stop the command and the clock below.
    const tryRegister = (spec: Parameters<EngineInterface['tool']['register']>[0]) =>
      $.tool.register(spec).then(
        () => true,
        () => false,
      )
    await tryRegister({
      name: 'progress',
      description:
        'Show the plan of a multi-step task as a progress bar above the prompt. Call it with `title` and `tasks` (one short line each) ' +
        'when the plan is set, then with `done` (finished task numbers, from 1) and `current` (those under way) as they move, and ' +
        'with `finished: true` at the end; fields left out keep their value, and a new `title` starts a new plan. ' +
        'When a subagent does a task, start its Agent `description` with the task number (`3: Wire the CLI`) so the panel links them. ' +
        'Not needed for work the todo list already tracks. Main session only.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'A few words naming the overall task.' },
          tasks: { type: 'array', items: { type: 'string' }, description: 'The planned tasks in order, numbered from 1.' },
          done: { type: 'array', items: { type: 'integer', minimum: 1 }, description: 'Numbers of the finished tasks.' },
          current: { type: 'array', items: { type: 'integer', minimum: 1 }, description: 'Numbers of the tasks under way.' },
          finished: { type: 'boolean', description: 'True once the whole plan is done.' },
        },
      },
    })
    hasStepTool = false
    if (isStepReports) {
      hasStepTool = await tryRegister({
        name: 'step',
        description:
          'For subagents: report progress on your own task to the progress panel. Call it with `total` (your plan in 3-8 steps) ' +
          'and `done: 0` before other work, then with `done` and a few-word `note` as each step finishes. It only draws a bar.',
        inputSchema: {
          type: 'object',
          properties: {
            done: { type: 'integer', minimum: 0, description: 'Steps finished so far.' },
            total: { type: 'integer', minimum: 1, description: 'Steps planned; may change if the plan does.' },
            note: { type: 'string', description: 'The step under way, a few words.' },
          },
          required: ['done'],
        },
        // Listed up front for every agent: a worker does not go looking for it behind ToolSearch.
        isDeferred: false,
      })
    }

    await $.command.register({
      name: 'rizz-progress',
      description: 'Show or hide the progress panel: the plan, the main session and every agent; `on` or `off` sets whether it opens with each session',
      argumentHint: '[on|off]',
    })
    // Not awaited: an unasked pane may wait for room to seat.
    if (isNewSession && (await $.store.get(OPEN_ON_START)) === true) void openPane($).catch(() => undefined)

    // Clocks tick only while something runs or a plan is open. Statuses are checked for as long as the
    // engine's list can change a row (isWatched), which a parked agent's can with no clock to tick for it.
    $.clock.every(1000, () => {
      void (async () => {
        const list = await read($, agents)
        const p = await read($, plans)
        const shown = activePlan(p)
        const tick = await $.clock.now()
        const isTicking = list.some(isLive) || (shown && !shown.isFinished) || (p.workflow && !p.workflow.isFinished)
        const isChecked = list.some(run => isWatched(run, tick))
        if (!isTicking && !isChecked) return
        if (isTicking) await update($, now, () => tick)
        if (isChecked) await reconcile($, tick)
        await refreshWorkflow($, tick)
      })()
    })
    return started
  })

  // The plan sources are the main session's own: a subagent's todo list or task calls do not replace it.
  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => {
    const result = await next(e)
    if (e.agentId || result.deny !== undefined) return result
    const at = await $.clock.now()
    await setPlans($, p => ({ ...p, todos: planFromTodos(e.todos, p.todos, at) }))
    return result
  })

  on('tool.call', { tool: 'TaskCreate' }, async ($, e, next) => {
    const result = await next(e)
    const id = (result.result as { task?: { id?: unknown } } | undefined)?.task?.id
    if (e.agentId || typeof id !== 'string') return result
    const at = await $.clock.now()
    await setPlans($, p => ({ ...p, tasks: applyTaskCreate(p.tasks, id, e.subject, at) }))
    return result
  })

  on('tool.call', { tool: 'TaskUpdate' }, async ($, e, next) => {
    const result = await next(e)
    if (e.agentId || result.deny !== undefined) return result
    const at = await $.clock.now()
    await setPlans($, p => ({ ...p, tasks: applyTaskUpdate(p.tasks, e, at) }))
    return result
  })

  on('tool.call', { tool: 'Workflow' }, async ($, e, next) => {
    const result = await next(e)
    if (e.agentId || result.deny !== undefined) return result
    const at = await $.clock.now()
    await setPlans($, p => ({ ...p, workflow: startWorkflow(e.tool_use_id, e.script, e.name, at) }))
    return result
  })

  on('tool.call', { tool: PROGRESS_TOOL }, async ($, e) => {
    // A worker that could call it would rename, finish or reset the main session's plan.
    if (e.agentId) return { result: 'ignored: only the main session reports progress' }
    const at = await $.clock.now()
    const next = await setPlans($, p => ({ ...p, progress: applyProgress(p.progress, e as ProgressInput, at) }))
    const p = next.progress
    if (!p) return { result: 'ignored: no title or tasks given' }
    await autoOpen($, p)
    const done = p.items.filter(item => item.status === 'completed').length
    return { result: p.isFinished ? 'ok: finished' : `ok: ${done}/${p.items.length}` }
  })

  // A worker's own steps: the call runs in the worker's loop, so its agentId names the row.
  on('tool.call', { tool: STEP_TOOL }, async ($, e) => {
    const agentId = e.agentId
    if (!agentId) return { result: 'ignored: only subagents report steps' }
    const input = e as unknown as { done?: unknown; total?: unknown; note?: unknown }
    const count = (value: unknown, fallback: number) => (Number.isFinite(value) ? Math.max(0, Math.min(1000, Math.round(value as number))) : fallback)
    let isMatched = false
    await update($, agents, (list: AgentRun[]) =>
      list.map(run => {
        if (run.id !== agentId) return run
        isMatched = true
        const stepTotal = count(input.total, run.stepTotal ?? 0)
        const stepDone = count(input.done, run.stepDone ?? 0)
        const note = typeof input.note === 'string' ? input.note.replace(/\s+/g, ' ').trim().slice(0, 80) : ''
        return { ...run, stepTotal, stepDone: stepTotal ? Math.min(stepTotal, stepDone) : stepDone, stepNote: note || undefined }
      }),
    )
    return { result: isMatched ? 'ok' : 'ignored: no panel row for this agent' }
  })

  on('agent.spawn', async ($, e, next) => {
    // No brief for a step tool the policy refused: the agent would call a tool it does not have.
    const isBriefed = hasStepTool && !e.workflow && !e.resume && !e.prompt.includes(STEP_TOOL)
    const started = await next(isBriefed ? { ...e, prompt: e.prompt + STEP_BRIEF } : e)
    const id = started.agentId ?? e.resume?.agentId
    if (started.deny !== undefined || !id) return started

    const at = await $.clock.now()
    await update($, agents, (list: AgentRun[]) => {
      const prev = list.find(run => run.id === id)
      // A resumed run keeps its row and its figures, and runs again.
      if (prev) return upsertRun(list, { ...prev, status: 'running', endedAt: undefined, failReason: undefined })
      const task = taskNumberOf(e.description)
      const run: AgentRun = {
        id,
        ...(e.parentAgentId ? { parentId: e.parentAgentId } : {}),
        type: e.subagentType,
        description: e.description,
        model: started.model,
        costume: costumeOf(e.subagentType, { isWorkflow: e.workflow !== undefined, isFork: e.fork, label: e.description }),
        isBackground: e.background,
        ...(e.workflow ? { workflowRunId: e.workflow.runId } : {}),
        toolUseId: e.tool_use_id,
        ...(task !== undefined ? { task } : {}),
        status: 'running',
        startedAt: at,
        contextTokens: 0,
        contextMax: windowOf(started.model),
        tokens: 0,
        requests: 0,
      }
      return upsertRun(list, run)
    })
    if (e.workflow?.runId) {
      const runId = e.workflow.runId
      // The run joins the plan its Workflow call started, or one of its own when it was resumed or launched
      // without a call this session saw.
      await setPlans($, p => {
        const w = p.workflow
        if (w && (w.runId === runId || (!w.runId && (!w.key || w.key === e.tool_use_id)))) return { ...p, workflow: { ...w, runId } }
        return { ...p, workflow: { ...startWorkflow(e.tool_use_id, undefined, undefined, at), runId } }
      })
      await refreshWorkflow($, at)
      await autoOpen($, (await read($, plans)).workflow)
    }
    await update($, now, () => at)
    return started
  })

  // The main loop's own turn, start to end: the panel's maestro works for as long as it runs.
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) await update($, isMainWorking, () => true)
    return next(e)
  })

  // Each model request of a subagent: its live context, tokens and estimated cost.
  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    const agentId = e.agentId
    const u = result.usage
    const effort = typeof e.effort === 'string' ? e.effort : undefined
    if (!agentId) {
      // The main loop: its model and effort for the panel's main row; its figures come from session.measure.
      const model = u?.model || e.model
      await update($, usage, (prev: Usage) => (prev.model === model && prev.effort === effort ? prev : { ...prev, model, effort }))
      return result
    }
    if (!u) return result
    await update($, agents, (list: AgentRun[]) => list.map(run => (run.id === agentId ? withRequest(run, u.model || e.model, u, effort) : run)))
    return result
  })

  on('turn.complete', async ($, e, next) => {
    const agentId = e.agentId
    if (agentId) {
      const at = await $.clock.now()
      const failReason = e.reason === 'refusal' ? 'refused' : e.reason === 'error' ? 'error' : undefined
      const after = await update($, agents, (list: AgentRun[]) =>
        list.map((run): AgentRun => {
          if (run.id !== agentId) return run
          // A run whose requests went unseen still gets the turn's own sum.
          const fallback = run.requests === 0 && e.usage ? withRequest(run, e.usage.model || run.model, e.usage) : run
          return {
            ...fallback,
            status: e.reason === 'answer' ? 'done' : e.reason === 'aborted' ? 'stopped' : 'failed',
            endedAt: at,
            ...(failReason ? { failReason } : {}),
          }
        }),
      )
      // A stopped agent was stopped on purpose; a failed one is news.
      const failed = after.find(run => run.id === agentId && run.status === 'failed')
      if (failed) await alert($, agentFailText(failed))
      await update($, now, () => at)
      await refreshWorkflow($, at)
    } else {
      // However the main turn ended (answered, stopped, failed), it is no longer running.
      await update($, isMainWorking, () => false)
    }
    return next(e)
  })

  // The session's cost by the engine's own ledger, its rate limits and the main loop's context.
  on('session.measure', async ($, e, next) => {
    const at = await $.clock.now()
    await update(
      $,
      usage,
      (prev: Usage): Usage => ({
        ...(prev.model ? { model: prev.model } : {}),
        ...(prev.effort ? { effort: prev.effort } : {}),
        ...(e.cost ? { costUsd: e.cost.usd } : {}),
        rateLimits: e.rateLimits.map(limit => ({ kind: limit.kind, percentUsed: limit.percentUsed, ...(limit.resetsAt ? { resetsAt: limit.resetsAt } : {}) })),
        ...(e.context.tokens !== undefined ? { contextTokens: e.context.tokens } : {}),
        contextWindow: e.context.window,
        ...(e.context.percent !== undefined ? { contextPercent: e.context.percent } : {}),
        measuredAt: at,
      }),
    )
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const list = await read($, agents)
    const p = activePlan(await read($, plans))
    const mode = modeOf(p, list)
    const key = bandKey(mode, p, list)
    // The clock only ticks while something runs, so a plan that finished a while ago reads the time afresh.
    const at = Math.max(await read($, now), await $.clock.now())
    if (!isBandShown(mode, p, key, await read($, panel), at)) return next(e)

    // This row sits above the other mods' bands. Claude Code's own placeholder ({ type: 'engine' }) is never
    // nested: the desktop drops a band that nests it.
    const drawn = await Promise.resolve(next(e)).catch(() => null)
    const below = drawn && typeof drawn === 'object' && (drawn as { type?: string }).type !== 'engine' ? drawn : null

    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const facts = bandFacts(mode, p, list, at)
    const money = moneyText(costDisplay, await read($, usage), list)
    const live = list.filter(isLive)
    const isWorking = e.props.isWorking || live.length > 0
    const color = facts.isFinished ? DONE : ACCENT
    // Two quiet grey buttons, told apart by their words: the progress colours stay the band's only accent.
    const dismissLabel = '✕ Hide'
    const dismiss = (
      <Button key="rizz-dismiss" label={dismissLabel} variant="secondary" dimColor role="dismiss" onPress={() => update($, panel, prev => ({ ...prev, dismissedFor: key }))} />
    )
    // The crew: every agent this session, which the panel lists.
    const crewLabel = list.length ? `${list.length} ${list.length === 1 ? 'agent' : 'agents'} ›` : 'Details ›'
    const crew = <Button key="rizz-crew" label={crewLabel} variant="secondary" onPress={() => void togglePane($)} />
    const alt = [facts.title, facts.label, facts.percent, facts.eta, money].filter(Boolean).join(', ')

    // The terminal's element table is completed with an `Svg` that draws nothing: test the surface too.
    if (e.surface !== 'terminal' && 'Svg' in ui) {
      const { Svg } = ui
      // The bar is a line of its own under the words, `width="100%"` of the band: the band's width comes in cells,
      // which VS Code under-reports (an Svg sized from them fell short), and VS Code wraps a row's children like
      // text rather than growing one into the room left (a growing Box got only its minimum). A percentage of
      // the band is the one width every surface keeps, through any resize. No title: the panel names the plan.
      const isProgress = facts.ratio !== undefined
      const tail = (isProgress ? [facts.percent, facts.eta, money] : [facts.label, facts.elapsed, money]).filter(Boolean).join(' · ')
      const pct = (ratio: number) => `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`
      const ratio = facts.ratio ?? 0
      const crab = crabSize(0.8)
      const crewW = live.length * (BAND_CRAB_W + 4)
      return (
        <Box flexDirection="column">
          <Box flexDirection="row" alignItems="center" gap={1}>
            {isProgress ? (
              <Text color={color} weight="semibold" tabular>
                {facts.label}
              </Text>
            ) : (
              <Svg source={crewSvg(live.map(run => run.costume), crewW)} alt={alt} width={crewW} height={BAND_H} />
            )}
            <Text dimColor tabular wrap="truncate-end">
              {tail}
            </Text>
            <Svg source={crabSvg('maestro', 0.8, { isWalking: isWorking })} alt="" width={crab.w} height={crab.h} />
            {crew}
            {dismiss}
          </Box>
          {isProgress && (
            <Box width="100%" height={1} flexDirection="row" backgroundColor="subtle">
              <Box width={pct(ratio)} height={1} backgroundColor={color} />
              {/* Started but unfinished: the same colour, faint. */}
              <Box width={pct((facts.runningRatio ?? ratio) - ratio)} height={1} backgroundColor={`${color}66`} />
            </Box>
          )}
          {below}
        </Box>
      )
    }

    const cols = e.props.bodyColumns || 80
    const tail = [facts.percent ?? facts.label, facts.eta ?? (facts.ratio === undefined ? facts.elapsed : undefined), money].filter(Boolean).join(' · ')
    const titleW = Math.max(8, Math.min(32, facts.title.length + 2, Math.floor(cols / 3)))
    const barW = terminalBarWidth(cols, titleW, { label: facts.label, tail, buttons: [crewLabel, dismissLabel] })
    // Title, bar, label and tail are one line of text: a row of separate texts lets the terminal wrap one
    // under another when the band is narrow (a pane open beside it), where one text only truncates, its
    // tail first.
    const title = [...facts.title].length > titleW - 2 ? `${[...facts.title].slice(0, Math.max(1, titleW - 3)).join('')}…` : facts.title
    return (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={1}>
          <Box flexGrow={1} flexShrink={1}>
            <Text wrap="truncate-end">
              <Text color={color}>● </Text>
              {title}{' '}
              {facts.ratio !== undefined ? (
                <Text>
                  <Text color={color}>{textBar(facts.ratio, facts.runningRatio ?? facts.ratio, barW)}</Text>{' '}
                  <Text bold>{facts.label}</Text>
                </Text>
              ) : (
                live.slice(0, Math.max(1, Math.floor(barW / 2))).map(run => (
                  <Text key={run.id} color={COSTUME_COLOR[run.costume]}>
                    ▣{' '}
                  </Text>
                ))
              )}{' '}
              <Text dimColor>{tail}</Text>
            </Text>
          </Box>
          {crew}
          {dismiss}
        </Box>
        {below}
      </Box>
    )
  })

  on('command.run', { command: 'rizz-progress' }, async ($, e) => ({ text: await runProgressCommand($, e.args) }))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const list = await read($, agents)
    const p = activePlan(await read($, plans))
    const u = await read($, usage)
    const pnl = await read($, panel)
    const isMainTurn = await read($, isMainWorking)
    const at = Math.max(await read($, now), await $.clock.now())
    const startedAt = p?.startedAt ?? ((await read($, sessionStartedAt)) || at)

    // Newest first; a subagent under the agent that started it.
    const live = treeOrder(list.filter(isLive).reverse())
    // Its turn is over, and a shell or other background work it left behind may yet wake it: neither list is true of it.
    const parked = treeOrder(list.filter(isParked).reverse())
    const ended = treeOrder(list.filter(run => !isLive(run) && !isParked(run)).reverse())
    const eta = p ? etaOf(p, at) : undefined
    const money = moneyText(costDisplay, u, list)
    const tiles = [
      [costDisplay === 'rateLimit' && u.rateLimits.length ? 'Rate limits' : 'Cost', money || '—'],
      ['Agents', `${live.length} live / ${list.length}`],
      ['Time', fmtClock(at - startedAt)],
      ['ETA', eta !== undefined && p ? fmtPlanEta(p, eta) : p?.isFinished ? 'done' : '—'],
    ] as const
    const title = p ? p.title : 'This session'
    const state = p ? planState(p, list) : undefined
    // Theme keys, so each reads on the person's theme: green done, amber waiting on them, blue under way, red failed.
    const stateText = state ? (
      <Text>
        <Text color={state.tone === 'success' ? 'success' : state.tone === 'warning' ? 'warning' : 'suggestion'} weight="semibold">
          {state.word}
        </Text>
        {state.failed > 0 && <Text color="error" weight="semibold">{` · ${state.failed} failed`}</Text>}
      </Text>
    ) : null

    const rowOf = ({ run, depth }: TreeRow): AgentRowText => {
      const ratio = stepRatio(run)
      return {
        title: run.description || run.type,
        costume: run.costume,
        costumeName: run.costume === 'plain' ? run.type : COSTUME_NAME[run.costume],
        meta: runMeta(run),
        steps: runSteps(run),
        stats: runStats(run, at),
        status: run.status,
        ratio: ratio ?? ctxPercent(run) / 100,
        isStepBar: ratio !== undefined,
        isLive: isLive(run),
        isDim: !isLive(run),
        isFailed: run.status === 'failed',
        depth,
      }
    }
    // The agents' share as their count and estimated cost. Their token sum is no use here: every request resends
    // the agent's whole conversation, so it runs far past any context window.
    const totals = agentTotals(list)
    const agentsShare = list.length
      ? `${list.length} ${list.length === 1 ? 'agent' : 'agents'}${totals.agentCostUsd !== undefined ? ` ≈${fmtCost(totals.agentCostUsd)}${totals.isCostPartial ? '+' : ''}` : ''}`
      : undefined
    const main: AgentRowText = {
      title: 'Main session',
      costume: 'maestro',
      costumeName: 'maestro',
      meta: [u.model ? modelName(u.model) : undefined, u.effort].filter(Boolean).join(' · ') || 'model not seen yet',
      steps: '',
      stats: [u.contextPercent !== undefined ? `ctx ${Math.round(u.contextPercent)}%` : undefined, u.contextTokens !== undefined ? fmtTokens(u.contextTokens) : undefined, agentsShare]
        .filter(Boolean)
        .join(' · '),
      status: 'none',
      ratio: (u.contextPercent ?? 0) / 100,
      isStepBar: false,
      // The maestro moves while the main session's own turn runs, and while any of its agents work.
      isLive: isMainTurn || live.length > 0,
      isDim: false,
      isFailed: false,
      depth: 0,
    }

    // ↗ opens the agent's transcript in the main view. Workflow agents are filed under their run, not the tasks
    // list, so the main view cannot show them; the editor has no main view to switch; and a host that refuses
    // once loses the buttons for the session.
    const canView = e.surface !== 'vscode' && !pnl.isViewRefused
    const viewButton = (run: AgentRun) =>
      run.workflowRunId || !canView ? null : (
        <Button
          key={`view-${run.id}`}
          label="↗"
          plain
          onPress={async () => {
            const shown = await $.ui.view({ agentId: run.id })
            if (!('deny' in shown && shown.deny)) return
            await update($, panel, prev => ({ ...prev, isViewRefused: true }))
            $.ui.toast(`This view can't open agent transcripts (${shown.deny}), so the ↗ buttons are hidden.`)
          }}
        />
      )
    // A heading like `Running · n`, with a quiet Hide/Show beside it: a desktop draws every Button as its own
    // chip, so the count stays words and only the switch is a button.
    const toggleDone = (
      <Box key="rizz-done-head" flexDirection="row" alignItems="center" gap={1}>
        <Text dimColor>Finished · {ended.length}</Text>
        <Button
          key="rizz-done"
          label={pnl.isDoneCollapsed ? 'Show' : 'Hide'}
          variant="secondary"
          dimColor
          onPress={() => update($, panel, prev => ({ ...prev, isDoneCollapsed: !prev.isDoneCollapsed }))}
        />
      </Box>
    )
    const planHead = p ? `Plan · ${progressOf(p).done}/${p.items.length}${p.isOpenEnded ? ' so far' : ''}${p.phases?.length ? ` · ${p.phases.join(' → ')}` : ''}` : ''
    const isEmpty = list.length === 0 && !p

    // Desktop, VS Code and mobile all draw Svg; the terminal's table carries one that draws nothing.
    if (e.surface !== 'terminal' && 'Svg' in ui) {
      const { Svg } = ui
      const W = Math.max(240, Math.min(900, (e.props.bodyColumns || 40) * 8 - 8))
      const rowCrab = crabSize(1.1)
      const itemCrab = crabSize(0.6)
      // Every word is the host's Text, so it follows the panel's theme; the Svgs hold crabs, bars and marks.
      const agentRow = (row: AgentRowText, key: string, view: ReturnType<typeof viewButton>) => {
        const color = COSTUME_COLOR[row.costume]
        const meterW = Math.max(60, W - rowCrab.w - row.depth * 16 - 24)
        return (
          <Box key={key} flexDirection="row" alignItems="flex-start" gap={1} marginBottom={1}>
            {row.depth > 0 && <Text dimColor>{`${'  '.repeat(row.depth - 1)}↳`}</Text>}
            <Svg source={crabSvg(row.costume, 1.1, { dim: row.isDim, isWalking: row.isLive })} alt={row.costumeName} width={rowCrab.w} height={rowCrab.h} />
            <Box flexDirection="column" flexGrow={1} flexShrink={1}>
              <Box flexDirection="row" alignItems="center" gap={1}>
                <Text weight="semibold" wrap="truncate-end" dimColor={row.isDim}>
                  {row.title}
                </Text>
                {row.status !== 'none' && <Svg source={markSvg(row.status, color)} alt={row.status} width={MARK} height={MARK} />}
                {view}
              </Box>
              <Text size="footnote" wrap="truncate-end">
                <Text color={color}>{row.costumeName}</Text>
                <Text color={row.isFailed ? FAIL : undefined} dimColor={!row.isFailed}>
                  {' · '}
                  {row.meta}
                </Text>
              </Text>
              <Svg source={meterSvg(meterW, row.ratio, row.isStepBar ? color : '#8a8a8a')} alt="" width={meterW} height={METER_H} />
              <Text size="footnote" dimColor tabular wrap="truncate-end">
                {row.steps ? `${row.steps} · ` : ''}
                {row.stats}
              </Text>
            </Box>
          </Box>
        )
      }
      const runRow = (row: TreeRow) => agentRow(rowOf(row), row.run.id, viewButton(row.run))
      return (
        <Box flexDirection="column">
          <Box flexDirection="row" alignItems="center" gap={1}>
            <Text size="heading" weight="semibold" wrap="truncate-end">
              {title}
            </Text>
            {stateText}
          </Box>
          <Box flexDirection="row" flexWrap="wrap" gap={1} marginBottom={1}>
            {tiles.map(([label, value]) => (
              <Box key={`tile-${label}`} flexDirection="column" borderStyle="round" borderDimColor paddingX={1}>
                <Text size="caption" dimColor>
                  {label}
                </Text>
                <Text weight="semibold" tabular>
                  {value}
                </Text>
              </Box>
            ))}
          </Box>
          {agentRow(main, 'main', null)}
          {p && <Text dimColor>{planHead}</Text>}
          {p && (
            <Box flexDirection="column" marginBottom={1}>
              {p.items.map((item, i) => {
                const run = itemRun(p, i, list)
                const isDone = item.status === 'completed'
                const mark = itemMark(item.status, at)
                return (
                  <Box key={`item-${item.id}`} flexDirection="row" alignItems="center" gap={1}>
                    <Text color={mark.color} dimColor={mark.isDim}>
                      {mark.glyph}
                    </Text>
                    {run ? (
                      <Svg source={crabSvg(run.costume, 0.6, { dim: !isLive(run), isWalking: isLive(run) })} alt={COSTUME_NAME[run.costume]} width={itemCrab.w} height={itemCrab.h} />
                    ) : null}
                    <Text wrap="truncate-end" dimColor={item.status === 'pending' || isDone} strikethrough={isDone}>
                      {i + 1}. {item.title}
                    </Text>
                  </Box>
                )
              })}
            </Box>
          )}
          {live.length > 0 && <Text dimColor>Running · {live.length}</Text>}
          {live.map(runRow)}
          {parked.length > 0 && <Text dimColor>Waiting on background work · {parked.length}</Text>}
          {parked.map(runRow)}
          {ended.length > 0 && toggleDone}
          {!pnl.isDoneCollapsed && ended.map(runRow)}
          {isEmpty && <Text dimColor>No plan or agents yet.</Text>}
        </Box>
      )
    }

    // Terminal: the same content in text rows.
    const cols = Math.max(24, e.props.bodyColumns || 40)
    const barW = Math.max(6, Math.min(20, cols - 36))
    const textRow = (row: AgentRowText, key: string, glyphColor: string, view: ReturnType<typeof viewButton>) => {
      const indent = '  '.repeat(row.depth)
      return (
        <Box key={key} flexDirection="column" marginBottom={1}>
          <Box flexDirection="row" gap={1}>
            <Text>{indent}</Text>
            <Text color={COSTUME_COLOR[row.costume]}>▣</Text>
            <Text bold wrap="truncate-end">
              {row.title}
            </Text>
            {row.status !== 'none' && <Text color={glyphColor}>{STATUS_GLYPH[row.status as keyof typeof STATUS_GLYPH] ?? ''}</Text>}
            {view}
          </Box>
          <Text dimColor wrap="truncate-end">
            {indent}  {row.costumeName} · {row.meta}
          </Text>
          <Text wrap="truncate-end">
            {indent}  {row.isStepBar ? <Text color={COSTUME_COLOR[row.costume]}>{textBar(row.ratio, row.ratio, barW)}</Text> : <Text dimColor>{textBar(row.ratio, row.ratio, barW)}</Text>}
            <Text dimColor>
              {' '}
              {row.steps ? `${row.steps} · ` : ''}
              {row.stats}
            </Text>
          </Text>
        </Box>
      )
    }
    const agentText = (row: TreeRow) =>
      textRow(rowOf(row), row.run.id, row.run.status === 'failed' ? 'red' : row.run.status === 'done' ? 'green' : COSTUME_COLOR[row.run.costume], viewButton(row.run))

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={1}>
          <Text bold wrap="truncate-end">
            {title}
          </Text>
          {stateText}
        </Box>
        <Text dimColor wrap="truncate-end">
          {tiles.map(([k, v]) => `${k} ${v}`).join(' · ')}
        </Text>
        <Box marginTop={1} flexDirection="column">
          {textRow(main, 'main', COSTUME_COLOR.maestro, null)}
          {p && <Text dimColor>{planHead}</Text>}
          {p && (
            <Box flexDirection="column" marginBottom={1}>
              {p.items.map((item, i) => {
                const run = itemRun(p, i, list)
                const mark = itemMark(item.status, at)
                return (
                  <Text key={`item-${item.id}`} wrap="truncate-end">
                    <Text color={mark.color} dimColor={mark.isDim}>
                      {mark.glyph}
                    </Text>{' '}
                    {i + 1}. {item.title}
                    {run ? <Text color={COSTUME_COLOR[run.costume]}> ▣</Text> : null}
                  </Text>
                )
              })}
            </Box>
          )}
          {live.length > 0 && <Text dimColor>Running · {live.length}</Text>}
          {live.map(agentText)}
          {parked.length > 0 && <Text dimColor>Waiting on background work · {parked.length}</Text>}
          {parked.map(agentText)}
          {ended.length > 0 && toggleDone}
          {!pnl.isDoneCollapsed && ended.map(agentText)}
          {isEmpty && <Text dimColor>No plan or agents yet.</Text>}
        </Box>
      </Box>
    )
  })
}
