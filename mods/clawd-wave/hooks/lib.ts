import type { RenderNode } from 'claude-code'

import type { Clip, Portal, PortalKind, Scene, Stage } from '../types'

export const SPRITE_WIDTH = 10
// Clawd never walks further right than this, so it stays near the prompt on wide terminals.
const MAX_WALK = 40

const AIR = ' '.repeat(SPRITE_WIDTH)
const HEAD = ' ▐▛███▜▌  '
const HEAD_BLINK = ' ▐█████▌  '
const HEAD_ARM_UP = ' ▐▛███▜▌▌ '
const HEAD_ARM_OUT = ' ▐▛███▜▌▗▘'
const HEAD_LEFT_UP = '▌▐▛███▜▌  '
const HEAD_BOTH_UP = '▌▐▛███▜▌▌ '
const BODY = '▝▜█████▛▘ '
const BODY_LEFT_UP = ' ▜█████▛▘ '
const BODY_RIGHT_UP = '▝▜█████▛  '
const BODY_NO_ARMS = ' ▜█████▛  '
// Arms straight out: wings mid-flap, or balance on a slide.
const BODY_ARMS_OUT = '▀▜█████▛▀ '
const LEGS = '  ▘▘ ▝▝   '
const LEGS_STEP = '   ▘▘▝▝   '
// Under Clawd while it is in the air.
const SHADOW = '  ▁▁▁▁▁   '

// Clawd's 3-row figure; a sprite is a pose placed in the band's 4 rows (the top one is air).
type Pose = readonly [string, string, string]

const onGround = (pose: Pose) => [AIR, ...pose] as const
const inAir = (pose: Pose) => [...pose, SHADOW] as const
// Seated: Clawd's body rests on the ground and its legs are tucked away.
const seated = (head: string, body: string) => [AIR, AIR, head, body] as const

const POSES = {
  rest: [HEAD, BODY, LEGS],
  step: [HEAD, BODY, LEGS_STEP],
} as const satisfies Record<string, Pose>

export const SPRITES = {
  rest: onGround(POSES.rest),
  blink: onGround([HEAD_BLINK, BODY, LEGS]),
  armUp: onGround([HEAD_ARM_UP, BODY, LEGS]),
  armOut: onGround([HEAD_ARM_OUT, BODY, LEGS]),
  step: onGround(POSES.step),
  danceLeft: onGround([HEAD_LEFT_UP, BODY_LEFT_UP, LEGS_STEP]),
  danceRight: onGround([HEAD_ARM_UP, BODY_RIGHT_UP, LEGS]),
  stretch: onGround([HEAD_BOTH_UP, BODY_NO_ARMS, LEGS]),
  hop: inAir(POSES.rest),
  skip: inAir(POSES.step),
  sit: seated(HEAD, BODY),
  sitBlink: seated(HEAD_BLINK, BODY),
  flapUp: inAir([HEAD_BOTH_UP, BODY_NO_ARMS, LEGS_STEP]),
  flapDown: inAir([HEAD, BODY_ARMS_OUT, LEGS_STEP]),
  slide: onGround([HEAD, BODY_ARMS_OUT, LEGS_STEP]),
  sparkle: onGround(['  ✧   ✦   ', '    ✦     ', '  ·   ✧   ']),
  gone: [AIR, AIR, AIR, AIR],
} as const

// What a teleport turns Clawd's blocks into, from solid to nearly gone.
const DISSOLVE = ['▓', '▒', '░'] as const
const dissolved = (char: string) => SPRITES.rest.map(row => row.replace(/[^ ]/g, char))

// A cookie in Clawd's hand, a bite smaller each frame.
const BITES = ['●', '◕', '◑', '◔', ' '] as const
const eating = (bite: string, isChewing: boolean) =>
  seated(isChewing ? HEAD_BLINK : HEAD, `${BODY.slice(0, SPRITE_WIDTH - 1)}${bite}`)

export const ALL_SPRITES: readonly (readonly string[])[] = [
  ...Object.values(SPRITES),
  ...DISSOLVE.map(dissolved),
  ...BITES.flatMap(bite => [eating(bite, false), eating(bite, true)]),
]

