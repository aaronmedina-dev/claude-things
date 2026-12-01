import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import type { MonitoredSession, PendingCalls, StatusFooter, ViewerHeader, ViewerState } from '../types'
import { applyTranscriptLines, pendingCalls } from './lib'

const PANE = {
  component: 'Pane',
  requestId: 'session-monitor',
  props: {
    title: 'Sessions',
    isFocused: true,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
  viewport: { columns: 200, rows: 40, isFullscreen: true },
} as const

test('the sessions pane draws its counts and remote approve toggle on every surface', { options: { remoteApprove: true } }, async $ => {
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'session-monitor', surface, ...PANE })
    expect((await ui.find({ type: 'Text', text: /need you/ }))?.text).toContain('need you')
    expect(await ui.find({ key: 'remote-approve' })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /subagents working/ }))?.text).toBe('◆ 0 subagents working')
    expect((await ui.find({ type: 'Text', text: /shells/ }))?.text).toBe('no rate-limit reading yet · 0 shells')
    await ui.unmount()
  }
})

const session = (pid: number, cwd: string, phase: MonitoredSession['phase'], extra: Partial<MonitoredSession>): MonitoredSession => ({
  pid,
  sessionId: `s-${pid}`,
  cwd,
  name: `Session ${pid}`,
  phase,
  since: 1_000,
  startedAt: 1_000,
  isSelf: false,
  agentCount: 0,
  tasks: [],
  agents: [],
  workflows: [],
  ...extra,
})

const SEEDED: MonitoredSession[] = [
  session(1, '/r/app', 'working', {
    model: 'opus-5.5',
    modelSource: 'report',
    repo: { key: '/r/app/.git', label: 'app', worktreePath: '/r/app', gitDir: '/r/app/.git', isPrimary: true, branch: 'main' },
  }),
  session(2, '/r/app-wt/orca', 'waiting', {
    model: 'sonnet-4.6',
    modelSource: 'transcript',
    repo: {
      key: '/r/app/.git',
      label: 'app',
      worktreePath: '/r/app-wt/orca',
      gitDir: '/r/app/.git/worktrees/orca',
      isPrimary: false,
      branch: 'feat/orca-tree',
    },
  }),
  session(3, '/tmp/scratch', 'done', { repo: null }),
]

test('the sessions pane draws the repository, worktree and session tree on every surface', async ($, on) => {
  // The kit answers state beneath this hook; the seeded list stands in for what a poll found.
  on('state.get', (_$, e, next) =>
    e.plugin === 'session-monitor' && e.key === 'sessions' ? { value: { value: SEEDED, version: 1 } } : next(e),
  )
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'session-monitor', surface, ...PANE })
    expect((await ui.find({ type: 'Text', text: /\[primary\]/ }))?.text).toContain('[primary]')
    expect((await ui.find({ type: 'Text', text: /⑂ orca/ }))?.text).toContain('⑂ orca')
    expect((await ui.find({ type: 'Text', text: /feat\/orca-tree/ }))?.text).toContain('feat/orca-tree')
    expect((await ui.find({ type: 'Text', text: /opus-5\.5/ }))?.text).toContain('opus-5.5')
    expect((await ui.find({ type: 'Text', text: /not a git repo/ }))?.text).toContain('(not a git repo)')
    expect(await ui.find({ key: 'session-btn-s-2' })).toBeDefined()
    await ui.unmount()
  }
})

test('the sessions pane ends with the rate limits, context, shells and ports on every surface', async ($, on) => {
  const now = Date.now()
  const FOOTER: StatusFooter = {
    limits: [
      { kind: 'five_hour', percentUsed: 42, resetsAt: new Date(now + 3 * 3_600_000).toISOString(), measuredAt: now - 12_000 },
      { kind: 'seven_day', percentUsed: 96, measuredAt: now - 5_000 },
    ],
    contextPercent: 31,
    shells: 4,
    ports: 3,
  }
  on('state.get', (_$, e, next) =>
    e.plugin === 'session-monitor' && e.key === 'footer' ? { value: { value: FOOTER, version: 1 } } : next(e),
  )
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'session-monitor', surface, ...PANE })
    expect((await ui.find({ type: 'Text', text: /shells/ }))?.text).toMatch(
      /^5h 42% ↺(2h59m|3h) · 7d 96% · ctx 31% · 4 shells · 3 ports$/,
    )
    expect((await ui.find({ type: 'Text', text: /^as of / }))?.text).toMatch(/^as of 1\ds ago$/)
    await ui.unmount()
  }
})

