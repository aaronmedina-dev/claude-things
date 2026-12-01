import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Assumption, Verdict } from '../types'
import { checkSubmit, correctionPrompt, parseAssumptions, parseToggle, reviewPrompt, submitSummary, toAssumptions } from './lib'

const PANE = 'assumptions'
// The marks the rizz-progress panel uses: a tick for done, a cross for failed, a ring for waiting.
const MARK: Record<Verdict, { glyph: string; color: string }> = {
  correct: { glyph: '✓', color: '#5fbf8f' },
  wrong: { glyph: '✗', color: '#D0453F' },
  unset: { glyph: '○', color: '#D9A520' },
}
const TITLE = 'Assumptions'

const review = atom({ plugin: 'assumption-review', key: 'review' } as const, null)
const isChecking = atom({ plugin: 'assumption-review', key: 'isChecking' } as const, false)
const isEnabledHere = atom({ plugin: 'assumption-review', key: 'isEnabled' } as const, null)

async function attentionPath($: EngineInterface): Promise<string | undefined> {
  const home = await $.env.get('HOME')
  return home === undefined ? undefined : `${home}/.claude/session-monitor/attention/${await $.session.id()}.json`
}

// The session-monitor mod reads this flag to list the session as needing you while the review is open.
async function flagAttention($: EngineInterface, count: number): Promise<void> {
  const path = await attentionPath($)
  if (path === undefined) return
  const reason = `${count} assumption${count === 1 ? '' : 's'} to review`
  await $.fs.write(path, JSON.stringify({ sessionId: await $.session.id(), reason, since: Date.now() }))
}

async function clearAttention($: EngineInterface): Promise<void> {
  const path = await attentionPath($)
  if (path !== undefined) await $.process.run(['rm', '-f', path])
}

async function collect($: EngineInterface, turnId: string, answer: string): Promise<void> {
  await update($, isChecking, () => true)
  $.ui.status('checking assumptions…')
  try {
    const reply = await $.model.fork({ prompt: reviewPrompt(answer) })
    const texts = reply.isAnswered ? parseAssumptions(reply.text) : []
    if (texts.length === 0) {
      await update($, review, () => null)
      await clearAttention($)
      return
    }
    await update($, review, () => ({ turnId, items: toAssumptions(turnId, texts) }))
    await flagAttention($, texts.length)
    const opened = await $.ui.open({ id: PANE, title: TITLE })
    if (!opened.isPlaced) {
      $.ui.toast(`${texts.length} assumption${texts.length === 1 ? '' : 's'} to review: run /assumptions`)
    }
  } finally {
    $.ui.status(undefined)
    await update($, isChecking, () => false)
  }
}

async function isEnabledNow($: EngineInterface, isEnabledByDefault: boolean): Promise<boolean> {
  return (await read($, isEnabledHere)) ?? isEnabledByDefault
}

async function setItem(
  $: EngineInterface,
  id: string,
  change: Partial<Pick<Assumption, 'verdict' | 'correction' | 'isEditing' | 'editRound'>>,
) {
  await update($, review, current =>
    current === null
      ? null
      : { ...current, items: current.items.map(item => (item.id === id ? { ...item, ...change } : item)) },
  )
}

// Tags every assumption not already marked wrong as correct, so a wrong one and its correction
// are never overwritten by one press.
async function markRestCorrect($: EngineInterface) {
  await update($, review, current =>
    current === null
      ? null
      : { ...current, items: current.items.map(item => (item.verdict === 'wrong' ? item : { ...item, verdict: 'correct' as const })) },
  )
}

async function submit($: EngineInterface): Promise<void> {
  const current = await read($, review)
  if (current === null) return
  const check = checkSubmit(current.items)
  if (!check.isReady) {
    $.ui.toast(check.problem)
    return
  }
  const prompt = correctionPrompt(current.items)
  await update($, review, () => null)
  await clearAttention($)
  await $.ui.close({ id: PANE })
  if (prompt === undefined) {
    $.ui.toast('All assumptions confirmed')
    return
  }
  const wrong = current.items.filter(item => item.verdict === 'wrong').length
  $.ui.toast(`Rerunning with ${wrong} correction${wrong === 1 ? '' : 's'}`)
  await $.prompt.submit({ text: prompt, asUser: true })
}

async function dismiss($: EngineInterface): Promise<void> {
  await update($, review, () => null)
  await clearAttention($)
  await $.ui.close({ id: PANE })
}

