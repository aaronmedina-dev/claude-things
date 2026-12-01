import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { ContentHit, HistoryEntry } from '../types'
import {
  formatAge,
  groupByDay,
  isSessionTranscript,
  matchOffset,
  matchesQuery,
  openFolderArgv,
  parseLivePids,
  queryWords,
  registryEntry,
  resumeCommand,
  sessionMonitorOpenWith,
  sessionsHoldingAll,
  shortPath,
  snippetAround,
  summarizeTranscript,
  titleOf,
} from './lib'
import type { TranscriptSummary } from './lib'

const PANE = 'history'
const SEARCH_KEY = 'history-search'
const PANE_BG = '#333333'
const TITLE = 'History'
const ACCENT = '#14B8A6'
const RUNNING_COLOR = 'blue'
const SELF_BADGE_TEXT = '#1E1E1E'
const REFRESH_MS = 10_000
const CHUNK_BYTES = 64 * 1024
const MAX_HEAD_BYTES = 512 * 1024
const MAX_PARSED = 100
const DEFAULT_LIMIT = 40
const GREP_TIMEOUT_MS = 30_000
const MAX_SNIPPETS = 60
// The stretch of transcript cut out around a hit to quote it: its bytes in all, and those before the hit.
const SNIPPET_BYTES = 480
const SNIPPET_BYTES_BEFORE = 160

const entries = atom({ plugin: 'history', key: 'entries' } as const, [])
const query = atom({ plugin: 'history', key: 'query' } as const, '')
const checkedAt = atom({ plugin: 'history', key: 'checkedAt' } as const, 0)
const isScanning = atom({ plugin: 'history', key: 'isScanning' } as const, false)
const selected = atom({ plugin: 'history', key: 'selected' } as const, null)
const contentQuery = atom({ plugin: 'history', key: 'contentQuery' } as const, '')
const contentHits = atom({ plugin: 'history', key: 'contentHits' } as const, {})
const isSearchingContents = atom({ plugin: 'history', key: 'isSearchingContents' } as const, false)
const searchSubmits = atom({ plugin: 'history', key: 'searchSubmits' } as const, 0)

type Transcript = { path: string; sessionId: string; mtimeMs: number; size: number }

// Summaries by transcript path, kept until the file's mtime or size changes.
const cache = new Map<string, { mtimeMs: number; size: number; summary: TranscriptSummary }>()
let isRefreshing = false
// Set when a refresh is asked for while one runs (a transcript search finishing), so it runs again.
let isRefreshQueued = false

async function listTranscripts($: EngineInterface, home: string): Promise<Transcript[]> {
  const root = `${home}/.claude/projects`
  if (!(await $.fs.exists(root))) return []
  const found: Transcript[] = []
  for (const dir of await $.fs.list(root)) {
    if (dir.kind !== 'dir') continue
    const files = await $.fs.list(`${root}/${dir.name}`).catch(() => [])
    for (const file of files) {
      if (file.kind !== 'file' || !isSessionTranscript(`${dir.name}/${file.name}`)) continue
      found.push({
        path: `${root}/${dir.name}/${file.name}`,
        sessionId: file.name.slice(0, -'.jsonl'.length),
        mtimeMs: file.mtimeMs,
        size: file.size,
      })
    }
  }
  return found.sort((a, b) => b.mtimeMs - a.mtimeMs)
}

// $.fs.read takes whole files only (and none over 4 MiB), so the ends of a big transcript are cut
// out with head and tail, each given its arguments directly with no shell.
async function readEnd($: EngineInterface, which: 'head' | 'tail', path: string, bytes: number): Promise<string> {
  const run = await $.process.run([which, '-c', String(bytes), path], { timeoutMs: 5000 })
  return run.stdout
}

