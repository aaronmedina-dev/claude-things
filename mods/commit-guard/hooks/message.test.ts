import { describe, expect, test } from 'claude-code/testing'

import { messageRows, parseVisibility, reviewFiles, reviewReason, summary } from './lib'
import { checkMessage, commitMessage, draftPr, numstatSize, planPr, prText, unwrapMessage, wordBudget } from './message'
import type { MessageOptions } from './message'

const COMMIT: MessageOptions = { action: 'commit', flagMentions: true }
const labels = (text: string, options: MessageOptions = COMMIT) => checkMessage('Commit message', text, options).map(f => f.label)
// A heredoc message, as Claude passes one.
const heredoc = (text: string) => `git commit -m "$(cat <<'EOF'\n${text}\nEOF\n)"`

describe('where the message is', () => {
  test('reads -m texts, heredocs, clusters and files', () => {
    expect(commitMessage('git commit -m "Fix build"')).toEqual([{ text: 'Fix build' }])
    expect(commitMessage('git add . && git commit -am wip -m "second"')).toEqual([{ text: 'wip' }, { text: 'second' }])
    expect(commitMessage('git commit --message=one -F notes.txt')).toEqual([{ text: 'one' }, { file: 'notes.txt' }])
    expect(commitMessage(heredoc('Add login\n\nKeeps the session.'))).toEqual([{ text: 'Add login\n\nKeeps the session.' }])
    expect(unwrapMessage('plain')).toBe('plain')
  })

  test('finds nothing new to check when the message is reused or there is no commit', () => {
    expect(commitMessage('git commit --amend --no-edit')).toBe(undefined)
    expect(commitMessage('git commit -C HEAD')).toBe(undefined)
    expect(commitMessage('git status')).toBe(undefined)
    expect(commitMessage('git commit')).toEqual([])
  })

  test('reads gh pr create and edit, in a cd', () => {
    expect(planPr('cd app && gh pr create --title "Add login" --body "Adds it." --base develop')).toEqual({
      dir: 'app',
      sub: 'create',
      title: 'Add login',
      body: { text: 'Adds it.' },
      base: 'develop',
    })
    expect(planPr('gh pr edit 12 -F body.md')).toEqual({ sub: 'edit', body: { file: 'body.md' } })
    expect(planPr('gh pr view 12')).toBe(undefined)
    expect(planPr('git commit -m x')).toBe(undefined)
  })
})

describe('draft PRs', () => {
  test('adds --draft right after gh pr create, keeping the rest as written', () => {
    expect(draftPr('gh pr create --title "Add login" --body "Adds it."')).toEqual({
      kind: 'rewrite',
      command: 'gh pr create --draft --title "Add login" --body "Adds it."',
    })
    expect(draftPr('cd app && GH_HOST=x gh pr create -B develop')).toEqual({
      kind: 'rewrite',
      command: 'cd app && GH_HOST=x gh pr create --draft -B develop',
    })
    const body = `gh pr create --title T --body "$(cat <<'EOF'\nRun gh pr create later.\nEOF\n)"`
    expect(draftPr(body)).toEqual({ kind: 'rewrite', command: body.replace('gh pr create', 'gh pr create --draft') })
  })

  test('adds --draft to the gh pr create that runs, not to an earlier mention of it', () => {
    expect(draftPr('git commit -m "Note: gh pr create needs a body" && gh pr create -t T')).toEqual({
      kind: 'rewrite',
      command: 'git commit -m "Note: gh pr create needs a body" && gh pr create --draft -t T',
    })
    expect(draftPr("echo 'gh pr create' && gh pr create -t T")).toEqual({
      kind: 'rewrite',
      command: "echo 'gh pr create' && gh pr create --draft -t T",
    })
    expect(draftPr('echo gh pr create; gh pr create -t T')).toEqual({
      kind: 'rewrite',
      command: 'echo gh pr create; gh pr create --draft -t T',
    })
  })

  test('leaves drafts, --web and other commands alone', () => {
    expect(draftPr('gh pr create --draft -t T')).toEqual({ kind: 'ok' })
    expect(draftPr('gh pr create -d -t T')).toEqual({ kind: 'ok' })
    expect(draftPr('gh pr create --web')).toEqual({ kind: 'ok' })
    expect(draftPr('gh pr edit 12 --title T')).toEqual({ kind: 'ok' })
    expect(draftPr('gh pr ready 12')).toEqual({ kind: 'ok' })
    expect(draftPr('echo "gh pr create"')).toEqual({ kind: 'ok' })
  })

  test('refuses a ready PR asked for outright', () => {
    expect(draftPr('gh pr create --draft=false -t T').kind).toBe('refuse')
  })
})