export const register: Register = (on, options) => {
  const isEnabledByDefault = options.enabled !== false

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'assumptions',
      description:
        'Review the assumptions from the last task: tag each Correct or Wrong, type a correction for wrong ones, ' +
        'then Submit to have the task redone with your corrections. Opens by itself after each task.',
    })

    await $.command.register({
      name: 'review-assumptions',
      description:
        'Turn the assumption review after each task on or off for this session (on by default). No argument shows the current state.',
      argumentHint: '[on|off]',
      immediate: true,
    })

    return next(e)
  })

  on('session.end', async ($, e, next) => {
    await clearAttention($)

    return next(e)
  })

  on('command.run', { command: 'review-assumptions' }, async ($, e) => {
    const toggle = parseToggle(e.args)
    if (toggle.kind === 'usage') return { text: 'Usage: /review-assumptions [on|off]' }
    if (toggle.kind === 'status') {
      return { text: `Assumption review is ${(await isEnabledNow($, isEnabledByDefault)) ? 'on' : 'off'} for this session.` }
    }
    await update($, isEnabledHere, () => toggle.isEnabled)
    if (!toggle.isEnabled) await dismiss($)

    return {
      text: toggle.isEnabled
        ? 'Assumption review is on: finished tasks will be checked for assumptions.'
        : 'Assumption review is off for this session. Turn it back on with /review-assumptions on.',
    }
  })

  on('command.run', { command: 'assumptions' }, async $ => {
    const current = await read($, review)
    if (current === null) {
      return { text: (await read($, isChecking)) ? 'Still checking the last task for assumptions.' : 'No assumptions to review.' }
    }
    await $.ui.open({ id: PANE, title: TITLE, focus: true })

    return { text: `${current.items.length} assumption${current.items.length === 1 ? '' : 's'} to review.` }
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    const isMainAnswer = e.reason === 'answer' && !e.isAborted && e.agentId === undefined
    if (isMainAnswer && e.answer.trim() !== '' && (await isEnabledNow($, isEnabledByDefault))) {
      const { turnId, answer } = e
      $.clock.after(1, () => void collect($, turnId, answer))
    }

    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const Input = 'Input' in ui ? ui.Input : undefined

    const current = await read($, review)
    if (current === null) {
      return <Text dimColor>{(await read($, isChecking)) ? 'Checking the last task…' : 'No assumptions to review.'}</Text>
    }

    const tagged = current.items.filter(item => item.verdict !== 'unset').length
    const wrong = current.items.filter(item => item.verdict === 'wrong').length
    const verdictButton = (item: Assumption, verdict: Exclude<Verdict, 'unset'>, label: string) => {
      const isChosen = item.verdict === verdict
      return (
        <Button
          key={`${verdict}-${item.id}`}
          variant="secondary"
          {...(isChosen || item.verdict === 'unset' ? {} : { dimColor: true })}
          onPress={() =>
            void setItem(
              $,
              item.id,
              verdict === 'wrong' && item.verdict !== 'wrong' && item.correction.trim() === ''
                ? { verdict, isEditing: true, editRound: item.editRound + 1 }
                : { verdict },
            )
          }
        >
          <Text color={isChosen ? MARK[verdict].color : undefined} bold={isChosen}>
            {MARK[verdict].glyph} {label}
          </Text>
        </Button>
      )
    }

    // Each assumption is a card: its mark and sentence in the theme's own text colour (a confirmed one dimmed,
    // so the eye goes to what is open or wrong), the two verdicts under it, and for a wrong one, the correction.
    const card = (item: Assumption, index: number) => {
      const mark = MARK[item.verdict]
      const isWrong = item.verdict === 'wrong'
      const isAsking = isWrong && Input !== undefined && (item.isEditing || item.correction.trim() === '')
      return (
        <Box
          key={item.id}
          flexDirection="column"
          gap="sm"
          borderStyle="round"
          {...(isWrong ? { borderColor: mark.color } : { borderDimColor: true })}
          paddingX="sm"
          paddingTop="xs"
          paddingBottom="sm"
        >
          {/* The mark inside the sentence's own Text: a row of two children wraps the mark onto a line of its own on a desktop. */}
          <Text wrap="wrap">
            <Text color={mark.color} bold>
              {mark.glyph}
            </Text>{' '}
            <Text dimColor={item.verdict === 'correct'}>
              {index + 1}. {item.text}
            </Text>
          </Text>
          <Box flexDirection="row" gap="sm">
            {verdictButton(item, 'correct', 'Correct')}
            {verdictButton(item, 'wrong', 'Wrong')}
          </Box>
          {isAsking && Input !== undefined && (
            <Box flexDirection="column" gap="xs">
              <Text dimColor>What is right instead? Leave it empty and Claude will ask you.</Text>
              <Input
                key={`fix-${item.id}-${item.editRound}`}
                value={item.correction}
                placeholder="Type the correction"
                submitLabel="save"
                rows={3}
                autoFocus
                onInput={value => void setItem($, item.id, { correction: value })}
                onSubmit={value =>
                  void setItem($, item.id, {
                    correction: value.trim() === '' ? item.correction : value,
                    isEditing: false,
                  })
                }
              />
            </Box>
          )}
          {isWrong && !isAsking && item.correction.trim() !== '' && (
            <Box flexDirection="row" gap="sm">
              <Box flexGrow={1} flexShrink={1}>
                <Text wrap="wrap">
                  <Text bold>Correction: </Text>
                  {item.correction.trim()}
                </Text>
              </Box>
              <Button
                key={`edit-${item.id}`}
                label="Edit"
                variant="secondary"
                onPress={() => void setItem($, item.id, { isEditing: true, editRound: item.editRound + 1 })}
              />
            </Box>
          )}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap="md">
        <Box flexDirection="column" gap="xs">
          <Text bold>Assumptions from the last task</Text>
          <Text dimColor>
            {tagged} of {current.items.length} reviewed{wrong > 0 ? ` · ${wrong} wrong` : ''}
          </Text>
        </Box>
        {tagged < current.items.length ? (
          <Box flexDirection="row" gap="sm" alignItems="center">
            <Button
              key="all-correct"
              label={wrong > 0 ? 'Rest correct' : 'All correct'}
              hotkey="a"
              variant="secondary"
              onPress={() => void markRestCorrect($)}
            />
            <Text dimColor>{wrong > 0 ? 'every one not tagged Wrong becomes Correct' : 'tags every one Correct'}</Text>
          </Box>
        ) : null}

        {current.items.map(card)}

        <Box flexDirection="column" gap="sm">
          <Text dimColor wrap="wrap">
            {submitSummary(current.items)}
          </Text>
          <Box flexDirection="row" gap="sm">
            <Button
              key="submit"
              label={wrong > 0 ? 'Submit and rerun' : 'Submit'}
              hotkey="s"
              variant="primary"
              onPress={() => void submit($)}
            />
            <Button key="dismiss" label="Dismiss" role="dismiss" variant="secondary" onPress={() => void dismiss($)} />
          </Box>
        </Box>
      </Box>
    )
  })
}
