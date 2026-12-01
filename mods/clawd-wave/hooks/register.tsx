import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement, Timer } from 'claude-code'

import type { Scene } from '../types'
import { SPRITE_WIDTH, beside, bubbleText, compose, greet, maxX, nextRoutine, pauseMs, sides } from './lib'
import type { Step, Tone } from './lib'
import { CELL_PX, cellsSvg, spriteCells } from './pixels'
import type { Cell } from './pixels'

const CLAWD_ORANGE = '#D97757'
const TONE_COLOR: Record<Tone, string> = { clawd: CLAWD_ORANGE, portal: '#A78BFA', glow: '#22D3EE' }
const ENABLED_KEY = 'enabled'
// Until the band is first drawn and reports its width.
const DEFAULT_COLUMNS = 80

const scene = atom({ plugin: 'clawd-wave', key: 'scene' } as const, null)

// The one pending step or pause of the loop; cancelling it stops Clawd.
let timer: Timer | null = null
let x = 0
let columns = DEFAULT_COLUMNS
let isWorking = false
// The name Clawd greets, from the mod's `name` setting; empty greets with "Hi there!".
let name = ''

const isEnabled = async ($: EngineInterface) => (await $.store.get(ENABLED_KEY)) !== false

const stop = () => {
  timer?.cancel()
  timer = null
}

const show = ($: EngineInterface, next: Scene) => {
  x = next.x
  void update($, scene, () => next)
}

const play = ($: EngineInterface, steps: readonly Step[], then: () => void) => {
  const at = (i: number) => {
    const step = steps[i]
    if (step === undefined) {
      then()
      return
    }
    show($, step.scene)
    timer = $.clock.after(step.ms, () => at(i + 1))
  }
  at(0)
}

// Plays one random routine, rests for a moment, and goes again until stopped.
const loop = ($: EngineInterface) => {
  const moment = { rand: Math.random, x, maxX: maxX(columns), isWorking, name }
  play($, nextRoutine(moment), () => {
    timer = $.clock.after(pauseMs(moment), () => loop($))
  })
}

// Greets, then goes on with the random loop.
const start = ($: EngineInterface) => {
  stop()
  play($, greet(x, name), () => {
    timer = $.clock.after(pauseMs({ rand: Math.random, isWorking }), () => loop($))
  })
}

const hide = async ($: EngineInterface) => {
  stop()
  await update($, scene, () => null)
}

export const register: Register = (on, options) => {
  name = typeof options.name === 'string' ? options.name : ''

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'clawd-wave',
      description: 'Make Clawd wave; "on" or "off" turns Clawd and its animations on or off',
      argumentHint: '[on|off]',
    })
    if (await isEnabled($)) {
      start($)
    }

    return next(e)
  })

  on('command.run', { command: 'clawd-wave' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()

    if (arg === 'off') {
      await $.store.set(ENABLED_KEY, false)
      await hide($)
      return { text: 'Clawd is hidden. Run /clawd-wave on to bring it back.' }
    }
    if (arg === 'on') {
      await $.store.set(ENABLED_KEY, true)
      start($)
      return { text: 'Clawd is back and will wave at the start of each session.' }
    }
    if (arg !== '') {
      return { text: 'Usage: /clawd-wave [on|off]' }
    }
    if (!(await isEnabled($))) {
      return { text: 'Clawd is off. Run /clawd-wave on first.' }
    }

    start($)
    return { text: 'Clawd waves.' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    columns = e.props.bodyColumns
    isWorking = e.props.isWorking
    const current = await read($, scene)

    if (current === null || e.props.hasSurvey || e.props.maxRows < current.sprite.length) {
      return next(e)
    }

    const ui = $.ui.resolve(e)
    const { Box, Text } = ui
    // Where the band's Text is not a terminal's grid, Clawd's blocks would not meet: draw it as a picture.
    const Svg = e.surface !== 'terminal' && 'Svg' in ui ? ui.Svg : undefined
    const picture = (cells: readonly (readonly Cell[])[], width: number) =>
      Svg && <Svg source={cellsSvg(cells, width)} alt="Clawd" width={width * CELL_PX.w} height={cells.length * CELL_PX.h} />
    // A narrower band than the walk left Clawd in pulls it back into view.
    const left = Math.min(current.x, maxX(columns))
    const room = columns - left - SPRITE_WIDTH - 1
    const side = beside(current, room)
    const said = current.say === null ? null : bubbleText(current.say, room)
    // Other mods share this band (session-monitor's counts): keep what they drew beneath Clawd.
    const below = await next(e)
    // Hooks nest in the order the mods are listed, so a mod that draws at the band's right edge may be
    // beneath this hook as well as above it. Beneath, it hands over the band split in two: Clawd then
    // stands over the left side alone and the right side keeps the band's top rows, as it does when
    // that mod's hook wraps this one. Stacked over the whole split, Clawd would push it underneath.
    const split = sides(below)
    const under = split === null ? below : split.left
    const withRight = (stack: RenderElement) =>
      split === null ? (
        stack
      ) : (
        <Box flexDirection="row" justifyContent="space-between">
          {stack}
          {split.right}
        </Box>
      )

    if (current.stage !== undefined) {
      const rows = compose(current.stage)
      const width = rows.reduce((most, row) => Math.max(most, row.reduce((sum, run) => sum + [...run.text].length, 0)), 0)
      const marks = beside({ say: null, mark: current.mark }, columns - width - 1)
      return withRight(
        <Box flexDirection="column">
          <Box flexDirection="row">
            {picture(
              rows.map(row => row.flatMap(run => [...run.text].map(char => ({ char, color: TONE_COLOR[run.tone] })))),
              width,
            ) ?? (
              <Box flexDirection="column">
                {rows.map(row => (
                  <Text>
                    {row.length === 0 ? ' ' : row.map(run => <Text color={TONE_COLOR[run.tone]}>{run.text}</Text>)}
                  </Text>
                ))}
              </Box>
            )}
            <Box flexDirection="column" marginLeft={1}>
              {marks.map(row => (
                <Text color={CLAWD_ORANGE} dimColor mono>
                  {row}
                </Text>
              ))}
            </Box>
          </Box>
          {under}
        </Box>,
      )
    }

    return withRight(
      <Box flexDirection="column">
        {/* The picture carries Clawd's walk in its own blank cells, as the terminal's margin does. */}
        <Box flexDirection="row" marginLeft={Svg ? 0 : left}>
          {picture(spriteCells(current.sprite, left, CLAWD_ORANGE), left + SPRITE_WIDTH) ?? (
            <Box flexDirection="column">
              {current.sprite.map(row => (
                <Text color={CLAWD_ORANGE}>{row}</Text>
              ))}
            </Box>
          )}
          {Svg && said !== null ? (
            // Off the terminal the bubble's box-drawing lines would not meet either: the host draws the frame.
            <Box flexDirection="row" alignItems="center" marginLeft={1} paddingTop="sm">
              <Text dimColor>◂</Text>
              <Box borderStyle="round" borderDimColor paddingX="sm">
                <Text>{said}</Text>
              </Box>
            </Box>
          ) : (
            <Box flexDirection="column" marginLeft={1}>
              {side.map(row => (
                <Text color={current.say === null ? CLAWD_ORANGE : undefined} dimColor={current.say === null} mono>
                  {row}
                </Text>
              ))}
            </Box>
          )}
        </Box>
        {under}
      </Box>,
    )
  })
}