const VIEWER: ViewerState = {
  sessionId: 's-2',
  path: '/h/.claude/projects/-r-app/s-2.jsonl',
  offset: 4096,
  rows: [
    { kind: 'prompt', key: 'u-1:0', text: 'Group the sidebar by repo and worktree' },
    { kind: 'thinking', key: 'a-1:0', text: 'Look at the grouping first.' },
    { kind: 'tool', key: 'a-2:0', toolUseId: 't1', tool: 'Edit', label: 'Edited lib.ts', status: 'done', added: 38, removed: 12, diff: '@@ -1,1 +1,1 @@\n-a\n+b' },
    { kind: 'tool', key: 'a-3:0', toolUseId: 't2', tool: 'Bash', label: 'Ran pnpm build', status: 'error', detail: 'Exit code 1' },
    { kind: 'text', key: 'a-4:0', text: 'Replaced **groupByProject**; tests pass.' },
    { kind: 'worked', key: 's-1:0', ms: 4000 },
    { kind: 'peer', key: 'u-2:0', from: 'tax-rules', text: 'ACME-412 fixed on branch tax-rules.' },
  ],
  hiddenRows: 3,
  isFollowing: true,
  expanded: {},
  status: 'live',
  header: { name: 'Tree grouping', phase: 'working', model: 'sonnet-4.6', repoLabel: 'app', branch: 'feat/orca-tree', startedAt: 1_000, isSelf: false },
  draftRound: 2,
}

test('a transcript viewer draws its header, rows and message box on every surface', async ($, on) => {
  on('state.get', (_$, e, next) =>
    e.plugin === 'session-monitor' && e.key === 'viewer' && e.id === 'sv-s-2' ? { value: { value: VIEWER, version: 1 } } : next(e),
  )
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'session-monitor', surface, ...PANE, requestId: 'sv-s-2', props: { ...PANE.props, title: 'app · Tree grouping' } })
    expect((await ui.find({ type: 'Text', text: /Tree grouping/ }))?.text).toBe('◐ Tree grouping  app · feat/orca-tree · sonnet-4.6')
    expect((await ui.find({ type: 'Markdown' }))?.text).toBe('Replaced **groupByProject**; tests pass.')
    expect(await ui.find({ key: 'tool-a-2:0' })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /\+38/ }))?.text).toBe('  +38')
    expect((await ui.find({ type: 'Text', text: /Worked for/ }))?.text).toBe('  Worked for 4s')
    expect((await ui.find({ type: 'Text', text: /Message from/ }))?.text).toBe('Message from tax-rules')
    expect((await ui.find({ type: 'Text', text: /earlier rows/ }))?.text).toBe('… 3 earlier rows not shown')
    expect(await ui.find({ key: 'viewer-reply-sv-s-2-2' })).toBeDefined()
    expect(await ui.find({ key: 'viewer-close' })).toBeDefined()
    await ui.unmount()
  }
})

test('a session row offers its transcript viewer', async ($, on) => {
  on('state.get', (_$, e, next) =>
    e.plugin === 'session-monitor' && e.key === 'sessions' ? { value: { value: SEEDED, version: 1 } } : next(e),
  )
  const ui = await $.ui.mount({ plugin: 'session-monitor', surface: 'terminal', ...PANE })
  expect(await ui.find({ key: 'session-view-s-2' })).toBeDefined()
  await ui.unmount()
})

test("a viewer opened beside the docked sessions pane asks for the terminal's width, not the conversation column's", async ($, on) => {
  on('state.get', (_$, e, next) =>
    e.plugin === 'session-monitor' && e.key === 'sessions' ? { value: { value: SEEDED, version: 1 } } : next(e),
  )
  const asked: Record<string, number | undefined> = {}
  on('ui.open', (_$, e) => {
    asked[e.id] = e.columns
    return { value: { isPlaced: true } }
  })
  // What the engine would draw beneath the mod's row of the band.
  on('ui.render', { component: 'AbovePrompt' }, ($$, e) => {
    const { Text } = $$.ui.resolve(e)
    return <Text>stock</Text>
  })
  // The band as a 150-column terminal draws it: across the terminal, then in the 24 columns a full-width dock leaves.
  for (const columns of [150, 24]) {
    const band = await $.ui.mount({
      plugin: 'session-monitor',
      surface: 'terminal',
      component: 'AbovePrompt',
      props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: columns - 5, scroll: { offset: 0, bodyRows: 10 }, view: {} },
      viewport: { columns, rows: 40, isFullscreen: true },
    })
    await band.unmount()
  }
  const ui = await $.ui.mount({ plugin: 'session-monitor', surface: 'terminal', ...PANE })
  await ui.press({ key: 'session-view-s-2' })
  expect(asked['sv-s-2']).toBeGreaterThanOrEqual(150)
  await ui.unmount()
})

