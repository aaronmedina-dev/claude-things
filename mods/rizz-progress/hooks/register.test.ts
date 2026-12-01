import { expect, mock, test } from 'claude-code/testing'

const PROGRESS = 'mcp__rizz-progress__progress'

// The plan is the main session's to report: a worker that calls `progress` could otherwise rename it,
// finish it or start it over.
test('a subagent cannot report progress', async ($, on) => {
  mock.clock(on)
  expect(await $.tool.call({ tool: PROGRESS, title: 'Ship it', tasks: ['Parse', 'Wire', 'Test'] } as never)).toMatchObject({ result: 'ok: 0/3' })

  const hijack = await $.tool.call({ tool: PROGRESS, agentId: 'a1', title: 'Hijacked', finished: true } as never)
  expect(hijack).toMatchObject({ result: 'ignored: only the main session reports progress' })

  // Nothing moved: the main session's next report counts on from its own plan.
  expect(await $.tool.call({ tool: PROGRESS, done: [1] } as never)).toMatchObject({ result: 'ok: 1/3' })
  expect(await $.tool.call({ tool: PROGRESS, finished: true } as never)).toMatchObject({ result: 'ok: finished' })
})

test('a call with nothing to plan is ignored', async ($, on) => {
  mock.clock(on)
  expect(await $.tool.call({ tool: PROGRESS, done: [1] } as never)).toMatchObject({ result: 'ignored: no title or tasks given' })
})

// An organization's MCP policy can refuse plugin tools ("allowedMcpServers (managed)"): the command and the
// bar must not go with them.
test('a policy that refuses the tools leaves the command and the bar', { options: { stepReports: true } }, async ($, on) => {
  mock.clock(on)
  const registered: string[] = []
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('tool.register', () => {
    throw new Error('allowedMcpServers (managed): plugins outside policy may not add tools')
  })
  on('command.register', (_$, e) => {
    registered.push(e.name)
    return { value: { command: e.name } } as never
  })
  let prompt = ''
  on('agent.spawn', (_$, e) => {
    prompt = e.prompt
    return { model: 'claude-opus-5-5', agentId: 'a1' }
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true } as never)
  expect(registered).toEqual(['rizz-progress'])
  // No brief to call a step tool the agent does not have.
  await $.agent.spawn({ prompt: 'p', description: 'd', subagentType: 'Explore' } as never)
  expect(prompt).toBe('p')
})
