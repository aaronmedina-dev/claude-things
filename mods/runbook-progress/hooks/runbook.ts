// Reading a runbook: its title, the Run status table, the `### <step>` heading each step
// starts at and the `##` phase it sits in, and the Issues log. The table is the run's source of truth;
// this only reads it.

import type { Followed, Phase, Report, Runbook, Step, StepStatus } from '../types'

const plain = (s: string): string =>
  s
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()

export function statusOf(cell: string): StepStatus {
  const s = plain(cell).toLowerCase().replace(/[_-]/g, ' ')
  if (/^(done|complete|completed)\b/.test(s)) return 'done'
  if (/^(in progress|running|ongoing)\b/.test(s)) return 'in progress'
  if (/^blocked\b/.test(s)) return 'blocked'
  if (/^skipped\b/.test(s)) return 'skipped'
  if (/^failed\b/.test(s)) return 'failed'
  return 'pending'
}

const cellsOf = (line: string): string[] | undefined => {
  const t = line.trim()
  if (!t.startsWith('|')) return undefined
  return t
    .replace(/^\|/, '')
    .replace(/\|\s*$/, '')
    .split('|')
    .map(cell => cell.trim())
}

const isDivider = (cells: readonly string[]): boolean => cells.every(cell => /^:?-{2,}:?$/.test(cell))

type Table = { header: string[]; rows: { cells: string[]; line: number }[] }

// The first table from line index `from` up to `until` whose header names every column in `need`.
function tableIn(lines: readonly string[], from: number, until: number, need: readonly string[]): Table | undefined {
  for (let i = from; i < until; i += 1) {
    const header = cellsOf(lines[i] ?? '')?.map(cell => plain(cell).toLowerCase())
    if (!header || !need.every(name => header.includes(name))) continue
    const rows: Table['rows'] = []
    for (let j = i + 1; j < until; j += 1) {
      const cells = cellsOf(lines[j] ?? '')
      if (!cells) break
      if (!isDivider(cells)) rows.push({ cells, line: j + 1 })
    }
    return { header, rows }
  }
  return undefined
}

// A row's cells by the header's names; a cell with a `|` inside it spills into the last column.
const columns = (table: Table, cells: readonly string[]) => {
  const at = (name: string) => table.header.indexOf(name)
  return (name: string): string => {
    const i = at(name)
    if (i < 0) return ''
    return i === table.header.length - 1 ? cells.slice(i).join(' | ') : (cells[i] ?? '')
  }
}

const headingAt = (line: string, level: number): string | undefined => {
  const match = new RegExp(`^#{${level}}\\s+(?!#)(.+?)\\s*#*\\s*$`).exec(line)
  return match?.[1]
}

// The step a `### 2.2 Merge ...` heading names: its first word, without a trailing `.` or `:`.
const stepIdOf = (heading: string): string => (heading.split(/\s+/)[0] ?? '').replace(/[.:]$/, '')

export function parseRunbook(text: string): Runbook {
  const lines = text.split('\n')
  const titleLine = lines.find(line => headingAt(line, 1) !== undefined)
  const title =
    plain(headingAt(titleLine ?? '', 1) ?? 'Runbook')
      .replace(/^runbook:\s*/i, '')
      .replace(/\s+runbook$/i, '') || 'Runbook'

  // Where each `##` and `###` heading is, outside fenced code (a block's `# comment` is no heading).
  const sections: { title: string; index: number }[] = []
  const stepLines = new Map<string, number>()
  let isFenced = false
  lines.forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) isFenced = !isFenced
    if (isFenced) return
    const section = headingAt(line, 2)
    if (section !== undefined) sections.push({ title: plain(section), index })
    const step = headingAt(line, 3)
    if (step !== undefined) {
      const id = stepIdOf(plain(step))
      if (id !== '' && !stepLines.has(id)) stepLines.set(id, index + 1)
    }
  })

  const statusIndex = sections.findIndex(section => /^run status\b/i.test(section.title))
  const statusStart = statusIndex < 0 ? 0 : (sections[statusIndex]?.index ?? 0)
  const statusEnd = statusIndex < 0 ? lines.length : (sections[statusIndex + 1]?.index ?? lines.length)
  const table = tableIn(lines, statusStart, statusEnd, ['step', 'status'])

  const steps: Step[] = (table?.rows ?? [])
    .map(row => {
      const cell = columns(table as Table, row.cells)
      const id = plain(cell('step'))
      const line = stepLines.get(id)
      return { id, what: plain(cell('what')) || id, status: statusOf(cell('status')), when: plain(cell('when')), ...(line !== undefined ? { line } : {}) }
    })
    .filter(step => step.id !== '')

  const summaryLine = lines
    .slice(statusStart + 1, statusEnd)
    .find(line => !line.trim().startsWith('|') && /current step|progress:|\bcomplete\b/i.test(line) && !/^status values/i.test(plain(line)))

  // The phase of a step is the `##` heading above its `###` heading.
  const phases: Phase[] = []
  steps.forEach((step, i) => {
    const above = step.line === undefined ? undefined : [...sections].reverse().find(section => section.index < (step.line as number) - 1)
    const title = above === undefined || /^run status\b/i.test(above.title) ? 'Other steps' : above.title.replace(/\s*\([^)]*\)\s*$/, '')
    let phase = phases.find(one => one.title === title)
    if (phase === undefined) {
      phase = { title, steps: [], ...(above !== undefined ? { line: above.index + 1 } : {}) }
      phases.push(phase)
    }
    phase.steps.push(i)
  })

  const issuesIndex = lines.findIndex(line => /^#{2,3}\s+issues log\b/i.test(line))
  const issues = issuesIndex < 0 ? undefined : tableIn(lines, issuesIndex, lines.length, ['issue', 'status'])
  const openIssues = (issues?.rows ?? []).filter(row => {
    const status = plain(columns(issues as Table, row.cells)('status')).toLowerCase()
    return status !== '' && !/^(resolved|closed|done|fixed|n\/a)\b/.test(status)
  }).length

  return {
    title,
    steps,
    phases,
    summary: summaryLine === undefined ? '' : plain(summaryLine),
    openIssues,
    ...(statusIndex >= 0 ? { statusLine: statusStart + 1 } : {}),
    ...(issuesIndex >= 0 ? { issuesLine: issuesIndex + 1 } : {}),
  }
}

