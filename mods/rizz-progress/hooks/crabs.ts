// Pixel Clawd and his costumes. The body, the detective's deerstalker, the hard hat and the racer's helmet
// are adapted from savvy-progress (https://github.com/JohnnyVizz/claude-kit, plugins/savvy-progress), MIT
// licensed, Copyright (c) johnnyvizz; police, architect and hammer are this mod's own.

import type { Costume } from '../types'

const CLAY = '#D97757'
const INK = '#1F1E1D'

// Each costume's accent, also its colour in the terminal, where there is no pixel art.
export const COSTUME_COLOR: Record<Costume, string> = {
  detective: '#A0703F',
  police: '#3B6FD8',
  architect: '#2E9AA8',
  hammer: '#D85A30',
  hardhat: '#B8860B',
  racer: '#D0453F',
  maestro: '#6A5ACD',
  plain: CLAY,
}

export const COSTUME_NAME: Record<Costume, string> = {
  detective: 'detective',
  police: 'police',
  architect: 'architect',
  hammer: 'hammer',
  hardhat: 'hard hat',
  racer: 'racer',
  maestro: 'maestro',
  plain: 'crab',
}

// The drawing grid is 30 units wide and 28 tall, props included.
export const CRAB_BOX = 30
export const CRAB_TALL = 28

// `cls` puts a pixel in a named group: `bd` (the default) is the body and its costume, `la`/`lb` the leg
// pairs, anything else a prop with its own motion.
type Fill = (x: number, y: number, w: number, h: number, c: string, cls?: string) => void

const stamp = (f: Fill, x: number, y: number, rows: string[], map: Record<string, string>, cls?: string): void =>
  rows.forEach((row, dy) => [...row].forEach((ch, dx) => map[ch] && f(x + dx, y + dy, 1, 1, map[ch] ?? '', cls)))

// `armFront` raises the right claw; `armCls` lets it travel with the prop it holds.
const crabBody = (f: Fill, armFront = 0, armCls?: string): void => {
  f(7, 10, 16, 12, CLAY)
  f(3, 14, 4, 4, CLAY)
  f(23, 14 + armFront, 4, 4, CLAY, armCls)
  f(9, 12, 2, 2, INK)
  f(19, 12, 2, 2, INK)
  f(7, 22, 2, 4, CLAY, 'la')
  f(17, 22, 2, 4, CLAY, 'la')
  f(11, 22, 2, 4, CLAY, 'lb')
  f(21, 22, 2, 4, CLAY, 'lb')
}