// A pasted image can fill the first chunk on its own, leaving the folder and start time beyond it,
// so the head grows (up to MAX_HEAD_BYTES) until both are found.
async function summarize($: EngineInterface, transcript: Transcript): Promise<TranscriptSummary> {
  const { path, size } = transcript
  if (size <= CHUNK_BYTES * 2) {
    const whole = await $.fs.read(path)
    return summarizeTranscript(whole, whole)
  }
  const tail = await readEnd($, 'tail', path, CHUNK_BYTES)
  let headBytes = CHUNK_BYTES
  for (;;) {
    const summary = summarizeTranscript(await readEnd($, 'head', path, Math.min(headBytes, size)), tail)
    const isComplete = summary.cwd !== undefined && summary.startedAt !== undefined
    if (isComplete || headBytes >= MAX_HEAD_BYTES || headBytes >= size) return summary
    headBytes *= 2
  }
}

async function summaryOf($: EngineInterface, transcript: Transcript): Promise<TranscriptSummary | undefined> {
  const cached = cache.get(transcript.path)
  if (cached !== undefined && cached.mtimeMs === transcript.mtimeMs && cached.size === transcript.size) {
    return cached.summary
  }
  try {
    const summary = await summarize($, transcript)
    cache.set(transcript.path, { mtimeMs: transcript.mtimeMs, size: transcript.size, summary })
    return summary
  } catch {
    // Removed between the listing and the read; gone from the next listing too.
    return undefined
  }
}

// Ids of the sessions whose process is still alive, from the session registry.
async function runningIds($: EngineInterface, home: string): Promise<Set<string>> {
  const dir = `${home}/.claude/sessions`
  if (!(await $.fs.exists(dir))) return new Set()
  const registered: { pid: number; sessionId: string }[] = []
  for (const file of await $.fs.list(dir)) {
    if (file.kind !== 'file' || !file.name.endsWith('.json')) continue
    const entry = registryEntry(await $.fs.read(`${dir}/${file.name}`).catch(() => ''))
    if (entry !== undefined) registered.push(entry)
  }
  if (registered.length === 0) return new Set()
  const ps = await $.process.run(['ps', '-o', 'pid=', '-p', registered.map(r => r.pid).join(',')], { timeoutMs: 5000 })
  const live = parseLivePids(ps.stdout)
  return new Set(registered.filter(r => live.has(r.pid)).map(r => r.sessionId))
}

async function refresh($: EngineInterface): Promise<void> {
  if (isRefreshing) {
    isRefreshQueued = true
    return
  }
  isRefreshing = true
  isRefreshQueued = false
  await update($, isScanning, () => true)
  try {
    const home = await $.env.get('HOME')
    if (home === undefined) return
    const selfId = await $.session.id()
    // The newest sessions, plus any older ones a transcript search found.
    const hitIds = new Set(Object.keys(await read($, contentHits)))
    const newest = (await listTranscripts($, home)).filter((t, i) => i < MAX_PARSED || hitIds.has(t.sessionId))
    const keep = new Set(newest.map(t => t.path))
    for (const path of cache.keys()) if (!keep.has(path)) cache.delete(path)
    const running = await runningIds($, home)

    const found: HistoryEntry[] = []
    for (const transcript of newest) {
      const summary = await summaryOf($, transcript)
      const title = summary === undefined ? '' : titleOf(summary)
      if (summary?.cwd === undefined || title === '') continue
      found.push({
        sessionId: transcript.sessionId,
        cwd: summary.cwd,
        shortCwd: shortPath(summary.cwd, home),
        title,
        lastPrompt: summary.lastPrompt ?? '',
        startedAt: summary.startedAt ?? transcript.mtimeMs,
        lastActiveAt: Math.max(summary.lastActiveAt ?? 0, transcript.mtimeMs),
        isRunning: running.has(transcript.sessionId),
        isSelf: transcript.sessionId === selfId,
        resumeCommand: resumeCommand(summary.cwd, transcript.sessionId),
      })
    }
    await update($, entries, () => found.sort((a, b) => b.lastActiveAt - a.lastActiveAt))
    await update($, checkedAt, () => Date.now())
  } catch {
    // A failed listing keeps the last good list.
  } finally {
    isRefreshing = false
    await update($, isScanning, () => false)
  }
  if (isRefreshQueued) await refresh($)
}

