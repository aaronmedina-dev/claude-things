import type { Bin, Idea } from '../types'

export const BINS: readonly Bin[] = ['list', 'done', 'archived', 'trash']

export const BIN_LABEL: Record<Bin, string> = {
  list: 'List',
  done: 'Done',
  archived: 'Archived',
  trash: 'Trash',
}

export function parseIdeas(text: string): Idea[] {
  try {
    const value: unknown = JSON.parse(text)
    if (!Array.isArray(value)) return []
    return value.flatMap(entry => {
      if (typeof entry !== 'object' || entry === null) return []
      const { id, text, body, bin, createdAt, updatedAt } = entry as Record<string, unknown>
      if (typeof id !== 'string' || typeof text !== 'string') return []
      const created = typeof createdAt === 'number' ? createdAt : 0
      return [
        {
          id,
          text,
          body: typeof body === 'string' ? body : '',
          bin: BINS.includes(bin as Bin) ? (bin as Bin) : 'list',
          createdAt: created,
          updatedAt: typeof updatedAt === 'number' ? updatedAt : created,
        },
      ]
    })
  } catch {
    return []
  }
}

export function splitIdea(input: string): { title: string; body: string } {
  const cut = input.indexOf('|')
  if (cut === -1) return { title: input.trim(), body: '' }
  return { title: input.slice(0, cut).trim(), body: input.slice(cut + 1).trim() }
}

export function addIdea(ideas: readonly Idea[], text: string, now: number, id: string, body = ''): Idea[] {
  const title = text.trim()
  if (title === '') return [...ideas]
  return [...ideas, { id, text: title, body: body.trim(), bin: 'list', createdAt: now, updatedAt: now }]
}

export type IdeaChange = { text?: string; body?: string }

export function editIdea(ideas: readonly Idea[], id: string, change: IdeaChange, now: number): Idea[] {
  return ideas.map(idea => {
    if (idea.id !== id) return idea
    const title = change.text?.trim()
    const text = title === undefined || title === '' ? idea.text : title
    const body = change.body === undefined ? idea.body : change.body.trim()
    return text === idea.text && body === idea.body ? idea : { ...idea, text, body, updatedAt: now }
  })
}

export function moveToBin(ideas: readonly Idea[], id: string, bin: Bin, now: number): Idea[] {
  const idea = ideas.find(one => one.id === id)
  if (idea === undefined || idea.bin === bin) return [...ideas]
  const moved: Idea = { ...idea, bin, updatedAt: now }
  return [...ideas.filter(one => one.id !== id), moved]
}

export function shiftInBin(ideas: readonly Idea[], id: string, step: -1 | 1, now: number): Idea[] {
  const idea = ideas.find(one => one.id === id)
  if (idea === undefined) return [...ideas]
  const sameBin = ideas.filter(one => one.bin === idea.bin)
  const from = sameBin.findIndex(one => one.id === id)
  const to = from + step
  if (to < 0 || to >= sameBin.length) return [...ideas]

  const reordered = [...sameBin]
  reordered.splice(from, 1)
  reordered.splice(to, 0, { ...idea, updatedAt: now })
  const queue = [...reordered]
  return ideas.map(one => (one.bin === idea.bin ? (queue.shift() as Idea) : one))
}

export function deleteForever(ideas: readonly Idea[], id: string): Idea[] {
  return ideas.filter(one => one.id !== id)
}

export function inBin(ideas: readonly Idea[], bin: Bin): Idea[] {
  return ideas.filter(idea => idea.bin === bin)
}

export function countBins(ideas: readonly Idea[]): Record<Bin, number> {
  const counts: Record<Bin, number> = { list: 0, done: 0, archived: 0, trash: 0 }
  for (const idea of ideas) counts[idea.bin] += 1
  return counts
}

export const BIN_ICON: Record<Bin, string> = {
  list: '✦',
  done: '✔',
  archived: '▣',
  trash: '✗',
}

export const QUEUE_COLOR = '#FFD54F'
export const DONE_COLOR = '#69F0AE'

export const BIN_COLOR: Record<Bin, string> = {
  list: QUEUE_COLOR,
  done: DONE_COLOR,
  archived: '#90A4AE',
  trash: '#EF9A9A',
}

const LABEL_COLUMNS = 11

export function barWidth(bodyColumns: number): number {
  const room = bodyColumns - 2 - LABEL_COLUMNS
  return Math.max(8, Math.min(60, room))
}

export type ProgressBar = { done: string; queue: string; empty: string; percentDone: number }

export function progressBar(queued: number, done: number, width = 20): ProgressBar {
  const total = queued + done
  if (total === 0) return { done: '', queue: '', empty: '░'.repeat(width), percentDone: 0 }
  const doneCells = Math.round((done / total) * width)
  return {
    done: '█'.repeat(doneCells),
    queue: '█'.repeat(width - doneCells),
    empty: '',
    percentDone: Math.round((done / total) * 100),
  }
}

export function relativeTime(ms: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - ms) / 1000))
  if (seconds < 45) return 'just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${Math.max(1, minutes)}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d ago`
  return formatStamp(ms)
}

const MONTHS =['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function formatStamp(ms: number): string {
  const d = new Date(ms)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()} ${hh}:${mm}`
}