const COSTUMES: Record<Costume, (f: Fill) => void> = {
  // Deerstalker and magnifier; the glass sweeps and glints.
  detective: f => {
    crabBody(f, -4, 'it')
    stamp(f, 6, 3, ['......bbbbbb......', '....bbcbbcbbbb....', '...bbbbbbbbbbbb...', '..bcbbcbbcbbcbbb..', '.bbbbbbbbbbbbbbbb.', 'dddddddddddddddddd'], { b: '#7A4A26', c: '#A0703F', d: '#5A3519' })
    stamp(f, 23, 1, ['.kkk.', 'k...k', 'k...k', 'k...k', '.kkk.'], { k: '#3A3A3C' }, 'it')
    f(24, 2, 3, 3, 'rgba(169,214,245,.7)', 'it')
    f(25, 6, 1, 4, '#7A4A26', 'it')
    f(24, 2, 1, 1, '#fff', 'gl')
  },
  // Peaked cap with a gold badge and a siren on top; the siren flashes red and blue.
  police: f => {
    crabBody(f)
    stamp(f, 6, 5, ['..nnnnnnnnnnnnnn..', '.nnnnnnnnnnnnnnnn.', '.nnnnnnggnnnnnnnn.', '.nnnnnnggnnnnnnnn.', 'kkkkkkkkkkkkkkkkkk'], { n: '#2B3A67', g: '#F5C542', k: INK })
    f(12, 4, 6, 1, '#55514C')
    f(13, 2, 2, 2, '#E5484D', 'sr')
    f(15, 2, 2, 2, '#3B6FD8', 'sb')
    f(15, 17, 2, 2, '#F5C542')
  },
  // Beret and round glasses, a blueprint in the raised claw; the pencil draws across it.
  architect: f => {
    crabBody(f, -4)
    stamp(f, 7, 5, ['....s.............', '...bbbbbbbbb......', '..bbbbbbbbbbbbb...', '.bbbbbbbbbbbbbbbb.', '..dddddddddddddd..'], { s: '#2E4E7E', b: '#2E4E7E', d: '#1F3557' })
    f(8, 11, 4, 1, INK); f(8, 14, 4, 1, INK); f(18, 11, 4, 1, INK); f(18, 14, 4, 1, INK); f(12, 12, 6, 1, INK)
    f(23, 4, 7, 6, '#3A78C9')
    f(24, 6, 5, 1, '#CFE3FA'); f(24, 8, 3, 1, '#CFE3FA'); f(28, 5, 1, 4, '#CFE3FA')
    f(26, 1, 1, 4, '#F5C542', 'pen'); f(26, 5, 1, 1, INK, 'pen')
  },
  // Headband and a hammer raised over a nail; the hammer swings down.
  hammer: f => {
    crabBody(f, -4, 'hm')
    f(7, 9, 16, 1, '#D85A30'); f(4, 8, 3, 2, '#D85A30')
    f(25, 3, 1, 8, '#8B5A2B', 'hm')
    f(23, 1, 5, 3, '#6E7178', 'hm')
    f(26, 23, 3, 1, '#9AA0A6'); f(27, 24, 1, 3, '#9AA0A6')
  },
  // Hard hat and wrench; the wrench turns a bolt.
  hardhat: f => {
    crabBody(f)
    stamp(f, 6, 4, ['.....yyyyyyyy.....', '...yyyyyhhyyyyy...', '..yyyyyyhhyyyyyy..', '..yyyyyyhhyyyyyy..', '.yyyyyyyhhyyyyyyy.', 'dddddddddddddddddd'], { y: '#F5C542', h: '#FBE08A', d: '#C99A1E' })
    stamp(f, 0, 10, ['.s.s', 'sss.', '.s..', '.s..'], { s: '#8E929A' }, 'it')
  },
  // Helmet and a checkered flag; runs at double pace, the flag flutters.
  racer: f => {
    crabBody(f, -4)
    stamp(f, 6, 5, ['....rrrrrrrrrr....', '..rrrrrrwwrrrrrr..', '.rrrrrrrwwrrrrrrr.', '.rrrrrrrwwrrrrrrr.', '.rrrrrrrwwrrrrrrr.', '.kkkkkkkkkkkkkkkkr'], { r: '#D0453F', w: '#F8F6F1', k: INK })
    f(25, 1, 1, 9, '#8E929A')
    stamp(f, 26, 1, ['wkwk', 'kwkw', 'wkwk'], { w: '#F8F6F1', k: INK }, 'flag')
  },
  // The main session: a silver conductor's mane, tailcoat and bow tie, a baton in the raised claw. While its
  // agents work the baton beats time and a note floats up.
  maestro: f => {
    crabBody(f, -4, 'bt')
    stamp(f, 6, 5, ['..hs..hhs...sh....', '.hhshhhhshhhhshhh.', 'hshhhhshhhhshhhhsh', 'hs.h..........h.sh', 'h................h'], { h: '#B4B4BE', s: '#7E7E8A' })
    f(7, 19, 16, 3, '#26262B')
    f(13, 19, 4, 3, '#F8F6F1')
    f(12, 16, 2, 3, INK); f(16, 16, 2, 3, INK); f(14, 17, 2, 1, INK)
    f(26, 9, 1, 1, '#5A3519', 'bt'); f(27, 8, 1, 1, '#D4B06A', 'bt'); f(28, 7, 1, 1, '#D4B06A', 'bt'); f(29, 6, 1, 1, '#D4B06A', 'bt')
    stamp(f, 0, 2, ['..nnn', '..n.n', '..n..', 'nnn..', 'nnn..'], { n: '#6A5ACD' }, 'nt')
  },
  plain: f => crabBody(f),
}

