import { expect, test } from 'claude-code/testing'

import { ALL_SPRITES, SPRITE_WIDTH, beside, bubbleText, compose, greet, maxX, nextRoutine, sides } from './lib'
import type { Moment } from './lib'
import { cellsSvg, spriteCells } from './pixels'

// A repeatable stand-in for Math.random.
const seeded = (seed: number) => () => {
  seed = (seed * 1103515245 + 12345) % 2147483648
  return seed / 2147483648
}

const moment = (overrides: Partial<Moment> = {}): Moment => ({
  rand: seeded(7),
  x: 5,
  maxX: 30,
  isWorking: false,
  ...overrides,
})

test('every sprite is four rows of the same width', () => {
  for (const sprite of ALL_SPRITES) {
    expect(sprite.length).toBe(4)
    for (const row of sprite) expect([...row].length).toBe(SPRITE_WIDTH)
  }
})

test('routines stay on the band and end on a frame without speech', () => {
  for (let seed = 1; seed < 300; seed += 1) {
    for (const isWorking of [false, true]) {
      const steps = nextRoutine(moment({ rand: seeded(seed), isWorking }))
      expect(steps.length).toBeGreaterThan(0)
      for (const step of steps) {
        expect(step.scene.x).toBeGreaterThanOrEqual(0)
        expect(step.scene.x).toBeLessThanOrEqual(30)
        expect(step.ms).toBeGreaterThanOrEqual(0)
      }
      expect(steps[steps.length - 1]?.scene.say).toBeNull()
    }
  }
})

test('Clawd stays put on the ground while Claude works', () => {
  for (let seed = 1; seed < 100; seed += 1) {
    const working = nextRoutine(moment({ rand: seeded(seed), isWorking: true }))
    expect(working.every(step => step.scene.x === 5)).toBe(true)
    expect(working.every(step => step.scene.sprite[0]?.trim() === '')).toBe(true)
  }
})

test('Clawd never falls asleep', () => {
  for (let seed = 1; seed < 400; seed += 1) {
    const steps = nextRoutine(moment({ rand: seeded(seed) }))
    expect(steps.some(step => step.scene.mark?.startsWith('z'))).toBe(false)
  }
})

test('the greeting says hi and a narrow band leaves no room to walk', () => {
  expect(greet(0).some(step => step.scene.say === 'Hi there!')).toBe(true)
  expect(greet(0, ' Sam ').some(step => step.scene.say === 'Hi Sam!')).toBe(true)
  expect(maxX(20)).toBe(0)
  expect(maxX(200)).toBe(40)
})

test('a speech bubble fits the room it is given', () => {
  const rows = beside({ say: 'Commit early, commit often.', mark: null }, 20)
  expect(rows.length).toBe(4)
  for (const row of rows) expect([...row].length).toBeLessThanOrEqual(20)
  expect(rows[2]).toContain('…')
  expect(beside({ say: 'Hi', mark: null }, 5)).toEqual([' ', ' ', ' ', ' '])
  expect(beside({ say: null, mark: 'z Z' }, 20)[0]).toBe(' z Z')
})

test('a teleport vanishes and reappears somewhere else', () => {
  for (let seed = 1; seed < 200; seed += 1) {
    const steps = nextRoutine(moment({ rand: seeded(seed) }))
    const vanished = steps.findIndex(step => step.scene.stage === undefined && step.scene.sprite.every(row => row.trim() === ''))
    if (vanished === -1) continue
    const before = steps[vanished]?.scene.x
    const after = steps[steps.length - 1]?.scene.x
    expect(after).not.toBe(before)
    return
  }
  throw new Error('no teleport in 200 seeds')
})

test('flying travels in the air and sliding travels on the ground', () => {
  let flew = false
  let slid = false
  for (let seed = 1; seed < 400 && !(flew && slid); seed += 1) {
    const steps = nextRoutine(moment({ rand: seeded(seed) }))
    const isFlight = steps.some(step => step.scene.mark === 'whee!')
    const isSlide = steps.some(step => step.scene.mark === 'swoosh')
    if (!isFlight && !isSlide) continue
    const moving = steps.filter(step => step.scene.mark === (isFlight ? 'whee!' : 'swoosh'))
    const xs = new Set(moving.map(step => step.scene.x))
    expect(xs.size).toBeGreaterThan(1)
    for (const step of moving) {
      const isAirborne = step.scene.sprite[0]?.trim() !== ''
      expect(isAirborne).toBe(isFlight)
    }
    expect(steps[steps.length - 1]?.scene.sprite[0]?.trim()).toBe('')
    flew ||= isFlight
    slid ||= isSlide
  }
  expect(flew && slid).toBe(true)
})

const text = (rows: ReturnType<typeof compose>) => rows.map(row => row.map(run => run.text).join('').trimEnd())

