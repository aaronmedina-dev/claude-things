import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Bin, Idea } from '../types'
import {
  addIdea,
  barWidth,
  BIN_COLOR,
  BIN_ICON,
  BIN_LABEL,
  BINS,
  countBins,
  deleteForever,
  editIdea,
  formatStamp,
  inBin,
  moveToBin,
  parseIdeas,
  progressBar,
  QUEUE_COLOR,
  DONE_COLOR,
  relativeTime,
  shiftInBin,
  splitIdea,
} from './lib'
import type { IdeaChange } from './lib'

const PANE = 'idea-jar'
const PANE_BG = '#333333'
const TITLE = 'Idea jar'
const SYNC_MS = 3000
const ACCENT = '#FFD54F'
const BADGE_TEXT = '#1E1E1E'
const BODY_COLOR = '#BDBDBD'
const FAINT = '#5A5A5A'

type ChipLook = { hotkey?: string; isActive?: boolean; isDim?: boolean }

const ideas = atom({ plugin: 'idea-jar', key: 'ideas' } as const, [])
const view = atom({ plugin: 'idea-jar', key: 'view' } as const, 'list')
const editing = atom({ plugin: 'idea-jar', key: 'editing' } as const, null)
const selected = atom({ plugin: 'idea-jar', key: 'selected' } as const, null)

let lastMtime = -1
let addRound = 0

async function jarPath($: EngineInterface): Promise<string | undefined> {
  const home = await $.env.get('HOME')
  return home === undefined ? undefined : `${home}/.claude/idea-jar/ideas.json`
}

async function load($: EngineInterface): Promise<Idea[]> {
  const path = await jarPath($)
  if (path === undefined || !(await $.fs.exists(path))) return []
  lastMtime = (await $.fs.stat(path)).mtimeMs
  return parseIdeas(await $.fs.read(path))
}

async function sync($: EngineInterface): Promise<void> {
  const path = await jarPath($)
  if (path === undefined || !(await $.fs.exists(path))) return
  const { mtimeMs } = await $.fs.stat(path)
  if (mtimeMs === lastMtime) return
  const fresh = await load($)
  await update($, ideas, () => fresh)
}

async function mutate($: EngineInterface, change: (current: Idea[], now: number) => Idea[]): Promise<Idea[]> {
  const path = await jarPath($)
  if (path === undefined) {
    $.ui.toast('Idea jar: HOME is not set, nothing saved')
    return read($, ideas)
  }
  const next = change(await load($), Date.now())
  await $.fs.write(path, `${JSON.stringify(next, null, 2)}\n`)
  lastMtime = (await $.fs.stat(path)).mtimeMs
  await update($, ideas, () => next)
  return next
}

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

async function add($: EngineInterface, input: string): Promise<number> {
  const { title, body } = splitIdea(input)
  const next = await mutate($, (current, now) => addIdea(current, title, now, newId(), body))
  return inBin(next, 'list').length
}

async function select($: EngineInterface, id: string): Promise<void> {
  await update($, selected, current => (current === id ? null : id))
}

async function startEdit($: EngineInterface, id: string): Promise<void> {
  await update($, editing, current => ({ id, round: (current?.round ?? 0) + 1 }))
}

async function saveEdit($: EngineInterface, id: string, change: IdeaChange, isFinished: boolean): Promise<void> {
  await mutate($, (current, now) => editIdea(current, id, change, now))
  if (isFinished) await update($, editing, () => null)
}

async function stopEdit($: EngineInterface): Promise<void> {
  await update($, editing, () => null)
}

async function move($: EngineInterface, id: string, bin: Bin): Promise<void> {
  await mutate($, (current, now) => moveToBin(current, id, bin, now))
  await update($, selected, () => null)
  if (bin === 'done') $.ui.toast('✔ Idea done. Nice one!')
  if (bin === 'list') $.ui.toast('↩ Back in the jar')
}