test("a viewer draws a failed call whose output carried colour codes and carriage returns", async ($, on) => {
  const line = (fields: object) => JSON.stringify({ isSidechain: false, ...fields })
  const { rows } = applyTranscriptLines([], [
    line({
      type: 'assistant',
      uuid: 'a-1',
      message: { model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm test' } }] },
    }),
    line({
      type: 'user',
      uuid: 'u-1',
      toolUseResult: 'Error: Exit code 1',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: '\x1b[31mFAIL\x1b[0m a.test.ts\r\n\x07done' }] },
    }),
  ])
  const state: ViewerState = { ...VIEWER, rows }
  on('state.get', (_$, e, next) =>
    e.plugin === 'session-monitor' && e.key === 'viewer' && e.id === 'sv-s-2' ? { value: { value: state, version: 1 } } : next(e),
  )
  const ui = await $.ui.mount({ plugin: 'session-monitor', surface: 'terminal', ...PANE, requestId: 'sv-s-2', props: { ...PANE.props, title: 'app · Tree grouping' } })
  expect((await ui.find({ type: 'Text', text: /FAIL/ }))?.text).toBe('    FAIL a.test.ts\ndone')
  await ui.unmount()
})

test('a viewer offers Allow and Deny only while the request is still pending in the shared list', { options: { remoteApprove: true } }, async ($, on) => {
  const request = { requestId: 'r-1', sessionId: 's-2', tool: 'Bash', summary: 'pnpm build', createdAt: 1 }
  const state: ViewerState = { ...VIEWER, request, header: { ...VIEWER.header!, phase: 'waiting' } }
  let pending = [request]
  on('state.get', (_$, e, next) => {
    if (e.plugin === 'session-monitor' && e.key === 'viewer' && e.id === 'sv-s-2') return { value: { value: state, version: 1 } }
    if (e.plugin === 'session-monitor' && e.key === 'requests') return { value: { value: pending, version: 1 } }
    return next(e)
  })
  const mount = () =>
    $.ui.mount({ plugin: 'session-monitor', surface: 'terminal', ...PANE, requestId: 'sv-s-2', props: { ...PANE.props, title: 'app · Tree grouping' } })
  const shown = await mount()
  expect(await shown.find({ key: 'viewer-allow-r-1' })).toBeDefined()
  await shown.unmount()
  // Answered in the Sessions pane: the shared list drops it before the next poll reaches the viewer.
  pending = []
  const answered = await mount()
  expect(await answered.find({ key: 'viewer-allow-r-1' })).toBeUndefined()
  await answered.unmount()
})

test('with remote approve off in /config the pane has no toggle, only a line saying where to turn it on', async $ => {
  const ui = await $.ui.mount({ plugin: 'session-monitor', surface: 'terminal', ...PANE })
  expect(await ui.find({ key: 'remote-approve' })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /^Remote approve is off/ }))?.text).toBe('Remote approve is off in /config (session-monitor.remoteApprove)')
  await ui.unmount()
})

const EDIT_REQUEST = {
  requestId: 'r-9',
  sessionId: 's-2',
  tool: 'Edit',
  summary: '/r/app/icon.svg',
  createdAt: 1,
  input: { file_path: '/r/app/icon.svg', old_string: '<circle r="4"/>', new_string: '<circle r="8"/>' },
}
const EDIT_DIFF = '@@ -1,1 +1,1 @@\n-<circle r="4"/>\n+<circle r="8"/>'

