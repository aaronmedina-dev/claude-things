import type { Level } from '../types'

export const LEVELS: readonly Level[] = [1, 2, 3, 4, 5]
export const FALLBACK_LEVEL: Level = 3

type Profile = {
  // A few words for the status line and the command's answers.
  name: string
  // Who Claude is writing for, as it completes "written for ...".
  reader: string
  // What Claude does differently at this level. Each level states its own, so two levels never read alike.
  rules: readonly string[]
}

const PROFILES: Record<Level, Profile> = {
  1: {
    name: 'new to tech',
    reader: 'someone new to technical work, who has not programmed before',
    rules: [
      'Use everyday words. Avoid acronyms; when one cannot be avoided, spell it out and say what it means.',
      'Give each new concept a short comparison to something from everyday life.',
      'Introduce one idea at a time, in the order the reader needs it.',
      'Say what a step is for before saying how to do it.',
    ],
  },
  2: {
    name: 'knows the basic terms',
    reader: 'someone who knows basic technical terms but has little hands-on experience',
    rules: [
      'Define every technical term in a few words the first time it appears.',
      'Spell out each step. Do not merge steps or leave one implied.',
      'Say why before how.',
      'Use a comparison only where a concept is hard to picture.',
    ],
  },
  3: {
    name: 'junior developer',
    reader: 'a junior developer who can read code and knows common programming terms',
    rules: [
      'Assume common programming terms (variable, function, API, repository). Explain anything specific to this stack, tool or business domain the first time it appears.',
      'Show each command or code change with one line on what it does.',
      'Say why a step matters when the reason is not obvious.',
    ],
  },
  4: {
    name: 'junior on this stack',
    reader: 'a junior developer who already works with this stack and its tools',
    rules: [
      "Assume the stack's own terms. Explain the less common ones and anything particular to this codebase.",
      'For each decision, give the reason and the trade-off against the main alternative.',
      'Point out what can go wrong and how to tell that it has.',
    ],
  },
  5: {
    name: 'strong junior',
    reader: 'a capable junior developer, close to mid-level',
    rules: [
      'Use normal technical language.',
      'Do not skip steps, and do not lean on shorthand, internal abbreviations or context the reader was not given.',
      'Give the reasoning behind a choice that is not obvious, in a sentence.',
    ],
  },
}

export const levelName = (level: Level): string => PROFILES[level].name

export const isLevel = (value: number): value is Level => (LEVELS as readonly number[]).includes(value)

// The level a setting or an argument spells, when it spells one: "1" to "5" alone.
export function toLevel(text: unknown): Level | undefined {
  if (typeof text !== 'string' || !/^[1-5]$/.test(text.trim())) return undefined
  const value = Number(text.trim())
  return isLevel(value) ? value : undefined
}

export type Request =
  | { kind: 'show' }
  | { kind: 'off' }
  // Turn the mode on: at `level` when one was named, else at the session's last level.
  | { kind: 'on'; level?: Level }
  | { kind: 'usage' }

// What the person asked of /junior-mode: nothing (show the state), on, off, a level, or "on 4" and
// "level 4" for a level. Anything else is answered with the usage line.
export function parseArgs(args: string): Request {
  const words = args.trim().toLowerCase().split(/\s+/).filter(word => word !== '' && word !== 'level')
  const [first, second, ...rest] = words
  if (first === undefined) return args.trim() === '' ? { kind: 'show' } : { kind: 'usage' }
  if (rest.length > 0) return { kind: 'usage' }

  if (first === 'off') return second === undefined ? { kind: 'off' } : { kind: 'usage' }
  if (first === 'on') {
    if (second === undefined) return { kind: 'on' }
    const level = toLevel(second)
    return level === undefined ? { kind: 'usage' } : { kind: 'on', level }
  }
  const level = toLevel(first)
  return level === undefined || second !== undefined ? { kind: 'usage' } : { kind: 'on', level }
}

const rules = (level: Level): string => PROFILES[level].rules.map(rule => `- ${rule}`).join('\n')

// How a subagent's note opens, and what the agent hook looks for so a prompt is never noted twice.
export const AGENT_MARK = 'Junior mode, set by the user, is on at level'

// What the model reads beside every prompt while the mode is on. The person never sees it.
export function mainNote(level: Level): string {
  return [
    `Junior mode is on at level ${level} of 5 (1 is the least technical reader, 5 the most). The user set it, and it replaces any earlier junior mode level in this conversation.`,
    '',
    `Write for ${PROFILES[level].reader}.`,
    rules(level),
    '',
    'This applies to what you explain or report to the user, to the questions you ask them (requirements, clarifications, choices), and to documentation you write or edit (READMEs, guides, doc pages).',
    'It does not apply to code, identifiers, commands, commit messages or pull request descriptions, or to a piece whose audience the user names.',
    'Keep every fact, step and warning: use simpler wording, never less information, and never trade accuracy for simplicity. Do not talk down to the reader, call them a junior, or mention this note.',
  ].join('\n')
}

// What a subagent reads at the end of its task while the mode is on. Its report goes to the agent that
// started it, not to the reader, so the level covers only what it writes for people.
export function agentNote(level: Level): string {
  return [
    `${AGENT_MARK} ${level} of 5 (1 is the least technical reader, 5 the most).`,
    '',
    `Anything you write for a person to read (documentation files, READMEs, guides, explanations meant for the user) is written for ${PROFILES[level].reader}.`,
    rules(level),
    '',
    'This does not apply to code, identifiers, commands, commit messages or pull request descriptions, or to a piece whose audience is named in the task.',
    'Keep every fact, step and warning: use simpler wording, never less information. Your final report to the agent that started you is not for that reader: keep it complete and precise, in normal technical language.',
  ].join('\n')
}

// What the model reads when the mode is turned off, since the earlier notes stay in the conversation.
export const OFF_NOTE =
  'Junior mode is now off. The earlier junior mode notes in this conversation no longer apply: write for the user as you normally would.'

export const statusText = (level: Level): string => `junior mode ${level} · ${levelName(level)}`

export const levelList = (): string => LEVELS.map(level => `${level} ${levelName(level)}`).join(' · ')

export const USAGE = 'Usage: /junior-mode [on|off|1-5]'