describe('AI traces', () => {
  test('attribution is flagged even where AI is the subject', () => {
    const quiet: MessageOptions = { action: 'commit', flagMentions: false }
    expect(labels('Fix build\n\nCo-Authored-By: Claude Opus <noreply@anthropic.com>', quiet)).toEqual(['AI co-author trailer'])
    expect(labels('Generated with [Claude Code](https://claude.com/claude-code)', quiet)).toContain('Authorship line: "Generated with [Claude Code]"')
    expect(labels('Fix build\n\nWritten by the installer', quiet)).toEqual([])
    expect(labels('Teach the assistant to review commits', quiet)).toEqual([])
    expect(labels('Make Claude review commits', quiet)).toEqual([])
  })

  test('bare mentions are flagged elsewhere', () => {
    expect(labels('Use an LLM to tag products')).toEqual(['Mentions AI: "LLM"'])
    expect(labels('Add AI search')).toEqual(['Mentions AI: "AI"'])
    expect(labels('Fix said typo')).toEqual([])
  })

  test('typography and stock wording are flagged, plain text is not', () => {
    expect(labels('Fix cache — it was stale')).toEqual(['Em dash'])
    expect(labels('Pages 1–3 and “quotes”')).toEqual(['En dash', 'Curly quotes'])
    expect(labels('Ship it 🚀')).toEqual(['Emoji 🚀'])
    expect(labels('**Why:** it broke')).toEqual(['Bold label **Why:**'])
    expect(labels('Add a robust, seamless retry')).toEqual(['AI-style wording: "robust"', 'AI-style wording: "seamless"'])
    expect(labels('Fix cache - it was stale, retry 3 times')).toEqual([])
  })

  test('the PR template is flagged in a PR, not a commit', () => {
    const pr: MessageOptions = { action: 'pr', flagMentions: true }
    expect(labels('Title\n\n## Summary\n- one\n\n## Test plan\n- [ ] run it', pr)).toEqual([
      'Template heading "## Summary"',
      'Template heading "## Test plan"',
      'Checkbox test plan',
    ])
    expect(prText('Add login', 'Adds it.')).toBe('Add login\n\nAdds it.')
  })

  test('findings carry the line and the text flagged', () => {
    const [finding] = checkMessage('Commit message', 'Fix\n\nIt broke — badly', COMMIT)
    expect(finding).toEqual({ path: 'Commit message', line: 3, kind: 'style', label: 'Em dash', value: '—' })
  })
})

describe('length for the change', () => {
  const sized = (files: number, lines: number): MessageOptions => ({ action: 'commit', flagMentions: true, size: { files, lines } })
  const body = (count: number) => Array.from({ length: count }, (_, i) => `word${i}`).join(' ')

  test('the budget grows with the change, with no fixed cap', () => {
    expect(wordBudget('commit', { files: 1, lines: 5 })).toBeLessThan(wordBudget('commit', { files: 10, lines: 500 }))
    expect(wordBudget('commit', { files: 200, lines: 20000 })).toBeGreaterThan(200)
    expect(wordBudget('pr', { files: 1, lines: 5 })).toBeGreaterThan(wordBudget('commit', { files: 1, lines: 5 }))
  })

  test('a long body for a small change is flagged; the same body for a big one is not', () => {
    const text = `Fix typo\n\n${body(60)}`
    expect(labels(text, sized(1, 2))).toEqual(['Longer than this change needs: 60 words where about 27 covers 1 file, 2 changed lines'])
    expect(labels(text, sized(20, 1500))).toEqual([])
    expect(labels(`Fix typo\n\n${body(32)}`, sized(1, 2))).toEqual([])
  })

  test('a big change with no body says too little; a small one needs none', () => {
    expect(labels('Rework checkout', sized(12, 900))[0]).toMatch(/^No body for a change this size/)
    expect(labels('Fix typo', sized(1, 2))).toEqual([])
  })

  test('numstat adds files and lines, binaries count as files', () => {
    expect(numstatSize('3\t1\ta.ts\n-\t-\tlogo.png\n10\t0\tb.ts\n')).toEqual({ files: 3, lines: 14 })
  })
})

describe('in the review', () => {
  test('the message card says what to rewrite and keeps PR wording', () => {
    const findings = checkMessage('PR title and description', prText('Add login', 'Adds it — fast.'), { action: 'pr', flagMentions: true })
    const reports = [{ path: 'PR title and description', findings, lines: ['Add login', '', 'Adds it — fast.'], isMessage: true }]
    const files = reviewFiles(reports)
    expect(files[0]?.isMessage).toBe(true)
    expect(summary(reports)).toBe('1 item in the PR title and description')
    const review = { id: 'r', action: 'pr' as const, repo: '/work/app', command: 'gh pr create', files }
    const reason = reviewReason(review, 'send', { 'PR title and description': 'fix' }, {}, '')
    expect(reason).toContain('reviewed this PR in commit-guard')
    expect(reason).toContain('line 3 Em dash): rewrite it without the flagged items')
    expect(reason).toContain('run the gh command again')
  })

  test('the message card carries the whole message, flagged lines marked', () => {
    const text = 'Add login\n\nAdds it — fast.'
    const findings = checkMessage('Commit message', text, { action: 'commit', flagMentions: true })
    const [file] = reviewFiles([{ path: 'Commit message', findings, lines: text.split('\n'), isMessage: true }])
    expect(file?.text).toEqual(['Add login', '', 'Adds it — fast.'])
    expect(file?.findings[0]?.snippet).toEqual([])
    const { rows, hasBody } = messageRows(file ?? { path: '', findings: [] })
    expect(hasBody).toBe(true)
    expect(rows.map(row => row.gutter + row.text)).toEqual(['  1 │ Add login', '  2 │ ', '› 3 │ Adds it — fast.'])
    expect(rows[0]?.isLead).toBe(true)
  })

  test('a subject-only message has no body', () => {
    const file = { path: 'Commit message', isMessage: true, text: ['Add the migration'], findings: [{ kind: 'length' as const, label: 'No body', snippet: [] }] }
    expect(messageRows(file).hasBody).toBe(false)
  })

  test('visibility comes from gh, unknown when it fails or says something else', () => {
    expect(parseVisibility(true, 'PUBLIC\n')).toBe('public')
    expect(parseVisibility(true, 'private')).toBe('private')
    expect(parseVisibility(true, 'INTERNAL')).toBe('internal')
    expect(parseVisibility(false, 'public')).toBe('unknown')
    expect(parseVisibility(true, '')).toBe('unknown')
  })
})