const withEditRequest = (on: On, bypassedAt = 0) => {
  const state: ViewerState = { ...VIEWER, request: EDIT_REQUEST, header: { ...VIEWER.header!, phase: 'waiting' } }
  const waiting = SEEDED.map(one => (one.sessionId === 's-2' ? { ...one, phase: 'waiting' as const } : one))
  on('state.get', (_$, e, next) => {
    if (e.plugin !== 'session-monitor') return next(e)
    if (e.key === 'viewer' && e.id === 'sv-s-2') return { value: { value: state, version: 1 } }
    if (e.key === 'requests') return { value: { value: [EDIT_REQUEST], version: 1 } }
    if (e.key === 'sessions') return { value: { value: waiting, version: 1 } }
    if (e.key === 'selected') return { value: { value: 's-2', version: 1 } }
    if (e.key === 'bypassedAt') return { value: { value: bypassedAt, version: 1 } }
    return next(e)
  })
}

test('a viewer shows an Edit request as its diff above Allow and Deny', { options: { remoteApprove: true } }, async ($, on) => {
  withEditRequest(on)
  const ui = await $.ui.mount({ plugin: 'session-monitor', surface: 'terminal', ...PANE, requestId: 'sv-s-2', props: { ...PANE.props, title: 'app · Tree grouping' } })
  expect((await ui.find({ type: 'Text', text: /^Edit \/r\/app/ }))?.text).toBe('Edit /r/app/icon.svg')
  const code = (await ui.findAll({ type: 'Code' })).find(one => one.props.source === EDIT_DIFF)
  expect(code?.props.format).toBe('diff')
  const drawn = JSON.stringify(await ui.drawn())
  expect(drawn.indexOf('+<circle r=\\"8\\"/>')).toBeGreaterThan(-1)
  expect(drawn.indexOf('+<circle r=\\"8\\"/>')).toBeLessThan(drawn.indexOf('viewer-allow-r-9'))
  expect(await ui.find({ key: 'viewer-deny-r-9' })).toBeDefined()
  await ui.unmount()
})

test('the sessions pane shows the same diff above Allow and Deny in the expanded session', { options: { remoteApprove: true } }, async ($, on) => {
  withEditRequest(on)
  const ui = await $.ui.mount({ plugin: 'session-monitor', surface: 'terminal', ...PANE })
  expect((await ui.findAll({ type: 'Code' })).some(one => one.props.source === EDIT_DIFF)).toBe(true)
  const drawn = JSON.stringify(await ui.drawn())
  expect(drawn.indexOf('preview-r-9')).toBeGreaterThan(-1)
  expect(drawn.indexOf('preview-r-9')).toBeLessThan(drawn.indexOf('allow-r-9'))
  await ui.unmount()
})

test('with remote approve off a request card still shows its preview but sends the person to the session', async ($, on) => {
  withEditRequest(on)
  const ui = await $.ui.mount({ plugin: 'session-monitor', surface: 'terminal', ...PANE, requestId: 'sv-s-2', props: { ...PANE.props, title: 'app · Tree grouping' } })
  expect((await ui.findAll({ type: 'Code' })).some(one => one.props.source === EDIT_DIFF)).toBe(true)
  expect(await ui.find({ key: 'viewer-allow-r-9' })).toBeUndefined()
  expect(await ui.find({ key: 'viewer-deny-r-9' })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /answer it in the session's window/ }))?.text).toBe(
    "Remote approve is off in /config (session-monitor.remoteApprove): answer it in the session's window.",
  )
  await ui.unmount()
})

test('after a recorded bypass a card explains why it offers no Allow', { options: { remoteApprove: true } }, async ($, on) => {
  withEditRequest(on, Date.now() - 5_000)
  const ui = await $.ui.mount({ plugin: 'session-monitor', surface: 'terminal', ...PANE, requestId: 'sv-s-2', props: { ...PANE.props, title: 'app · Tree grouping' } })
  expect(await ui.find({ key: 'viewer-allow-r-9' })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /bypassed: answer it/ }))?.text).toBe("Remote approve is bypassed: answer it in the session's window.")
  expect((await ui.find({ type: 'Text', text: /passed this mod by/ }))?.text).toMatch(/^Another plugin's permission check passed this mod by \ds ago/)
  await ui.unmount()
})