// The files under projects/ holding `word`, any case, relative to it. grep exits 1 for none.
async function filesHolding($: EngineInterface, root: string, word: string): Promise<string[]> {
  const run = await $.process.run(['grep', '-rliF', '--include=*.jsonl', '-e', word, root], { timeoutMs: GREP_TIMEOUT_MS })
  if (run.exitCode > 1) throw new Error(run.stderr.trim() || `grep exited ${run.exitCode}`)
  return run.stdout
    .split('\n')
    .filter(path => path.startsWith(`${root}/`))
    .map(path => path.slice(root.length + 1))
}

/*
 * The first hit of `word` in a transcript, quoted in context. A grep pattern that asks for the
 * context itself (`.{0,70}word.{0,70}`) takes seconds per megabyte, so grep only says where the
 * fixed string first is and dd cuts that stretch out, each given its arguments directly with no shell.
 */
async function quoteFirstHit($: EngineInterface, path: string, word: string): Promise<string> {
  const found = await $.process.run(['grep', '-m1', '-obiF', '-e', word, path], { timeoutMs: 5000 })
  const offset = matchOffset(found.stdout)
  if (offset === undefined) return ''
  const skip = Math.max(0, offset - SNIPPET_BYTES_BEFORE)
  const cut = await $.process.run(['dd', `if=${path}`, 'bs=1', `skip=${skip}`, `count=${SNIPPET_BYTES}`], { timeoutMs: 5000 })
  return snippetAround(cut.stdout, word)
}

/*
 * Titles and last prompts are all the pane keeps, so a word said only mid-session (or only inside a
 * subagent or workflow) is found by reading every transcript in full. That is grep's job, run once
 * per word on Enter rather than on every keystroke.
 */