// What Clawd says hello with: the name set in /config (clawd-wave.name) when there is one.
export const greeting = (name = ''): string => (name.trim() === '' ? 'Hi there!' : `Hi ${name.trim()}!`)

const IDLE_LINES = [
  'Need a hand?',
  'Tests green? Ship it!',
  'Had some water today?',
  'Stretch break?',
  'Commit early, commit often.',
  'Beep boop.',
  'Naming things is hard.',
  'It works on my machine.',
  "Let's build something.",
  'Coffee time?',
  "I'll be right here.",
  'Rubber duck mode: on.',
  'One more tiny refactor...',
  'Off-by-one errors, the classic.',
  'Clawd reporting for duty!',
  "I'm walking here!",
  'Psst: /clawd-wave off if I get too much.',
]

const WORKING_LINES = ['On it!', 'Thinking...', 'Reading the code...', 'Almost there...', 'Hmm, interesting...', 'Crunching tokens...']

// Each routine ends on the frame Clawd holds through the pause that follows it.
export type Step = { scene: Scene; ms: number }

export type Moment = {
  rand: () => number
  x: number
  maxX: number
  isWorking: boolean
  name?: string
}

const scene = (sprite: readonly string[], x: number, extra: Partial<Pick<Scene, 'say' | 'mark'>> = {}): Scene => ({
  sprite,
  x,
  say: extra.say ?? null,
  mark: extra.mark ?? null,
})

const pickFrom = <T>(rand: () => number, list: readonly T[]): T => list[Math.floor(rand() * list.length) % list.length] as T

// How far right Clawd may walk in a band this many columns wide, leaving room for a short bubble.
export const maxX = (columns: number) => Math.max(0, Math.min(MAX_WALK, columns - SPRITE_WIDTH - 24))

export const greet = (x: number, name = ''): Step[] => [
  ...wave(x, greeting(name)),
  { scene: scene(SPRITES.rest, x, { say: greeting(name) }), ms: 2500 },
  { scene: scene(SPRITES.rest, x), ms: 0 },
]

const wave = (x: number, say: string | null): Step[] => {
  const frames = [SPRITES.armUp, SPRITES.armOut, SPRITES.armUp, SPRITES.armOut, SPRITES.armUp, SPRITES.armOut]
  return [
    ...frames.map(sprite => ({ scene: scene(sprite, x, { say }), ms: 280 })),
    { scene: scene(SPRITES.rest, x, { say }), ms: 0 },
  ]
}

const blink = (x: number): Step[] => [
  { scene: scene(SPRITES.blink, x), ms: 160 },
  { scene: scene(SPRITES.rest, x), ms: 300 },
]

// Somewhere else on the band to go to, never where Clawd already stands.
const elsewhere = ({ rand, x, maxX: limit }: Moment) => {
  const target = Math.floor(rand() * (limit + 1))
  return target !== x ? target : x === 0 ? limit : 0
}

const walk = (moment: Moment): Step[] => {
  if (moment.maxX === 0) return blink(moment.x)
  const target = elsewhere(moment)
  const direction = target > moment.x ? 1 : -1
  const steps: Step[] = []
  for (let at = moment.x + direction, i = 0; direction > 0 ? at <= target : at >= target; at += direction, i += 1) {
    steps.push({ scene: scene(i % 2 === 0 ? SPRITES.step : SPRITES.rest, at), ms: 170 })
  }
  steps.push({ scene: scene(SPRITES.rest, target), ms: 200 })
  return steps
}

// Bounds along two columns a hop, landing between hops.
const skip = (moment: Moment): Step[] => {
  if (moment.maxX === 0) return hop(moment.x)
  const target = elsewhere(moment)
  const direction = target > moment.x ? 1 : -1
  const steps: Step[] = []
  for (let at = moment.x; at !== target; ) {
    at = direction > 0 ? Math.min(target, at + 2) : Math.max(target, at - 2)
    steps.push({ scene: scene(SPRITES.skip, at), ms: 160 }, { scene: scene(SPRITES.step, at), ms: 140 })
  }
  steps.push({ scene: scene(SPRITES.rest, target), ms: 0 })
  return steps
}

