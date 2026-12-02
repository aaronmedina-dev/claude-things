// The desktop and editor drawings. They hold no words: an Svg is drawn as an image, whose
// `prefers-color-scheme` follows the OS, not the host's theme (VS Code dark on a light Mac drew dark text on a
// dark panel). Words go in the host's own Text; these draw only crabs, bars and marks, in colours that read on
// either theme. The dithered bar and the text fitting are adapted from savvy-progress
// (https://github.com/JohnnyVizz/claude-kit, plugins/savvy-progress), MIT licensed, Copyright (c) johnnyvizz.

import type { Costume, ItemStatus } from '../types'
import { CRAB_BOX, CRAB_CSS, CRAB_TALL, crab } from './crabs'
import type { BandFacts } from './lib'

export const ACCENT = '#8f8cf4'
export const DONE = '#5fbf8f'
export const FAIL = '#D0453F'
export const MUTED = '#8a8a8a'
const FONT = "-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',sans-serif"
// A grey at a quarter strength: a light track on a dark panel and a dark one on a light panel.
const TRACK = 'rgba(128,128,128,.28)'

export const BAND_H = 22

export const xml = (s: string): string => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)

// CJK, fullwidth forms and emoji advance about 1em; narrow punctuation about 0.3em.
const WIDE =
  /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꥠ-꥿가-힣豈-﫿︰-﹏！-｠￠-￦\u{1F300}-\u{1FAFF}\u{20000}-\u{3FFFD}]/u

const charEm = (ch: string): number => (WIDE.test(ch) ? 1 : /[\s.,:;'|!il1()[\]]/.test(ch) ? 0.3 : /[A-Zmw@%]/.test(ch) ? 0.72 : 0.56)

// Rough advance of system UI text, in px; good enough to size a slot.
export const textWidth = (s: string, size: number): number => [...s].reduce((w, ch) => w + charEm(ch) * size, 0)

// Cuts `s` to fit `maxW` pixels, with an ellipsis when it had to cut.
export function fitText(s: string, size: number, maxW: number): string {
  if (textWidth(s, size) <= maxW) return s
  let out = ''
  for (const ch of s) {
    if (textWidth(`${out}${ch}…`, size) > maxW) break
    out += ch
  }
  return `${out}…`
}

const MARK_CSS = `<style>
.live{animation:p 1.6s ease-in-out infinite}@keyframes p{50%{opacity:.3}}
@media (prefers-reduced-motion: reduce){.live{animation:none}}
</style>`

const svg = (W: number, H: number, body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${MARK_CSS}${CRAB_CSS}${body}</svg>`

const BAND_CRAB_SCALE = 0.8
export const BAND_CRAB_W = Math.round(CRAB_BOX * BAND_CRAB_SCALE)

// The live agents, a walking crab each, as many as fit in W.
export function crewSvg(crew: readonly Costume[], W: number): string {
  const step = BAND_CRAB_W + 4
  return svg(
    W,
    BAND_H,
    crew
      .slice(0, Math.max(0, Math.floor(W / step)))
      .map((costume, i) => crab(i * step, 0, costume, { isWalking: true, scale: BAND_CRAB_SCALE }))
      .join(''),
  )
}

export type CrabSize = { w: number; h: number }
export const crabSize = (scale: number): CrabSize => ({ w: Math.ceil(CRAB_BOX * scale), h: Math.ceil(CRAB_TALL * scale) })

// One crab on its own, for a row.
export function crabSvg(costume: Costume, scale: number, opts: { dim?: boolean; isWalking?: boolean } = {}): string {
  const { w, h } = crabSize(scale)
  return svg(w, h, crab(0, 0, costume, { ...opts, scale }))
}

export const METER_H = 4

// A row's thin bar: its steps in the costume's colour, or its context fill in grey.
export function meterSvg(W: number, ratio: number, color: string): string {
  const fillW = Math.round(W * Math.max(0, Math.min(1, ratio)))
  return svg(W, METER_H, `<rect width="${W}" height="${METER_H}" rx="2" fill="${TRACK}"/><rect width="${fillW}" height="${METER_H}" rx="2" fill="${color}"/>`)
}

export const MARK = 14

// A status as a small mark: a pulsing dot while live, a tick, a cross, a square for stopped, two bars for parked.
export function markSvg(status: string, color: string): string {
  const c = MARK / 2
  const body =
    status === 'running' || status === 'in_progress'
      ? `<circle class="live" cx="${c}" cy="${c}" r="3.5" fill="${color}"/>`
      : status === 'done' || status === 'completed'
        ? `<path d="M${c - 5} ${c}l3.5 3.5 6.5-7" fill="none" stroke="#3B9C5F" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
        : status === 'failed'
          ? `<path d="M${c - 4} ${c - 4}l8 8M${c + 4} ${c - 4}l-8 8" stroke="${FAIL}" stroke-width="1.8" stroke-linecap="round"/>`
          : status === 'stopped'
            ? `<rect x="${c - 4}" y="${c - 4}" width="8" height="8" rx="1.5" fill="${MUTED}"/>`
            : status === 'waiting'
              ? `<circle cx="${c}" cy="${c}" r="4.5" fill="none" stroke="${color}" stroke-width="1.4"/><path d="M${c} ${c - 4.5}a4.5 4.5 0 0 1 0 9z" fill="${color}"/>`
              : status === 'parked'
                ? `<rect x="${c - 4}" y="${c - 4}" width="3" height="8" rx="1" fill="${MUTED}"/><rect x="${c + 1}" y="${c - 4}" width="3" height="8" rx="1" fill="${MUTED}"/>`
                : `<circle cx="${c}" cy="${c}" r="5" fill="none" stroke="${MUTED}" stroke-width="1.4"/>`
  return svg(MARK, MARK, body)
}

export const LIVE = '#4C8DF6'
export const WAITING = '#D9A520'

// A plan item's mark, drawn as the host's Text so every surface shows it (an editor that does not draw an
// Svg shows its alt text instead): a green tick when done, a blue dot that blinks with the panel's
// one-second clock while under way, a yellow ring while it waits.
export function itemMark(status: ItemStatus, at: number): { glyph: string; color: string; isDim: boolean } {
  if (status === 'completed') return { glyph: '✓', color: DONE, isDim: false }
  if (status === 'in_progress') return { glyph: '●', color: LIVE, isDim: Math.floor(at / 1000) % 2 === 1 }
  return { glyph: '○', color: WAITING, isDim: false }
}

export type AgentRowText = {
  title: string
  costume: Costume
  costumeName: string
  meta: string
  steps: string
  stats: string
  status: string
  /** The bar: the run's steps when it reports them, else its context fill drawn grey. */
  ratio: number
  isStepBar: boolean
  isLive: boolean
  isDim: boolean
  isFailed: boolean
  depth: number
}