// Every portal routine there is, found by playing many seeds.
const portalRuns = () => {
  const runs: ReturnType<typeof nextRoutine>[] = []
  for (let seed = 1; seed < 600; seed += 1) {
    for (const x of [0, 5, 15, 30]) {
      const steps = nextRoutine(moment({ rand: seeded(seed), x }))
      if (steps.some(step => step.scene.stage !== undefined)) runs.push(steps)
    }
  }
  return runs
}

test('portal routines open a portal, lose Clawd in it, and land on the band', () => {
  const runs = portalRuns()
  expect(runs.length).toBeGreaterThan(20)
  const kinds = new Set(runs.flatMap(steps => steps.flatMap(step => step.scene.stage?.portals.map(p => p.kind) ?? [])))
  expect([...kinds].sort()).toEqual(['ceiling', 'floor', 'side'])
  for (const steps of runs) {
    expect(steps.some(step => step.scene.stage?.clawd === null)).toBe(true)
    const last = steps[steps.length - 1]?.scene
    expect(last?.stage).toBeUndefined()
    expect(last?.x).toBeGreaterThanOrEqual(0)
    expect(last?.x).toBeLessThanOrEqual(30)
    for (const step of steps) {
      if (step.scene.stage === undefined) continue
      const rows = compose(step.scene.stage)
      expect(rows.length).toBe(4)
      // Nothing is drawn past the band: the walk limit plus Clawd's width.
      for (const row of text(rows)) expect([...row].length).toBeLessThanOrEqual(30 + SPRITE_WIDTH)
    }
  }
})

test('a ring hides the part of Clawd that has gone through it', () => {
  const sprite = ['          ', ' ▐▛███▜▌  ', '▝▜█████▛▘ ', '  ▘▘ ▝▝   ']
  const rows = text(compose({ clawd: { sprite, x: 4, dy: 0, clip: { right: 9 } }, portals: [{ kind: 'side', x: 8, frame: 2 }] }))
  expect(rows[2]).toBe('    ▝▜██│◉│')
  const gone = text(compose({ clawd: { sprite, x: 8, dy: 0, clip: { right: 9 } }, portals: [{ kind: 'side', x: 8, frame: 2 }] }))
  expect(gone.join('').replace(/[ ╭╮╰╯─│◉]/g, '')).toBe('')
})

test('Clawd sinks under a floor portal and drops in below a ceiling one', () => {
  const sprite = ['          ', ' ▐▛███▜▌  ', '▝▜█████▛▘ ', '  ▘▘ ▝▝   ']
  const sinking = text(compose({ clawd: { sprite, x: 0, dy: 1 }, portals: [{ kind: 'floor', x: 0, frame: 2 }] }))
  expect(sinking[3]).toBe('◖════════◗')
  expect(sinking[2]).toBe(' ▐▛███▜▌')
  const falling = text(compose({ clawd: { sprite, x: 0, dy: -2, clip: { top: 1 } }, portals: [{ kind: 'ceiling', x: 0, frame: 3 }] }))
  expect(falling[0]).toBe('◖≈≈≈≈≈≈≈≈◗')
  expect(falling[1]).toBe('  ▘▘ ▝▝')
})

test('the picture draws each block as rectangles, shades at a strength and other marks as text', () => {
  const svg = cellsSvg([[{ char: '▛', color: '#D97757' }, { char: '▒', color: '#D97757' }, { char: ' ', color: '#D97757' }, { char: '✦', color: '#22D3EE' }]], 4)
  expect(svg).toContain('width="32" height="16"')
  expect(svg.match(/<rect /g)?.length).toBe(4)
  expect(svg).toContain('fill-opacity="0.5"')
  expect(svg).toContain('>✦</text>')
  expect(spriteCells(['█'], 2, '#D97757')[0]?.map(cell => cell.char).join('')).toBe('  █')
})

test('the bubble says what fits in the room and nothing when there is too little', () => {
  expect(bubbleText('On it!', 20)).toBe('On it!')
  expect(bubbleText('Tests green? Ship it!', 15)).toBe('Tests gre…')
  expect(bubbleText('Hi', 10)).toBeNull()
})

test('only a row of two parts pushed apart is a band split in two', () => {
  const box = (props: Record<string, string>, ...children: string[]) => ({ type: 'Box' as const, props, children })
  expect(sides(box({ flexDirection: 'row', justifyContent: 'space-between' }, 'rows', 'panel'))).toEqual({ left: 'rows', right: 'panel' })
  expect(sides(box({ flexDirection: 'row', justifyContent: 'space-between' }, 'one', 'two', 'three'))).toBeNull()
  expect(sides(box({ flexDirection: 'row' }, 'rows', 'panel'))).toBeNull()
  expect(sides(box({ flexDirection: 'column' }, 'rows', 'panel'))).toBeNull()
  expect(sides({ type: 'Text', children: ['rows'] })).toBeNull()
  expect(sides('rows')).toBeNull()
})