const hop = (x: number): Step[] => [
  ...[0, 1, 2].flatMap(() => [
    { scene: scene(SPRITES.sit, x), ms: 160 },
    { scene: scene(SPRITES.hop, x), ms: 220 },
    { scene: scene(SPRITES.rest, x), ms: 160 },
  ]),
  { scene: scene(SPRITES.rest, x), ms: 0 },
]

// Takes off, flaps across the band a column a beat, and lands.
const fly = (moment: Moment): Step[] => {
  if (moment.maxX === 0) return hop(moment.x)
  const target = elsewhere(moment)
  const direction = target > moment.x ? 1 : -1
  const steps: Step[] = [
    { scene: scene(SPRITES.sit, moment.x), ms: 200 },
    { scene: scene(SPRITES.flapUp, moment.x, { mark: 'whee!' }), ms: 220 },
  ]
  for (let at = moment.x + direction, i = 0; direction > 0 ? at <= target : at >= target; at += direction, i += 1) {
    steps.push({ scene: scene(i % 2 === 0 ? SPRITES.flapDown : SPRITES.flapUp, at, { mark: 'whee!' }), ms: 120 })
  }
  steps.push(
    { scene: scene(SPRITES.hop, target), ms: 180 },
    { scene: scene(SPRITES.sit, target), ms: 160 },
    { scene: scene(SPRITES.rest, target), ms: 0 },
  )
  return steps
}

// Glides along the ground with arms out, faster than a walk, and wobbles to a stop.
const slide = (moment: Moment): Step[] => {
  if (moment.maxX === 0) return blink(moment.x)
  const target = elsewhere(moment)
  const direction = target > moment.x ? 1 : -1
  const steps: Step[] = [{ scene: scene(SPRITES.step, moment.x), ms: 250 }]
  for (let at = moment.x + direction; direction > 0 ? at <= target : at >= target; at += direction) {
    steps.push({ scene: scene(SPRITES.slide, at, { mark: 'swoosh' }), ms: 55 })
  }
  steps.push(
    { scene: scene(SPRITES.danceLeft, target), ms: 140 },
    { scene: scene(SPRITES.danceRight, target), ms: 140 },
    { scene: scene(SPRITES.rest, target), ms: 0 },
  )
  return steps
}

// Fizzles out where it stands and fizzles back in somewhere else.
const teleport = (moment: Moment): Step[] => {
  if (moment.maxX === 0) return hop(moment.x)
  const target = elsewhere(moment)
  const fade = DISSOLVE.map(char => dissolved(char))
  return [
    { scene: scene(SPRITES.rest, moment.x, { mark: '!' }), ms: 500 },
    ...fade.map(sprite => ({ scene: scene(sprite, moment.x), ms: 130 })),
    { scene: scene(SPRITES.sparkle, moment.x), ms: 200 },
    { scene: scene(SPRITES.gone, moment.x), ms: 450 },
    { scene: scene(SPRITES.sparkle, target), ms: 200 },
    ...[...fade].reverse().map(sprite => ({ scene: scene(sprite, target), ms: 130 })),
    { scene: scene(SPRITES.rest, target, { mark: 'ta-da!' }), ms: 1200 },
    { scene: scene(SPRITES.rest, target), ms: 0 },
  ]
}

// Portals: an upright ring Clawd walks through, or a disc on the floor or ceiling it drops through.
const SIDE_PORTAL = [
  ['   ', ' ╷ ', ' ╵ ', '   '],
  [' ▁ ', '▕ ▏', '▕ ▏', ' ▔ '],
  ['╭─╮', '│◉│', '│◉│', '╰─╯'],
  ['╭─╮', '│○│', '│○│', '╰─╯'],
] as const
const SIDE_WIDTH = 3
const FLAT_PORTAL = ['    ··    ', '  ◖════◗  ', '◖════════◗', '◖≈≈≈≈≈≈≈≈◗'] as const
// The narrowest walk that leaves room for two portals and Clawd between them.
const PORTAL_ROOM = 14