test('a request whose input was clipped warns before Allow', { options: { remoteApprove: true } }, async ($, on) => {
  const request = { ...EDIT_REQUEST, inputTruncated: true }
  const state: ViewerState = { ...VIEWER, request, header: { ...VIEWER.header!, phase: 'waiting' } }
  on('state.get', (_$, e, next) => {
    if (e.plugin === 'session-monitor' && e.key === 'viewer' && e.id === 'sv-s-2') return { value: { value: state, version: 1 } }
    if (e.plugin === 'session-monitor' && e.key === 'requests') return { value: { value: [request], version: 1 } }
    return next(e)
  })
  const ui = await $.ui.mount({ plugin: 'session-monitor', surface: 'terminal', ...PANE, requestId: 'sv-s-2', props: { ...PANE.props, title: 'app · Tree grouping' } })
  expect((await ui.find({ type: 'Text', text: /^Preview truncated/ }))?.text).toBe("Preview truncated - check the session's window before allowing")
  expect(await ui.find({ key: 'viewer-allow-r-9' })).toBeDefined()
  await ui.unmount()
})

// A session waiting on its own permission prompt with remote approve off: no request file, only the
// call its transcript shows running.
const transcriptLine = (fields: object) => JSON.stringify({ isSidechain: false, ...fields })
const callLine = (uuid: string, id: string, name: string, input: object) =>
  transcriptLine({ type: 'assistant', uuid, message: { model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } })
const RUNNING_EDIT = applyTranscriptLines([], [callLine('a-1', 'toolu_e', 'Edit', EDIT_REQUEST.input)]).rows

const withRunningCall = (on: On, rows = RUNNING_EDIT, extra: { header?: Partial<ViewerHeader>; known?: PendingCalls } = {}) => {
  const header: ViewerHeader = { ...VIEWER.header!, phase: 'waiting', waitingFor: 'permission prompt', ...extra.header }
  const state: ViewerState = { ...VIEWER, rows, header }
  const waiting = SEEDED.map(one => (one.sessionId === 's-2' ? { ...one, phase: 'waiting' as const, waitingFor: 'permission prompt' } : one))
  on('state.get', (_$, e, next) => {
    if (e.plugin !== 'session-monitor') return next(e)
    if (e.key === 'viewer' && e.id === 'sv-s-2') return { value: { value: state, version: 1 } }
    if (e.key === 'requests') return { value: { value: [], version: 1 } }
    if (e.key === 'sessions') return { value: { value: waiting, version: 1 } }
    if (e.key === 'selected') return { value: { value: 's-2', version: 1 } }
    if (e.key === 'pendingCalls') return { value: { value: { 's-2': extra.known ?? pendingCalls(rows) }, version: 1 } }
    return next(e)
  })
}

test('with remote approve off a viewer previews the running call a permission prompt is about', async ($, on) => {
  withRunningCall(on)
  const ui = await $.ui.mount({ plugin: 'session-monitor', surface: 'terminal', ...PANE, requestId: 'sv-s-2', props: { ...PANE.props, title: 'app · Tree grouping' } })
  expect((await ui.find({ type: 'Text', text: /^needs you: permission for/ }))?.text).toBe('needs you: permission for')
  expect((await ui.findAll({ type: 'Code' })).find(one => one.props.source === EDIT_DIFF)?.props.format).toBe('diff')
  expect((await ui.find({ type: 'Text', text: /^Answer it in/ }))?.text).toBe('Answer it in its terminal.')
  expect(await ui.find({ type: 'Text', text: /one of these is asking/ })).toBeUndefined()
  const drawn = JSON.stringify(await ui.drawn())
  expect(drawn).not.toMatch(/allow-|deny-|"Allow"|"Deny"/)
  await ui.unmount()
})

test('a viewer shows every call running at once and says one of them is asking', async ($, on) => {
  const rows = applyTranscriptLines([], [
    callLine('a-1', 'toolu_b', 'Bash', { command: 'rm -rf build' }),
    callLine('a-2', 'toolu_e', 'Edit', EDIT_REQUEST.input),
  ]).rows
  withRunningCall(on, rows)
  const ui = await $.ui.mount({ plugin: 'session-monitor', surface: 'terminal', ...PANE, requestId: 'sv-s-2', props: { ...PANE.props, title: 'app · Tree grouping' } })
  expect((await ui.find({ type: 'Text', text: /one of these is asking/ }))?.text).toBe(
    '2 calls are running; one of these is asking (the transcript does not say which).',
  )
  const sources = (await ui.findAll({ type: 'Code' })).map(one => one.props.source)
  expect(sources).toContain('rm -rf build')
  expect(sources).toContain(EDIT_DIFF)
  await ui.unmount()
})

