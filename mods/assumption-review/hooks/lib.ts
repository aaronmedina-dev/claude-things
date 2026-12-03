import type { Assumption } from '../types'

const MAX_ITEMS = 8
const MAX_ANSWER_CHARS = 6000

export function reviewPrompt(answer: string): string {
  const trimmed =
    answer.length > MAX_ANSWER_CHARS ? `${answer.slice(0, MAX_ANSWER_CHARS)}\n[answer cut for length]` : answer
  return [
    'Do not continue the task and do not call any tools.',
    'Look back over the task you just finished (your final answer is below) and list every assumption you made',
    'that the user did not state or confirm: about requirements, scope, intent, environment, data, file locations,',
    'or defaults you chose. Include only assumptions that would have changed what you did had they been different.',
    `Write each as one plain sentence starting with what you assumed. At most ${MAX_ITEMS}.`,
    'Reply with ONLY a JSON array of strings, and [] if you made none.',
    '',
    '<final_answer>',
    trimmed,
    '</final_answer>',
  ].join('\n')
}

export function parseAssumptions(reply: string): string[] {
  const start = reply.indexOf('[')
  const end = reply.lastIndexOf(']')
  if (start === -1 || end <= start) return []
  try {
    const value: unknown = JSON.parse(reply.slice(start, end + 1))
    if (!Array.isArray(value)) return []
    const seen = new Set<string>()
    const items: string[] = []
    for (const entry of value) {
      if (typeof entry !== 'string') continue
      const text = entry.replace(/\s+/g, ' ').trim()
      if (text === '' || seen.has(text)) continue
      seen.add(text)
      items.push(text)
    }
    return items.slice(0, MAX_ITEMS)
  } catch {
    return []
  }
}

export function toAssumptions(turnId: string, texts: readonly string[]): Assumption[] {
  return texts.map((text, index) => ({ id: `${turnId}-${index}`, text, verdict: 'unset', correction: '', isEditing: false, editRound: 0 }))
}

// What the person asked of /assumption-review: nothing (open the review), on or off (the check after each
// task, for this session), or something else, answered with the usage line.
export type ReviewCommand = { kind: 'set'; isEnabled: boolean } | { kind: 'open' } | { kind: 'usage' }

export const USAGE = 'Usage: /assumption-review [on|off]'

export function parseCommand(args: string): ReviewCommand {
  const word = args.trim().toLowerCase()
  if (word === '') return { kind: 'open' }
  if (word === 'on') return { kind: 'set', isEnabled: true }
  if (word === 'off') return { kind: 'set', isEnabled: false }
  return { kind: 'usage' }
}

export type SubmitCheck = { isReady: true } | { isReady: false; problem: string }

export function checkSubmit(items: readonly Assumption[]): SubmitCheck {
  const untagged = items.filter(item => item.verdict === 'unset').length
  if (untagged > 0) {
    return { isReady: false, problem: `Tag every assumption first (${untagged} left)` }
  }
  return { isReady: true }
}

export function correctionPrompt(items: readonly Assumption[]): string | undefined {
  const wrong = items.filter(item => item.verdict === 'wrong')
  if (wrong.length === 0) return undefined
  const correct = items.filter(item => item.verdict === 'correct')

  const unanswered = wrong.filter(item => item.correction.trim() === '')

  const lines = ['I reviewed the assumptions you made in the last task.', '', 'Wrong:']
  wrong.forEach((item, index) => {
    lines.push(`${index + 1}. You assumed: ${item.text}`)
    lines.push(
      item.correction.trim() === ''
        ? '   Correction: not given yet, ask me what is right.'
        : `   Correction: ${item.correction.trim()}`,
    )
  })
  if (correct.length > 0) {
    lines.push('', 'Confirmed correct:')
    for (const item of correct) lines.push(`- ${item.text}`)
  }
  lines.push('')
  if (unanswered.length > 0) {
    lines.push(
      `Before redoing anything, ask me what is right for the ${unanswered.length === 1 ? 'assumption' : `${unanswered.length} assumptions`}`,
      'marked "not given yet": one question each, with the likely alternatives as options. Then redo the affected',
      'steps using my answers and the corrections above.',
    )
  } else {
    lines.push('Redo the steps of the last task that depended on the wrong assumptions, applying these corrections.')
  }
  lines.push('Keep the work that relied only on confirmed assumptions, and tell me what you changed.')
  return lines.join('\n')
}

function countOf(count: number): string {
  return `${count} assumption${count === 1 ? '' : 's'}`
}

// The toast for a review that is ready but was not drawn. It names the one thing known to keep a placed pane off the
// screen: Claude Code's own diff panel, headed "1 file changed", holds the dock while it is open, and nothing a mod
// can call moves a pane in front of it. Short enough for the three lines a toast shows.
export function hiddenNotice(count: number): string {
  return `${countOf(count)} to review, but not on screen. If the "files changed" panel is in the way, run /diff.`
}

// The /assumption-review reply when there is no review to open: why not, and whether the check is on.
export function idleReply(isChecking: boolean, isEnabled: boolean): string {
  if (!isEnabled) return 'No assumptions to review. Assumption review is off for this session: /assumption-review on turns it on.'
  if (isChecking) return 'Still checking the last task for assumptions.'
  return 'No assumptions to review. Assumption review is on for this session.'
}

// The /assumption-review reply when it opens a review: it says the review is up only when the pane came to the front.
export function openReply(count: number, isInFront: boolean): string {
  if (isInFront) return `${countOf(count)} to review.`
  const uncover = 'If the "files changed" panel is in the way, /diff or its ✕ closes it.'
  return `${countOf(count)} to review, but the pane did not come to the front. ${uncover}`
}

// The line above Submit: what pressing it will do, so nothing about the rerun is a surprise.
export function submitSummary(items: readonly Assumption[]): string {
  const untagged = items.filter(item => item.verdict === 'unset').length
  if (untagged > 0) return `Tag ${untagged} more to submit.`
  const wrong = items.filter(item => item.verdict === 'wrong')
  if (wrong.length === 0) return `Submit confirms all ${items.length}; nothing is rerun.`
  const unanswered = wrong.filter(item => item.correction.trim() === '').length
  if (unanswered === 0) return `Claude redoes the affected steps with your ${wrong.length} correction${wrong.length === 1 ? '' : 's'}.`
  const which = unanswered === 1 ? 'the one' : `the ${unanswered}`
  return `Claude first asks you what is right for ${which} marked Wrong without a correction, then redoes the affected steps.`
}