const OPENING = [0, 1, 2] as const
const CLOSING = [1, 0] as const
// An open portal's shimmer, frame by frame.
const shimmer = (i: number): Portal['frame'] => (i % 2 === 0 ? 2 : 3)

export type Tone = 'clawd' | 'portal' | 'glow'
export type Segment = { text: string; tone: Tone }

// The stage as the band's rows, from its left edge: Clawd within its clip, the portals over it, each
// row cut into runs of one tone. Columns left of the band are dropped.
export const compose = (stage: Stage): Segment[][] => {
  const ends = stage.portals.map(portal => portal.x + (portal.kind === 'side' ? SIDE_WIDTH : SPRITE_WIDTH))
  // Clawd's cells past its clip are never drawn, so they take no room.
  const clawdEnd = stage.clawd === null ? 0 : Math.min(stage.clawd.x + SPRITE_WIDTH, stage.clawd.clip?.right ?? Infinity)
  const width = Math.max(0, ...ends, clawdEnd)
  const grid = Array.from({ length: SPRITES.rest.length }, () => Array.from({ length: width }, () => ({ char: ' ', tone: 'clawd' as Tone })))
  const paint = (row: number, column: number, char: string, tone: Tone) => {
    const cell = grid[row]?.[column]
    if (cell !== undefined && char !== ' ') Object.assign(cell, { char, tone })
  }

  if (stage.clawd !== null) {
    const { sprite, x, dy, clip = {} } = stage.clawd
    sprite.forEach((line, r) => {
      const row = r + dy
      if (row < (clip.top ?? 0) || row >= (clip.bottom ?? grid.length)) return
      ;[...line].forEach((char, c) => {
        const column = x + c
        if (column >= (clip.left ?? 0) && column < (clip.right ?? width)) paint(row, column, char, 'clawd')
      })
    })
  }
  for (const portal of stage.portals) {
    const tone: Tone = portal.frame === 3 ? 'glow' : 'portal'
    const rows: readonly string[] =
      portal.kind === 'side'
        ? SIDE_PORTAL[portal.frame]
        : portal.kind === 'floor'
          ? ['', '', '', FLAT_PORTAL[portal.frame]]
          : [FLAT_PORTAL[portal.frame]]
    rows.forEach((line, row) => [...line].forEach((char, c) => paint(row, portal.x + c, char, tone)))
  }

  return grid.map(cells =>
    cells.reduce<Segment[]>((runs, cell) => {
      const last = runs[runs.length - 1]
      const tone = cell.char === ' ' && last !== undefined ? last.tone : cell.tone
      if (last !== undefined && last.tone === tone) last.text += cell.char
      else runs.push({ text: cell.char, tone })
      return runs
    }, []),
  )
}

// One frame of a portal routine.
const staged = (stage: Stage, ms: number, mark: string | null = null): Step => ({
  scene: { sprite: SPRITES.gone, x: 0, say: null, mark, stage },
  ms,
})
const portal = (kind: PortalKind, x: number, frame: Portal['frame']): Portal => ({ kind, x, frame })
const at = (sprite: readonly string[], x: number, dy = 0, clip?: Clip): Stage['clawd'] => ({ sprite, x, dy, ...(clip !== undefined ? { clip } : {}) })

