import { expect, mock, test } from 'claude-code/testing'

// The session sits in /work; no folder exists, as when the command makes its own worktree.
test('a commit into a folder that does not exist yet is refused with a way forward, never scanned', async ($, on) => {
  mock.env(on, { HOME: '/home/me' })
  on('session.cwd', () => ({ value: '/work' }))
  on('fs.exists', () => ({ value: false }))
  let spawned = 0
  on('process.run', () => {
    spawned += 1
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  const result = await $.tool.call({ tool: 'Bash', command: 'git worktree add ../wt && cd ../wt && git commit -m "Add it"' })
  expect(result.deny).toContain('(/work/../wt) does not exist yet')
  expect(result.deny).toContain('run that part first as its own command')
  expect(spawned).toBe(0)
})
