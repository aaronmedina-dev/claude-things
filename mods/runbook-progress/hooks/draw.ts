// The look of rizz-progress: its colours, its marks drawn as the host's Text (an editor that draws no Svg
// still shows them), and its pixel crabs (crabs.ts, copied from that mod) for the surfaces that draw an Svg.

import type { Costume, StepStatus } from '../types'
import { CRAB_BOX, CRAB_CSS, CRAB_TALL, crab } from './crabs'
import type { PhaseState } from './runbook'

export const DONE = '#5fbf8f'
export const LIVE = '#4C8DF6'
export const WAITING = '#D9A520'
export const FAIL = '#D0453F'
export const BLOCKED = '#E8873A'
export const MUTED = '#8a8a8a'
// A name that opens the runbook, where it is drawn as a Button: a blue near the one the host draws a link in.
export const LINK = 'blueBright'

export type Mark = { glyph: string; color: string; isDim: boolean }

// A step under way blinks with the pane's one-second clock, as a plan item does in rizz-progress.
export function stepMark(status: StepStatus, at: number): Mark {
  switch (status) {
    case 'done':
      return { glyph: '✓', color: DONE, isDim: false }
    case 'in progress':
      return { glyph: '●', color: LIVE, isDim: Math.floor(at / 1000) % 2 === 1 }
    case 'blocked':
      return { glyph: '◆', color: BLOCKED, isDim: false }
    case 'failed':
      return { glyph: '✗', color: FAIL, isDim: false }
    case 'skipped':
      return { glyph: '–', color: MUTED, isDim: true }
    default:
      return { glyph: '○', color: WAITING, isDim: false }
  }
}

// A phase is a coloured circle: green when done, blue and blinking while under way, red in trouble, an
// empty yellow ring before it starts.
export function phaseMark(state: PhaseState, at: number): Mark {
  if (state === 'done') return { glyph: '●', color: DONE, isDim: false }
  if (state === 'running') return { glyph: '●', color: LIVE, isDim: Math.floor(at / 1000) % 2 === 1 }
  if (state === 'trouble') return { glyph: '●', color: FAIL, isDim: false }
  return { glyph: '○', color: WAITING, isDim: false }
}

export const crabSize = (scale: number) => ({ w: Math.ceil(CRAB_BOX * scale), h: Math.ceil(CRAB_TALL * scale) })

export function crabSvg(costume: Costume, scale: number, opts: { dim?: boolean; isWalking?: boolean } = {}): string {
  const { w, h } = crabSize(scale)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${CRAB_CSS}${crab(0, 0, costume, { ...opts, scale })}</svg>`
}