async function shift($: EngineInterface, id: string, step: -1 | 1): Promise<void> {
  await mutate($, (current, now) => shiftInBin(current, id, step, now))
}

async function purge($: EngineInterface, id: string): Promise<void> {
  await mutate($, current => deleteForever(current, id))
  await update($, selected, () => null)
}

async function showBin($: EngineInterface, bin: Bin): Promise<void> {
  await update($, view, () => bin)
  await update($, editing, () => null)
  await update($, selected, () => null)
}

async function addFromPane($: EngineInterface, text: string): Promise<void> {
  if (text.trim() === '') return
  addRound += 1
  await add($, text)
  $.ui.toast('✦ Into the jar')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'idea-jar',
      description:
        'Idea jar shared by all sessions. "/idea-jar <title>" or "/idea-jar <title> | <details>" adds an idea (timestamped); ' +
        '"/idea-jar" opens the jar: click an idea to see its details, then ✔ Done (d), ✎ Edit title/details (e), ' +
        'move ↑/↓ (k/j), ▣ Archive (a) or ✗ Trash (t); ' +
        'bins Done/Archived/Trash can send ideas ↩ back to the list (b).',
      argumentHint: '[title | details]',
      immediate: true,
    })
    const loaded = await load($)
    await update($, ideas, () => loaded)
    $.clock.every(SYNC_MS, () => void sync($))

    return next(e)
  })

  on('command.run', { command: 'idea-jar' }, async ($, e) => {
    if (e.args.trim() !== '') {
      const count = await add($, e.args)
      return { text: `✦ Into the jar (${count} brewing). Run /idea-jar to see them.` }
    }
    await sync($)
    await showBin($, 'list')
    const opened = await $.ui.open({ id: PANE, title: TITLE, focus: true })

    return {
      text: opened.isPlaced
        ? 'Idea jar opened: click an idea for its actions, Esc back to the prompt.'
        : 'Idea jar is open but not placed yet: widen the terminal to show it.',
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const Input = 'Input' in ui ? ui.Input : undefined

    const all = await read($, ideas)
    const current = await read($, view)
    const edit = await read($, editing)
    const chosen = await read($, selected)
    const now = Date.now()

    const counts = countBins(all)
    const shown = inBin(all, current)
    const bar = progressBar(counts.list, counts.done, barWidth(e.props.bodyColumns))

    const header = (
      <Box flexDirection="column">
        <Text bold color={ACCENT}>
          <Text>✦ </Text>
          <Text>I D E A   J A R</Text>
        </Text>
        <Box marginTop={1}>
          <Text>
            <Text color={QUEUE_COLOR}>{bar.queue}</Text>
            <Text color={DONE_COLOR}>{bar.done}</Text>
            <Text dimColor>{bar.empty}</Text>
            <Text dimColor> {bar.percentDone}% done</Text>
          </Text>
        </Box>
        <Text>
          <Text color={QUEUE_COLOR}>{BIN_ICON.list} </Text>
          <Text>{counts.list} in queue</Text>
          <Text dimColor>{'   '}</Text>
          <Text color={DONE_COLOR}>{BIN_ICON.done} </Text>
          <Text>{counts.done} done</Text>
        </Text>
      </Box>
    )

    const chip = (chipKey: string, icon: string, iconColor: string, label: string, onPress: () => void, look: ChipLook = {}) => (
      <Box key={`${chipKey}-chip`} flexDirection="row">
        <Text color={look.isActive ? iconColor : undefined} bold={look.isActive} dimColor={look.isDim}>
          {'[ '}
        </Text>
        <Text color={iconColor} bold={look.isActive}>
          {icon}{' '}
        </Text>
        {look.isActive ? (
          <Text color={iconColor} bold>
            {label}
          </Text>
        ) : (
          <Button
            key={chipKey}
            label={label}
            plain
            {...(look.hotkey !== undefined ? { hotkey: look.hotkey } : {})}
            {...(look.isDim ? { dimColor: true } : {})}
            onPress={onPress}
          />
        )}
        <Text color={look.isActive ? iconColor : undefined} bold={look.isActive} dimColor={look.isDim}>
          {' ]'}
        </Text>
      </Box>
    )

    // A pane too narrow for the four tabs wraps whole tabs to a second row: unwrapped, the row squeezes
    // each tab until its label breaks. The gap is between columns only, so the two rows stay together.
    const tabs = (
      <Box flexDirection="row" columnGap={2} marginTop={1} flexWrap="wrap">
        {BINS.map(bin =>
          chip(`tab-${bin}`, BIN_ICON[bin], BIN_COLOR[bin], `${BIN_LABEL[bin]} ${counts[bin]}`, () => void showBin($, bin), {
            isActive: bin === current,
            isDim: bin !== current,
          }),
        )}
      </Box>
    )

    const listActions = (idea: Idea, index: number) => (
      <Box flexDirection="row" gap={2} marginLeft={5} flexWrap="wrap">
        {chip(`done-${idea.id}`, BIN_ICON.done, BIN_COLOR.done, 'Done', () => void move($, idea.id, 'done'), { hotkey: 'd' })}
        {chip(`edit-${idea.id}`, '✎', ACCENT, 'Edit', () => void startEdit($, idea.id), { hotkey: 'e' })}
        {index > 0 && chip(`up-${idea.id}`, '↑', ACCENT, 'Up', () => void shift($, idea.id, -1), { hotkey: 'k' })}
        {index < shown.length - 1 &&
          chip(`down-${idea.id}`, '↓', ACCENT, 'Down', () => void shift($, idea.id, 1), { hotkey: 'j' })}
        {chip(`archive-${idea.id}`, BIN_ICON.archived, BIN_COLOR.archived, 'Archive', () => void move($, idea.id, 'archived'), { hotkey: 'a' })}
        {chip(`trash-${idea.id}`, BIN_ICON.trash, BIN_COLOR.trash, 'Trash', () => void move($, idea.id, 'trash'), { hotkey: 't' })}
      </Box>
    )

    const binActions = (idea: Idea) => (
      <Box flexDirection="row" gap={2} marginLeft={5} flexWrap="wrap">
        {chip(`restore-${idea.id}`, '↩', BIN_COLOR.list, 'Back to list', () => void move($, idea.id, 'list'), { hotkey: 'b' })}
        {current !== 'trash' &&
          chip(`trash-${idea.id}`, BIN_ICON.trash, BIN_COLOR.trash, 'Trash', () => void move($, idea.id, 'trash'), { hotkey: 't' })}
        {current === 'trash' &&
          chip(`purge-${idea.id}`, '✖', '#E57373', 'Delete forever', () => void purge($, idea.id), { hotkey: 'x' })}
      </Box>
    )

    const editor = (idea: Idea, round: number) =>
      Input !== undefined && (
        <Box flexDirection="column" marginLeft={5} marginTop={1}>
          <Text color={ACCENT} bold>
            Title
          </Text>
          <Box borderStyle="round" borderColor={ACCENT} paddingX={1}>
            <Input
              key={`edit-title-${idea.id}-${round}`}
              value={idea.text}
              submitLabel="Save"
              autoFocus
              onSubmit={value => void saveEdit($, idea.id, { text: value }, false)}
            />
          </Box>
          <Text color={ACCENT} bold>
            Details
          </Text>
          <Box borderStyle="round" borderColor={ACCENT} paddingX={1}>
            <Input
              key={`edit-body-${idea.id}-${round}`}
              value={idea.body}
              placeholder="A longer description (optional), Enter saves…"
              submitLabel="Save"
              onSubmit={value => void saveEdit($, idea.id, { body: value }, true)}
            />
          </Box>
          <Box marginTop={1}>
            {chip(`stop-edit-${idea.id}`, '✔', DONE_COLOR, 'Finish editing', () => void stopEdit($))}
          </Box>
        </Box>
      )

    const row = (idea: Idea, index: number) => {
      const isChosen = chosen === idea.id
      const isEditingThis = edit?.id === idea.id
      const badge = current === 'list' ? ` ${index + 1} ` : ` ${BIN_ICON[current]} `
      const badgeColor = current === 'list' ? (isChosen ? DONE_COLOR : QUEUE_COLOR) : BIN_COLOR[current]
      const hasBody = idea.body.trim() !== ''
      return (
        <Box key={idea.id} flexDirection="column">
          {index > 0 && <Text color={FAINT}>{'┄'.repeat(Math.max(10, e.props.bodyColumns - 6))}</Text>}
          <Box flexDirection="row">
            <Text backgroundColor={badgeColor} color={BADGE_TEXT} bold>
              {badge}
            </Text>
            <Text> </Text>
            <Button
              key={`pick-${idea.id}`}
              label={idea.text}
              plain
              dimColor={current === 'trash'}
              onPress={() => void select($, idea.id)}
            />
            {hasBody && <Text color={FAINT}> ¶</Text>}
            <Text color={FAINT}> · {relativeTime(idea.updatedAt, now)}</Text>
          </Box>
          {isChosen && hasBody && !isEditingThis && (
            <Box marginLeft={5} marginTop={1}>
              <Text color={BODY_COLOR} wrap="wrap">
                {idea.body}
              </Text>
            </Box>
          )}
          {isChosen && !hasBody && !isEditingThis && current === 'list' && (
            <Box marginLeft={5}>
              <Text color={FAINT} italic>
                No details yet. Press Edit to add some.
              </Text>
            </Box>
          )}
          {isChosen && (
            <Box marginLeft={5} marginTop={1}>
              <Text color={FAINT}>
                added {formatStamp(idea.createdAt)}
                {idea.updatedAt !== idea.createdAt ? ` · updated ${formatStamp(idea.updatedAt)}` : ''}
              </Text>
            </Box>
          )}
          {isChosen && isEditingThis && editor(idea, edit.round)}
          {isChosen && !isEditingThis && (
            <Box marginTop={1} marginBottom={1}>
              {current === 'list' ? listActions(idea, index) : binActions(idea)}
            </Box>
          )}
        </Box>
      )
    }

    const emptyText: Record<Bin, string> = {
      list: 'The jar is empty. Drop an idea in above, or use /idea-jar <title> | <details>.',
      done: 'Nothing shipped yet. Tick an idea ✔ Done to see it here.',
      archived: 'No archived ideas.',
      trash: 'Trash is empty.',
    }

    return (
      <Box flexDirection="column" paddingX={1} backgroundColor={PANE_BG} minHeight={e.props.scroll.bodyRows}>
        {header}
        <Box marginTop={1}>
          <Text dimColor>{'─'.repeat(Math.max(10, e.props.bodyColumns - 2))}</Text>
        </Box>
        {tabs}

        {current === 'list' && Input !== undefined && (
          <Box flexDirection="column" marginTop={1}>
            <Text color={ACCENT} bold>
              ✦ New idea
            </Text>
            <Box borderStyle="round" borderColor={ACCENT} paddingX={1}>
              <Input
                key={`add-${addRound}`}
                placeholder="Idea title, or title | details (Enter adds)"
                submitLabel="Add"
                onSubmit={value => void addFromPane($, value)}
              />
            </Box>
          </Box>
        )}

        <Box flexDirection="column" marginTop={1}>
          <Text bold color={BIN_COLOR[current]}>
            {BIN_ICON[current]} {BIN_LABEL[current]}
          </Text>
          <Box flexDirection="column" borderStyle="round" borderColor={FAINT} paddingX={1}>
            {shown.length === 0 && <Text dimColor>{emptyText[current]}</Text>}
            {shown.map((idea, index) => row(idea, index))}
          </Box>
          {shown.length > 0 && chosen === null && (
            <Text color={FAINT} italic>
              Click an idea (or Tab to it and press Enter) for its details and actions.
            </Text>
          )}
        </Box>
      </Box>
    )
  })
}