test('with no call running in its main conversation a viewer points to a subagent or a hook', async ($, on) => {
  withRunningCall(on, [])
  const ui = await $.ui.mount({ plugin: 'session-monitor', surface: 'terminal', ...PANE, requestId: 'sv-s-2', props: { ...PANE.props, title: 'app · Tree grouping' } })
  expect((await ui.find({ type: 'Text', text: /subagent or a hook/ }))?.text).toBe(
    'No call in its main conversation is running, so it likely comes from a subagent or a hook: answer it in its terminal.',
  )
  await ui.unmount()
})

test('with remote approve off the expanded session previews its running call and names it in its row', async ($, on) => {
  withRunningCall(on)
  const ui = await $.ui.mount({ plugin: 'session-monitor', surface: 'terminal', ...PANE })
  expect((await ui.findAll({ type: 'Code' })).some(one => one.props.source === EDIT_DIFF)).toBe(true)
  expect((await ui.find({ type: 'Text', text: /^Answer it in/ }))?.text).toBe("Answer it in that session's window (click its name).")
  expect((await ui.find({ type: 'Text', text: /needs you: Edit icon\.svg/ }))?.text).toContain('needs you: Edit icon.svg')
  const drawn = JSON.stringify(await ui.drawn())
  expect(drawn).not.toMatch(/allow-|deny-|"Allow"|"Deny"/)
  await ui.unmount()
})

test('with remote approve enabled but off, the expanded pending call still says r would turn it on', { options: { remoteApprove: true } }, async ($, on) => {
  withRunningCall(on)
  const ui = await $.ui.mount({ plugin: 'session-monitor', surface: 'terminal', ...PANE })
  expect((await ui.find({ type: 'Text', text: /^Answer it in/ }))?.text).toBe(
    "Answer it in that session's window (click its name), or turn on remote approve (r) for permission prompts.",
  )
  await ui.unmount()
})

test('a call that started before the wait is offered only as a maybe', async ($, on) => {
  const rows = applyTranscriptLines([], [
    JSON.stringify({ ...JSON.parse(callLine('a-1', 'toolu_b', 'Bash', { command: 'npm run build' })), timestamp: '2026-11-12T01:00:00.000Z' }),
  ]).rows
  withRunningCall(on, rows, { header: { waitingSince: Date.parse('2026-11-12T01:05:00.000Z') } })
  const ui = await $.ui.mount({ plugin: 'session-monitor', surface: 'terminal', ...PANE, requestId: 'sv-s-2', props: { ...PANE.props, title: 'app · Tree grouping' } })
  expect((await ui.find({ type: 'Text', text: /^needs you: a permission prompt, maybe for/ }))?.text).toBe(
    'needs you: a permission prompt, maybe for',
  )
  expect((await ui.find({ type: 'Text', text: /started before the session began waiting/ }))?.text).toBe(
    'This call started before the session began waiting, so it may be running already and the prompt may come from a subagent or a hook.',
  )
  await ui.unmount()
})

test('a flag that mentions permission is drawn as the flag, not as a permission prompt', async ($, on) => {
  const reason = 'Need permission to force-push to main'
  const state: ViewerState = { ...VIEWER, rows: [], header: { ...VIEWER.header!, phase: 'waiting', waitingFor: reason, isFlagged: true } }
  on('state.get', (_$, e, next) => {
    if (e.plugin !== 'session-monitor') return next(e)
    if (e.key === 'viewer' && e.id === 'sv-s-2') return { value: { value: state, version: 1 } }
    if (e.key === 'pendingCalls') return { value: { value: { 's-2': [] }, version: 1 } }
    return next(e)
  })
  const ui = await $.ui.mount({ plugin: 'session-monitor', surface: 'terminal', ...PANE, requestId: 'sv-s-2', props: { ...PANE.props, title: 'app · Tree grouping' } })
  expect((await ui.find({ type: 'Text', text: /^needs you:/ }))?.text).toBe(`needs you: ${reason} in its terminal`)
  await ui.unmount()
})

test('a read that cut off the asking record says so instead of pointing to a subagent', async ($, on) => {
  withRunningCall(on, RUNNING_EDIT, { known: 'unreadable' })
  const ui = await $.ui.mount({ plugin: 'session-monitor', surface: 'terminal', ...PANE })
  expect((await ui.find({ type: 'Text', text: /too large to read/ }))?.text).toBe(
    "Its last message is too large to read from here, so what it asks cannot be shown: check it in that session's window (click its name).",
  )
  expect(await ui.find({ type: 'Text', text: /subagent or a hook/ })).toBeUndefined()
  await ui.unmount()
})