export type Counts = { done: number; total: number; running: number; trouble: number }

// Skipped steps count as done: the run moved past them on purpose.
export function countsOf(steps: readonly Step[]): Counts {
  return {
    done: steps.filter(step => step.status === 'done' || step.status === 'skipped').length,
    total: steps.length,
    running: steps.filter(step => step.status === 'in progress').length,
    trouble: steps.filter(step => step.status === 'blocked' || step.status === 'failed').length,
  }
}

export type PhaseState = 'done' | 'running' | 'trouble' | 'pending'

export function phaseState(runbook: Runbook, phase: Phase): PhaseState {
  const steps = phase.steps.map(i => runbook.steps[i]).filter((step): step is Step => step !== undefined)
  const counts = countsOf(steps)
  if (counts.trouble > 0) return 'trouble'
  if (counts.running > 0) return 'running'
  if (counts.done === counts.total) return 'done'
  return counts.done > 0 ? 'running' : 'pending'
}

// A When cell as local time (`2026-11-16 22:10 ACDT`: the runbook's zone is the operator's own).
export function whenMs(when: string): number | undefined {
  const match = /(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(when)
  if (!match) return undefined
  const [, y, mo, d, h, mi] = match.map(Number)
  const at = new Date(y as number, (mo as number) - 1, d as number, h as number, mi as number).getTime()
  return Number.isFinite(at) ? at : undefined
}

export function runningSince(step: Step, followed: Pick<Followed, 'seenRunning'>): number | undefined {
  return whenMs(step.when) ?? followed.seenRunning[step.id]
}

export function fmtAge(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

// What Claude reported, as the step bar reads it: a figure when it gave one, its note beside it.
export function reportText(report: Report | undefined): string | undefined {
  if (report === undefined) return undefined
  const figure = report.total !== undefined && report.total > 0 ? `${report.done ?? 0} of ${report.total}` : undefined
  const parts = [figure, report.note].filter((part): part is string => part !== undefined && part !== '')
  return parts.length === 0 ? undefined : parts.join(' · ')
}

export function resolvePath(path: string, cwd: string, home: string | undefined): string {
  const expanded = path.startsWith('~/') && home !== undefined ? `${home}${path.slice(1)}` : path
  if (expanded.startsWith('/')) return expanded
  const parts = `${cwd}/${expanded}`.split('/')
  const out: string[] = []
  for (const part of parts) {
    if (part === '' || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return `/${out.join('/')}`
}

// VS Code's own link: the file at a line, focused in a window that has it, else a new one.
export const vscodeUrl = (path: string, line: number | undefined): string => `vscode://file${encodeURI(path)}:${line ?? 1}`

// The steps that changed into trouble, or the run that finished, between two reads: what the pane announces.
export function newsOf(before: Runbook, after: Runbook): string[] {
  const news: string[] = []
  for (const step of after.steps) {
    const was = before.steps.find(one => one.id === step.id)?.status
    if (was !== step.status && (step.status === 'blocked' || step.status === 'failed')) news.push(`Step ${step.id} ${step.status}: ${step.what}`)
  }
  const isDone = (runbook: Runbook) => runbook.steps.length > 0 && countsOf(runbook.steps).done === runbook.steps.length
  if (!isDone(before) && isDone(after)) news.push(`${after.title}: all ${after.steps.length} steps done`)
  return news
}