// Pure CSS, run by the compositor: no redraws. Periods divide one second, so a once-a-second redraw restarts
// them in phase. Every crab walks; each costume adds its prop's motion on top.
export const CRAB_CSS = `<style>
.run .la{animation:st .5s steps(1) infinite}.run .lb{animation:st .5s steps(1) infinite -.25s}
.run .bd{animation:bob .5s steps(1) infinite -.125s}
.run g{transform-box:fill-box}
@keyframes st{50%{transform:translateY(-1px)}}@keyframes bob{50%{transform:translateY(1px)}}@keyframes blink{50%{opacity:.15}}
.c-detective.run .it{animation:scan 1s steps(1) infinite}.c-detective.run .gl{animation:blink 1s steps(1) infinite -.5s}
@keyframes scan{25%{transform:translate(-1px,1px)}50%{transform:translate(-2px,2px)}75%{transform:translate(-1px,1px)}}
.c-police.run .sr{animation:blink .5s steps(1) infinite}.c-police.run .sb{animation:blink .5s steps(1) infinite -.25s}
.c-architect.run .pen{animation:draw 1s ease-in-out infinite}
@keyframes draw{0%,100%{transform:translate(-2px,0)}50%{transform:translate(2px,2px)}}
.c-hammer.run .hm{transform-origin:40% 100%;animation:swing .5s ease-in infinite}
@keyframes swing{0%,100%{transform:rotate(-20deg)}60%{transform:rotate(35deg)}}
.c-hardhat.run .it{transform-origin:100% 100%;animation:twist .5s ease-in-out infinite}
@keyframes twist{50%{transform:rotate(-35deg)}}
.c-racer.run .la{animation-duration:.25s}.c-racer.run .lb{animation-duration:.25s;animation-delay:-.125s}
.c-racer.run .flag{transform-origin:0 50%;animation:wave .25s steps(1) infinite}
@keyframes wave{50%{transform:skewY(-12deg) scaleX(.85)}}
.c-maestro.run .la,.c-maestro.run .lb,.c-maestro.run .bd{animation:none}
.c-maestro.run .bt{transform-origin:0 100%;animation:beat 1s ease-in-out infinite}
@keyframes beat{0%,100%{transform:rotate(-14deg)}50%{transform:rotate(18deg)}}
.c-maestro.run .nt{animation:note 1s ease-out infinite}
@keyframes note{0%{transform:translateY(2px);opacity:0}40%{opacity:1}100%{transform:translateY(-2px);opacity:0}}
.c-maestro .nt{opacity:0}
@media (prefers-reduced-motion: reduce){.run,.run g{animation:none!important}.c-maestro .nt{opacity:1}}
</style>`

// One crab as an SVG group at (x, y), `scale` times its 30×28 grid. Body and props nest inside `bd` so a prop
// rides the bob and adds its own motion; the legs step on their own. `dim` draws a planned or finished one.
export function crab(x: number, y: number, costume: Costume, opts: { dim?: boolean; isWalking?: boolean; scale?: number } = {}): string {
  const groups = new Map<string, string[]>([['bd', []]])
  const f: Fill = (cx, cy, w, h, c, cls = 'bd') => {
    if (!groups.has(cls)) groups.set(cls, [])
    groups.get(cls)?.push(`<rect x="${cx}" y="${cy}" width="${w}" height="${h}" fill="${c}"/>`)
  }
  ;(COSTUMES[costume] ?? COSTUMES.plain)(f)
  const group = (cls: string) => `<g class="${cls}">${(groups.get(cls) ?? []).join('')}</g>`
  const props = [...groups.keys()].filter(k => k !== 'bd' && k !== 'la' && k !== 'lb')
  const body = `<g class="bd">${(groups.get('bd') ?? []).join('')}${props.map(group).join('')}</g>`
  const scale = opts.scale ?? 1
  return `<g transform="translate(${x},${y}) scale(${scale})" opacity="${opts.dim ? 0.45 : 1}" shape-rendering="crispEdges"><g class="c-${costume}${opts.isWalking ? ' run' : ''}">${body}${group('la')}${group('lb')}</g></g>`
}