async function searchContents($: EngineInterface, text: string): Promise<void> {
  const words = queryWords(text)
  await update($, contentQuery, () => text)
  if (words.length === 0) {
    await update($, contentHits, () => ({}))
    return
  }
  await update($, isSearchingContents, () => true)
  try {
    const home = await $.env.get('HOME')
    if (home === undefined) return
    const root = `${home}/.claude/projects`
    if (!(await $.fs.exists(root))) return
    const filesPerWord: string[][] = []
    for (const word of words) filesPerWord.push(await filesHolding($, root, word))
    const hits: Record<string, ContentHit> = {}
    let quoted = 0
    for (const [id, { file, isMain }] of sessionsHoldingAll(filesPerWord)) {
      let snippet = ''
      if (quoted < MAX_SNIPPETS) {
        quoted += 1
        snippet = await quoteFirstHit($, `${root}/${file}`, words[0] ?? '').catch(() => '')
      }
      hits[id] = { snippet, isInSubagent: !isMain }
    }
    // A newer search may have started while this one ran; only the latest one's words count.
    if ((await read($, contentQuery)) !== text) return
    await update($, contentHits, () => hits)
  } catch (error) {
    $.ui.toast(`Transcript search failed: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    await update($, isSearchingContents, () => false)
  }
  await refresh($)
}

async function isPaneOpen($: EngineInterface): Promise<boolean> {
  return (await $.ui.panes()).some(pane => pane.id === PANE)
}

// A drawing must not fail over this, so settings that cannot be read mean Finder.
async function openWithCommand($: EngineInterface, own: string): Promise<string> {
  if (own.trim() !== '') return own
  return sessionMonitorOpenWith(await $.settings.read().catch(() => undefined))
}

async function openFolder($: EngineInterface, folder: string, command: string): Promise<void> {
  if (!(await $.fs.exists(folder))) {
    $.ui.toast(`${folder} no longer exists`)
    return
  }
  const argv = openFolderArgv(command, folder)
  const app = command.trim() === '' ? 'Finder' : (argv[0] ?? 'Finder')
  try {
    let run = await $.process.run(argv, { timeoutMs: 15000 }).catch(() => undefined)
    if (run === undefined || (run.exitCode !== 0 && command.trim() !== '')) {
      // GUI launchers like `code` often live only on the login shell's PATH.
      run = await $.process.run(['/bin/zsh', '-lc', '"$@"', 'open-folder', ...argv], { timeoutMs: 15000 })
    }
    if (run.exitCode === 0) {
      $.ui.toast(`Opened ${folder} in ${app}`)
      return
    }
    $.ui.toast(`${app} could not open ${folder}: ${run.stderr.trim() || `exit ${run.exitCode}`}; opening in Finder`)
  } catch {
    $.ui.toast(`Could not run "${command}"; opening ${folder} in Finder`)
  }
  await $.process.run(['open', folder], { timeoutMs: 15000 })
}

async function copyResume($: EngineInterface, entry: HistoryEntry, surface: Parameters<EngineInterface['ui']['copy']>[0]['surface']) {
  const copied = await $.ui.copy(surface === undefined ? { text: entry.resumeCommand } : { text: entry.resumeCommand, surface })
  $.ui.toast(copied.isCopied ? `Copied: ${entry.resumeCommand}` : `Could not copy (${copied.reason}): ${entry.resumeCommand}`)
}

export const register: Register = (on, options) => {
  const ownOpenWith = typeof options.openFolderWith === 'string' ? options.openFolderWith : ''
  const limit = typeof options.limit === 'number' && options.limit > 0 ? Math.min(Math.floor(options.limit), MAX_PARSED) : DEFAULT_LIMIT

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'history',
      description:
        'Recent Claude sessions, running or ended, grouped by day. /history <words> opens it searching for them, ' +
        'inside every transcript too (Enter in the search box does the same). ' +
        'Click a session (or Tab to it) for its last prompt, Copy resume command (c) and Open folder (o); ' +
        'click its ↗ path to open the folder (the "Open folders with" command in /config, else Finder).',
      argumentHint: '[words]',
    })
    $.clock.every(REFRESH_MS, () => {
      void isPaneOpen($).then(isOpen => {
        if (isOpen) void refresh($)
      })
    })

    return next(e)
  })

  on('command.run', { command: 'history' }, async ($, e) => {
    await update($, query, () => e.args.trim())
    await update($, selected, () => null)
    const opened = await $.ui.open({ id: PANE, title: TITLE, focus: true })
    void refresh($)
    void searchContents($, e.args.trim())

    return {
      text: opened.isPlaced
        ? 'History opened: type to filter titles, Enter to search inside transcripts, click a session for its actions, Esc back to the prompt.'
        : 'History is open but not placed yet: widen the terminal to show it.',
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const Input = 'Input' in ui ? ui.Input : undefined

    const all = await read($, entries)
    const words = await read($, query)
    // The terminal empties a field on Enter and draws `value` in it again only once that changes, so
    // the words searched for would give way to the placeholder. Each Enter moves the box to a new
    // key instead: a new field, which holds them.
    const submits = await read($, searchSubmits)
    const searchKey = submits === 0 ? SEARCH_KEY : `${SEARCH_KEY}-${submits}`
    const chosen = await read($, selected)
    const isLoading = await read($, isScanning)
    const now = (await read($, checkedAt)) || Date.now()
    const isContentCurrent = words.trim() !== '' && (await read($, contentQuery)) === words
    const hits: Record<string, ContentHit> = isContentCurrent ? await read($, contentHits) : {}
    const isSearching = isContentCurrent && (await read($, isSearchingContents))
    const shown = all.filter(entry => matchesQuery(entry, words) || entry.sessionId in hits).slice(0, limit)
    const byContent = shown.filter(entry => entry.sessionId in hits).length
    const openWith = await openWithCommand($, ownOpenWith)
    const opener = openWith.trim() === '' ? 'Finder' : openWith.trim()

    const contentNote =
      words.trim() === ''
        ? ''
        : isSearching
          ? ' · searching inside transcripts…'
          : isContentCurrent
            ? ` · ${byContent} found inside transcripts`
            : ' · Enter to search inside transcripts too'
    const status =
      all.length === 0
        ? isLoading
          ? 'Reading session transcripts…'
          : 'No session transcripts found.'
        : shown.length === 0
          ? `No sessions match “${words}”${contentNote}.`
          : `${shown.length} session${shown.length === 1 ? '' : 's'}${words === '' ? '' : ` matching “${words}”`}${contentNote}`

    const row = (entry: HistoryEntry) => {
      const isOpen = chosen === entry.sessionId
      return (
        <Box key={`row-${entry.sessionId}`} flexDirection="column" marginTop={1} marginLeft={2}>
          <Box flexDirection="row">
            <Button
              key={`expand-${entry.sessionId}`}
              label={isOpen ? '▾' : '▸'}
              plain
              onPress={() => void update($, selected, current => (current === entry.sessionId ? null : entry.sessionId))}
            />
            <Text> </Text>
            {entry.isSelf && (
              <Text>
                <Text backgroundColor={ACCENT} color={SELF_BADGE_TEXT} bold>
                  {' THIS '}
                </Text>
                <Text> </Text>
              </Text>
            )}
            {entry.isRunning && !entry.isSelf && (
              <Text color={RUNNING_COLOR} bold>
                {'◐ running '}
              </Text>
            )}
            <Button
              key={`title-${entry.sessionId}`}
              label={entry.title}
              plain
              onPress={() => void update($, selected, current => (current === entry.sessionId ? null : entry.sessionId))}
            />
          </Box>
          <Box flexDirection="row" marginLeft={2}>
            <Button
              key={`folder-${entry.sessionId}`}
              label={`↗ ${entry.shortCwd}`}
              plain
              onPress={() => void openFolder($, entry.cwd, openWith)}
            />
            <Text dimColor> · {formatAge(entry.lastActiveAt, now)} ago</Text>
          </Box>
          {hits[entry.sessionId] !== undefined && !matchesQuery(entry, words) && (
            <Box marginLeft={2}>
              <Text dimColor wrap="truncate-end">
                {hits[entry.sessionId]?.isInSubagent ? '≈ in a subagent: ' : '≈ '}
                {hits[entry.sessionId]?.snippet || 'found in the transcript'}
              </Text>
            </Box>
          )}
          {isOpen && (
            <Box flexDirection="column" marginLeft={2}>
              {entry.lastPrompt !== '' && entry.lastPrompt !== entry.title && (
                <Text dimColor wrap="wrap">
                  ↳ {entry.lastPrompt}
                </Text>
              )}
              <Text color={ACCENT} wrap="truncate-middle">
                {entry.resumeCommand}
              </Text>
              <Box flexDirection="row" gap={1}>
                <Button
                  key={`copy-${entry.sessionId}`}
                  label="Copy resume command"
                  hotkey="c"
                  variant="primary"
                  onPress={press => void copyResume($, entry, press.surface)}
                />
                <Button
                  key={`open-${entry.sessionId}`}
                  label={`Open folder in ${opener}`}
                  hotkey="o"
                  onPress={() => void openFolder($, entry.cwd, openWith)}
                />
              </Box>
            </Box>
          )}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" paddingX={1} backgroundColor={PANE_BG} minHeight={e.props.scroll.bodyRows}>
        <Text bold color={ACCENT}>
          H I S T O R Y
        </Text>
        {Input !== undefined && (
          <Box borderStyle="round" borderColor={ACCENT} paddingX={1} marginTop={1}>
            <Input
              key={searchKey}
              autoFocus
              value={words}
              placeholder="Filter titles, prompts and folders · Enter searches inside transcripts…"
              onInput={value => void update($, query, () => value)}
              onSubmit={value => {
                const words = value.trim()
                void update($, query, () => words)
                  .then(() => update($, searchSubmits, count => count + 1))
                  .then(() => searchContents($, words))
              }}
            />
          </Box>
        )}
        <Text dimColor>{status}</Text>
        {groupByDay(shown, Date.now()).map(group => (
          <Box key={`day-${group.label}`} flexDirection="column" marginTop={1}>
            <Text bold>
              <Text color={ACCENT}>▍</Text>
              {group.label}
            </Text>
            {group.entries.map(row)}
          </Box>
        ))}
      </Box>
    )
  })
}