// Opens a ring beside Clawd, walks into it, and steps out of another at the far end of the band,
// still heading the same way: left to right comes out on the left, right to left on the right.
const portalWalk = (moment: Moment): Step[] => {
  const { rand, x, maxX: limit } = moment
  const band = limit + SPRITE_WIDTH
  const canRight = x + SPRITE_WIDTH + 1 + SIDE_WIDTH <= band
  const canLeft = x >= SIDE_WIDTH + 1
  const direction = canRight && (!canLeft || rand() < 0.5) ? 1 : -1
  // The ring Clawd enters, the one it leaves by, and where it stops.
  const entry = direction > 0 ? x + SPRITE_WIDTH + 1 : x - SIDE_WIDTH - 1
  const exit = direction > 0 ? 0 : band - SIDE_WIDTH
  const stop = direction > 0 ? exit + SIDE_WIDTH + Math.floor(rand() * 4) : exit + 1 - SPRITE_WIDTH - Math.floor(rand() * 4)
  // Clawd shows only on its own side of a ring's centre.
  const inClip: Clip = direction > 0 ? { right: entry + 1 } : { left: entry + 2 }
  const outClip: Clip = direction > 0 ? { left: exit + 2 } : { right: exit + 1 }
  const gone = direction > 0 ? entry : entry + 2 - SPRITE_WIDTH
  const start = direction > 0 ? exit + 2 - SPRITE_WIDTH : exit + 1

  const steps: Step[] = OPENING.map(frame => staged({ clawd: at(SPRITES.rest, x), portals: [portal('side', entry, frame)] }, 160, '?'))
  for (let column = x + direction, i = 0; direction > 0 ? column <= gone : column >= gone; column += direction, i += 1) {
    const sprite = i % 2 === 0 ? SPRITES.step : SPRITES.rest
    steps.push(staged({ clawd: at(sprite, column, 0, inClip), portals: [portal('side', entry, shimmer(i))] }, 110))
  }
  steps.push(...CLOSING.map(frame => staged({ clawd: null, portals: [portal('side', entry, frame)] }, 130)))
  steps.push(staged({ clawd: null, portals: [] }, 400))
  steps.push(...OPENING.map(frame => staged({ clawd: null, portals: [portal('side', exit, frame)] }, 130)))
  for (let column = start + direction, i = 0; direction > 0 ? column <= stop : column >= stop; column += direction, i += 1) {
    const sprite = i % 2 === 0 ? SPRITES.step : SPRITES.rest
    steps.push(staged({ clawd: at(sprite, column, 0, outClip), portals: [portal('side', exit, shimmer(i))] }, 110))
  }
  steps.push(...CLOSING.map(frame => staged({ clawd: at(SPRITES.rest, stop), portals: [portal('side', exit, frame)] }, 130)))
  steps.push({ scene: scene(SPRITES.rest, stop, { mark: 'whoa!' }), ms: 900 }, { scene: scene(SPRITES.rest, stop), ms: 0 })
  return steps
}

// Somewhere across the band from Clawd, for the portal it comes out of.
const farSide = ({ rand, x, maxX: limit }: Moment) => (x > limit / 2 ? Math.floor(rand() * 3) : limit - Math.floor(rand() * 3))

// Sinks through a hole in the floor and drops out of one in the ceiling across the band.
const portalDrop = (moment: Moment): Step[] => {
  const { x } = moment
  const target = farSide(moment)
  const steps: Step[] = OPENING.map(frame => staged({ clawd: at(SPRITES.rest, x), portals: [portal('floor', x, frame)] }, 160, '!'))
  ;[1, 2, 3].forEach((dy, i) => steps.push(staged({ clawd: at(SPRITES.stretch, x, dy), portals: [portal('floor', x, shimmer(i))] }, 150)))
  steps.push(...CLOSING.map(frame => staged({ clawd: null, portals: [portal('floor', x, frame)] }, 130)))
  steps.push(staged({ clawd: null, portals: [] }, 400))
  steps.push(...OPENING.map(frame => staged({ clawd: null, portals: [portal('ceiling', target, frame)] }, 130)))
  ;[-2, -1, 0].forEach((dy, i) =>
    steps.push(staged({ clawd: at(SPRITES.stretch, target, dy, { top: 1 }), portals: [portal('ceiling', target, shimmer(i))] }, 120)),
  )
  steps.push(...CLOSING.map(frame => staged({ clawd: at(SPRITES.sit, target), portals: [portal('ceiling', target, frame)] }, 140, 'oof!')))
  steps.push({ scene: scene(SPRITES.rest, target, { mark: 'oof!' }), ms: 800 }, { scene: scene(SPRITES.rest, target), ms: 0 })
  return steps
}

