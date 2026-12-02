import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Mode } from '../types'
import {
  AGENT_MARK,
  FALLBACK_LEVEL,
  OFF_NOTE,
  USAGE,
  agentNote,
  levelList,
  levelName,
  mainNote,
  parseArgs,
  statusText,
  toLevel,
} from './lib'

const OFF: Mode = { level: null, lastLevel: null }

// Kept in the session's state, never in the store: every session starts with the mode off.
const mode = atom({ plugin: 'junior-mode', key: 'mode' } as const, OFF)

export const register: Register = (on, options) => {
  const defaultLevel = toLevel(options.defaultLevel) ?? FALLBACK_LEVEL

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'junior-mode',
      description:
        'Claude explains, asks and writes documentation for a junior technical reader, for this session; 1 is the least technical level, 5 the most',
      argumentHint: '[on|off|1-5]',
    })
    // A reload runs this again with the session's mode kept, so the status line is put back.
    const { level } = await read($, mode)
    if (level !== null) $.ui.status(statusText(level))
    return next(e)
  })

  on('command.run', { command: 'junior-mode' }, async ($, e) => {
    const request = parseArgs(e.args)
    const current = await read($, mode)

    if (request.kind === 'usage') return { text: USAGE }

    if (request.kind === 'show') {
      const state =
        current.level === null
          ? `Junior mode is off. /junior-mode on starts it at level ${current.lastLevel ?? defaultLevel}.`
          : `Junior mode is on at level ${current.level} of 5 (${levelName(current.level)}).`
      return { text: `${state}\nLevels: ${levelList()}` }
    }

    if (request.kind === 'off') {
      if (current.level === null) return { text: 'Junior mode is already off.' }
      await update($, mode, held => ({ ...held, level: null }))
      $.ui.status(undefined)
      // The notes sent so far stay in the conversation, so the model is told they no longer hold.
      return { text: 'Junior mode off.', context: [OFF_NOTE] }
    }

    const level = request.level ?? current.lastLevel ?? defaultLevel
    await update($, mode, () => ({ level, lastLevel: level }))
    $.ui.status(statusText(level))
    return {
      text: `Junior mode on at level ${level} of 5 (${levelName(level)}), from your next message until this session ends. /junior-mode off turns it off.`,
    }
  })

  on('prompt.submit', async ($, e, next) => {
    const { level } = await read($, mode)
    // The mode's own command line already says what changed.
    if (level === null || e.command?.name === 'junior-mode') return next(e)
    return next({ ...e, context: [...(e.context ?? []), mainNote(level)] })
  })

  on('agent.spawn', async ($, e, next) => {
    const { level } = await read($, mode)
    // A fork already holds the conversation and its notes, a resumed agent takes no rewrite, and a
    // prompt that carries the note keeps the one it has.
    const isLeftAlone = e.fork || e.subagentType === 'fork' || e.resume !== undefined || e.prompt.includes(AGENT_MARK)
    if (level === null || isLeftAlone) return next(e)
    return next({ ...e, prompt: `${e.prompt}\n\n${agentNote(level)}` })
  })
}
