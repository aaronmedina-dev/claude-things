import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  component: 'Pane',
  requestId: 'commit-guard',
  props: {
    title: 'Commit check',
    isFocused: true,
    bodyColumns: 90,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
  viewport: { columns: 200, rows: 50, isFullscreen: true },
} as const

const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })

// A staged notes file with an email address in it: the commit is held and the pane drawn.
test('a held commit draws the file card, its finding and the decisions on every surface', async ($, on) => {
  mock.env(on, { HOME: '/home/me' })
  on('session.cwd', () => ({ value: '/repo' }))
  on('fs.exists', () => ({ value: true }))
  on('process.run', async (_$, e) => {
    const args = (e as unknown as { argv: string[] }).argv.join(' ')
    // The hold waits in `sleep` child processes: a short real pause keeps the loop from spinning.
    if (args.startsWith('sleep')) await new Promise(resolve => setTimeout(resolve, 5))
    if (args.includes('rev-parse --show-toplevel')) return ran('/repo\n')
    if (args.includes('diff --cached --name-only')) return ran('notes.md\0')
    if (args.includes('show :notes.md')) return ran('# Notes\nWrite to jane.doe@acme-corp.com for access.\n')
    if (args.includes('-U0') && args.includes('notes.md')) return ran('@@ -0,0 +1,2 @@\n+# Notes\n+Write to jane.doe@acme-corp.com for access.\n')
    return ran('')
  })
  const toasts: string[] = []
  on('ui.toast', (_$, e) => {
    toasts.push(String((e as unknown as { text: string }).text))
    return { value: undefined } as never
  })
  on('tool.call', () => ({ result: 'ran' }) as never)
  const open: string[] = []
  on('ui.open', (_$, e) => {
    open.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('ui.close', (_$, e) => {
    open.splice(open.indexOf(e.id), 1)
    return { value: undefined } as never
  })
  on('ui.panes', () => ({ value: open.map(id => ({ id })) }) as never)

  const held = $.tool.call({ tool: 'Bash', command: 'cd /repo && git commit -m "Add the notes"' })
  for (let i = 0; i < 50 && open.length === 0; i += 1) await new Promise(resolve => setTimeout(resolve, 5))
  expect({ open, toasts }).toEqual({ open: ['commit-guard'], toasts: [] })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'commit-guard', surface, ...PANE })
    expect(await ui.find({ type: 'Text', text: /notes\.md|needs a decision/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /jane\.doe@acme-corp\.com/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /0 of 1 decided/ })).toBeDefined()
    await ui.unmount()
  }

  // Closing the pane cancels the hold, and the commit is refused with what was decided so far.
  open.splice(0)
  const result = await held
  expect(result.deny).toContain('commit')
})