// Jumps up into a hole in the ceiling and pops up out of one in the floor across the band.
const portalRise = (moment: Moment): Step[] => {
  const { x } = moment
  const target = farSide(moment)
  const steps: Step[] = [
    ...OPENING.map(frame => staged({ clawd: at(SPRITES.rest, x), portals: [portal('ceiling', x, frame)] }, 160, '?')),
    staged({ clawd: at(SPRITES.sit, x), portals: [portal('ceiling', x, 2)] }, 200),
  ]
  ;[-1, -2, -3].forEach((dy, i) =>
    steps.push(staged({ clawd: at(SPRITES.stretch, x, dy, { top: 1 }), portals: [portal('ceiling', x, shimmer(i))] }, 130)),
  )
  steps.push(...CLOSING.map(frame => staged({ clawd: null, portals: [portal('ceiling', x, frame)] }, 130)))
  steps.push(staged({ clawd: null, portals: [] }, 400))
  steps.push(...OPENING.map(frame => staged({ clawd: null, portals: [portal('floor', target, frame)] }, 130)))
  ;[2, 1, 0].forEach((dy, i) => steps.push(staged({ clawd: at(SPRITES.stretch, target, dy), portals: [portal('floor', target, shimmer(i))] }, 130)))
  steps.push(...CLOSING.map(frame => staged({ clawd: at(SPRITES.rest, target), portals: [portal('floor', target, frame)] }, 130, 'boing!')))
  steps.push({ scene: scene(SPRITES.rest, target, { mark: 'boing!' }), ms: 800 }, { scene: scene(SPRITES.rest, target), ms: 0 })
  return steps
}

// One of the portal tricks, or a plain teleport where the band is too narrow for two portals.
const portals = (moment: Moment): Step[] => {
  if (moment.maxX < PORTAL_ROOM) return teleport(moment)
  return pickFrom(moment.rand, [portalWalk, portalWalk, portalDrop, portalRise])(moment)
}

const sit = (x: number): Step[] => [
  { scene: scene(SPRITES.sit, x), ms: 2200 },
  { scene: scene(SPRITES.sitBlink, x), ms: 160 },
  { scene: scene(SPRITES.sit, x), ms: 2600 },
  { scene: scene(SPRITES.rest, x), ms: 0 },
]

const eat = (x: number): Step[] => [
  { scene: scene(eating(BITES[0], false), x), ms: 900 },
  ...BITES.slice(1).flatMap(bite => [
    { scene: scene(eating(bite, true), x, { mark: 'nom' }), ms: 350 },
    { scene: scene(eating(bite, false), x), ms: 450 },
  ]),
  { scene: scene(SPRITES.sit, x, { mark: 'mmm!' }), ms: 1300 },
  { scene: scene(SPRITES.rest, x), ms: 0 },
]

const yawn = (x: number): Step[] => [
  { scene: scene(SPRITES.blink, x, { mark: 'yaaawn' }), ms: 1400 },
  { scene: scene(SPRITES.rest, x), ms: 300 },
  { scene: scene(SPRITES.blink, x), ms: 500 },
  { scene: scene(SPRITES.rest, x), ms: 0 },
]

// Eyes stay shut a little too long each time.
const slowBlink = (x: number): Step[] => [
  { scene: scene(SPRITES.blink, x), ms: 700 },
  { scene: scene(SPRITES.rest, x), ms: 500 },
  { scene: scene(SPRITES.blink, x), ms: 1100 },
  { scene: scene(SPRITES.rest, x), ms: 0 },
]

const stretch = (x: number): Step[] => [
  { scene: scene(SPRITES.stretch, x, { mark: 'yawn~' }), ms: 1600 },
  { scene: scene(SPRITES.blink, x), ms: 200 },
  { scene: scene(SPRITES.rest, x), ms: 0 },
]

const dance = (x: number): Step[] => [
  ...Array.from({ length: 10 }, (_, i) => ({
    scene: scene(i % 2 === 0 ? SPRITES.danceLeft : SPRITES.danceRight, x, { mark: i % 2 === 0 ? '♪' : '♫' }),
    ms: 320,
  })),
  { scene: scene(SPRITES.rest, x), ms: 0 },
]

const talk = (moment: Moment): Step[] => {
  const line = pickFrom(moment.rand, moment.isWorking ? WORKING_LINES : [greeting(moment.name), ...IDLE_LINES])
  return [
    { scene: scene(SPRITES.rest, moment.x, { say: line }), ms: 1800 },
    { scene: scene(SPRITES.blink, moment.x, { say: line }), ms: 150 },
    { scene: scene(SPRITES.rest, moment.x, { say: line }), ms: 2200 },
    { scene: scene(SPRITES.rest, moment.x), ms: 0 },
  ]
}

const look = (moment: Moment): Step[] => {
  const mark = pickFrom(moment.rand, ['?', '!', '...'])
  return [
    { scene: scene(SPRITES.rest, moment.x, { mark }), ms: 1400 },
    { scene: scene(SPRITES.blink, moment.x, { mark }), ms: 150 },
    { scene: scene(SPRITES.rest, moment.x), ms: 300 },
  ]
}

type Routine = { weight: number; play: (moment: Moment) => Step[] }

// Picks Clawd's next routine at random, weighted by what is going on in the session.
export const nextRoutine = (moment: Moment): Step[] => {
  const routines: Routine[] = moment.isWorking
    ? [
        { weight: 3, play: m => blink(m.x) },
        { weight: 2, play: talk },
        { weight: 1, play: look },
      ]
    : [
        { weight: 3, play: walk },
        { weight: 2, play: skip },
        { weight: 1, play: teleport },
        { weight: 2, play: portals },
        { weight: 1, play: fly },
        { weight: 2, play: slide },
        { weight: 1, play: m => hop(m.x) },
        { weight: 3, play: m => blink(m.x) },
        { weight: 1, play: m => slowBlink(m.x) },
        { weight: 2, play: talk },
        { weight: 1, play: m => wave(m.x, null) },
        { weight: 1, play: m => dance(m.x) },
        { weight: 1, play: look },
        { weight: 1, play: m => sit(m.x) },
        { weight: 1, play: m => eat(m.x) },
        { weight: 1, play: m => stretch(m.x) },
        { weight: 1, play: m => yawn(m.x) },
      ]
  const total = routines.reduce((sum, r) => sum + r.weight, 0)
  let roll = moment.rand() * total
  for (const routine of routines) {
    roll -= routine.weight
    if (roll < 0) return routine.play(moment)
  }
  return blink(moment.x)
}

// The quiet gap between routines; shorter while Claude works so Clawd looks busy too.
export const pauseMs = (moment: Pick<Moment, 'rand' | 'isWorking'>) =>
  Math.round((moment.isWorking ? 1500 : 2500) + moment.rand() * (moment.isWorking ? 2500 : 4500))

// The four rows beside Clawd: a mark in the air row, a speech bubble level with Clawd that
// fits in `room` columns, or blanks.
// What the speech bubble says in `room` columns, cut with an ellipsis to fit; null when there is no room.
export const bubbleText = (say: string, room: number): string | null => {
  // The bubble is its text plus five columns of frame and padding.
  const fit = Math.max(0, room - 5)
  if (fit < 6) return null
  return say.length > fit ? `${say.slice(0, fit - 1)}…` : say
}

export const beside = (current: Pick<Scene, 'say' | 'mark'>, room: number): string[] => {
  const text = current.say === null ? null : bubbleText(current.say, room)
  if (text !== null) {
    const bar = '─'.repeat(text.length + 2)
    return [' ', ` ╭${bar}╮`, `◂│ ${text} │`, ` ╰${bar}╯`]
  }
  if (current.mark !== null) return [` ${current.mark}`, ' ', ' ', ' ']
  return [' ', ' ', ' ', ' ']
}

// The band as a mod beneath Clawd's hook may hand it over: split in two, what that mod found beneath on
// the left and its own drawing pushed to the right edge (system-monitor's panel). Null for any other.
export const sides = (below: RenderNode): { left: RenderNode; right: RenderNode } | null => {
  if (typeof below === 'string' || below.type !== 'Box') return null
  const isSplit = below.props?.flexDirection === 'row' && below.props.justifyContent === 'space-between'
  const [left, right, ...rest] = below.children ?? []
  return isSplit && left !== undefined && right !== undefined && rest.length === 0 ? { left, right } : null
}
