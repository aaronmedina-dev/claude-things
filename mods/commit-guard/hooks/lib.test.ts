import { describe, expect, test } from 'claude-code/testing'

import {
  addedLines,
  configFinding,
  denyReason,
  globToRegExp,
  isAllDecided,
  isAllIncluded,
  isContentSkipped,
  planCommit,
  previewText,
  reviewFiles,
  reviewReason,
  scanLines,
  shellWords,
  snippet,
  unaskedReason,
} from './lib'

// Fake values the scanner must catch, each built from two pieces so this file holds none of them
// whole: committing it does not trip commit-guard or a host's secret scanning.
const AWS_KEY = 'AKIA' + 'IOSFODNN7EXAMPLA'
const PRIVATE_KEY = '-----BEGIN RSA ' + 'PRIVATE KEY-----'
const DB_PASSWORD = 'S3cure!' + 'Pass2024'
const URL_PASSWORD = 'Hunter2' + 'Strong'
const GMAIL = 'jane.citizen' + '@gmail.com'
const WORK_EMAIL = 'sam.taylor' + '@mycompany.com'
const CARD = '4556 7375 ' + '8689 9855'
const PHONES = {
  auMobile: '0412 ' + '345 678',
  auMobileRunTogether: '0412' + '345678',
  auMobileIntl: '+61 412 ' + '345 678',
  auLandline: '(02) ' + '9876 5432',
  usIntl: '+1 (415) ' + '555-2671',
  us: '415-555' + '-2671',
  ukIntl: '+44 20 ' + '7946 0958',
  uk: '020 7946 ' + '0958',
  ph: '+63 917 ' + '123 4567',
  de: '+49 30 ' + '901820',
}

const scanOne = (text: string, allowed: string[] = []) => scanLines('src/app.ts', [text], [1], allowed)
const labels = (text: string, allowed: string[] = []) => scanOne(text, allowed).map(f => f.label)

describe('planCommit', () => {
  test('finds a plain commit and ignores commands that make none', () => {
    expect(planCommit('git commit -m "fix build"')).toEqual({ commitAll: false, commitPaths: [], addAll: false, addPaths: [] })
    expect(planCommit('git status && git log --oneline')).toBe(undefined)
    expect(planCommit('git commit --dry-run -m x')).toBe(undefined)
    expect(planCommit('echo "git commit -m x"')).toBe(undefined)
  })

  test('reads -a in a short cluster but not inside a message', () => {
    expect(planCommit('git commit -am "wip"')?.commitAll).toBe(true)
    expect(planCommit('git commit --all -m wip')?.commitAll).toBe(true)
    expect(planCommit('git commit -m all')?.commitAll).toBe(false)
    expect(planCommit('git commit -ma')?.commitAll).toBe(false)
  })

  test('collects git add before the commit, and paths given to commit', () => {
    expect(planCommit('git add src/a.ts "docs/my file.md" && git commit -m x')?.addPaths).toEqual(['src/a.ts', 'docs/my file.md'])
    expect(planCommit('git add -A && git commit -m x')?.addAll).toBe(true)
    expect(planCommit('git add . ; git commit -m x')?.addAll).toBe(true)
    expect(planCommit('git commit -m "only these" -- a.ts b.ts')?.commitPaths).toEqual(['a.ts', 'b.ts'])
    expect(planCommit('git commit a.ts -m msg')?.commitPaths).toEqual(['a.ts'])
  })

  test('follows cd and git -C to the folder the commit runs in', () => {
    expect(planCommit('cd ~/work/app && git add -A && git commit -m x')?.dir).toBe('~/work/app')
    expect(planCommit('git -C /repo commit -m x')?.dir).toBe('/repo')
    expect(planCommit('cd /work && git -C app commit -m x')?.dir).toBe('/work/app')
  })

  test('keeps a heredoc commit message as one word', () => {
    const command = `git add a.ts && git commit -m "$(cat <<'EOF'
Fix the build; also git commit docs

Details here
EOF
)"`
    const plan = planCommit(command)
    expect(plan?.addPaths).toEqual(['a.ts'])
    expect(plan?.commitPaths).toEqual([])
    expect(shellWords('a "b; c" d').length).toBe(3)
  })
})

describe('addedLines', () => {
  test('reads the new line numbers of added lines from a -U0 diff', () => {
    const diff = [
      'diff --git a/x b/x',
      '--- a/x',
      '+++ b/x',
      '@@ -3,0 +4,2 @@',
      '+one',
      '+two',
      '@@ -10 +12 @@',
      '-old',
      '+new',
    ].join('\n')
    expect(addedLines(diff)).toEqual({ lines: [4, 5, 12], isBinary: false })
    expect(addedLines('Binary files a/x.png and b/x.png differ').isBinary).toBe(true)
  })
})

describe('config files', () => {
  test('flags files that usually hold credentials, not their templates', () => {
    expect(configFinding('.env')?.label).toBe('Environment file (.env)')
    expect(configFinding('app/.env.production')?.kind).toBe('config')
    expect(configFinding('.env.example')).toBe(undefined)
    expect(configFinding('app/etc/env.php')?.label).toContain('Magento')
    expect(configFinding('auth.json')?.label).toContain('Composer')
    expect(configFinding('certs/server.pem')?.label).toBe('Key or certificate store')
    expect(configFinding('.ssh/id_ed25519')?.label).toBe('SSH private key')
    expect(configFinding('.ssh/id_ed25519.pub')).toBe(undefined)
    expect(configFinding('infra/terraform.tfstate')?.kind).toBe('config')
    expect(configFinding('.claude/settings.local.json')?.kind).toBe('config')
    expect(configFinding('src/environment.ts')).toBe(undefined)
  })

  test('skips the contents of lockfiles and minified files', () => {
    expect(isContentSkipped('package-lock.json')).toBe(true)
    expect(isContentSkipped('web/js/app.min.js')).toBe(true)
    expect(isContentSkipped('src/app.ts')).toBe(false)
  })
})

describe('secrets', () => {
  test('finds well-known key formats', () => {
    expect(labels(`const key = "${AWS_KEY}"`)).toEqual(['AWS access key'])
    expect(labels(`token: ghp_${'a1B2'.repeat(9)}`)).toEqual(['GitHub token'])
    expect(labels(PRIVATE_KEY)).toEqual(['Private key'])
    expect(labels(`stripe = 'sk_live_${'x9'.repeat(12)}'`)).toContain('Stripe live key')
    expect(labels(`ANTHROPIC=sk-ant-${'Ab3_'.repeat(8)}`)).toContain('AI provider API key')
  })

  test('finds hard-coded passwords and URL credentials, but not placeholders', () => {
    expect(labels(`$db = ["password" => "${DB_PASSWORD}"];`)).toEqual(['Hard-coded password or key'])
    expect(labels(`DATABASE_URL=mysql://app:${URL_PASSWORD}@db.internal/shop`)).toEqual(['Password in a connection URL'])
    expect(labels('password: "your-password-here"')).toEqual([])
    expect(labels('api_key = "${API_KEY}"')).toEqual([])
    expect(labels('url = "postgres://user:${PASS}@host/db"')).toEqual([])
    expect(labels('const password = process.env.DB_PASSWORD')).toEqual([])
  })
})

describe('personal information', () => {
  test('flags real emails, not test, noreply or allowed domains', () => {
    expect(labels(`contact: ${GMAIL}`)).toEqual(['Email address'])
    expect(labels('author: dev@example.com')).toEqual([])
    expect(labels('Co-Authored-By: noreply@anthropic.com')).toEqual([])
    expect(labels('git@github.com:org/repo.git')).toEqual([])
    expect(labels(`owner: ${WORK_EMAIL}`, ['mycompany.com'])).toEqual([])
    expect(labels(`owner: ${WORK_EMAIL}`)).toEqual(['Email address'])
  })

  test('flags phone numbers from any country', () => {
    expect(labels(`mobile ${PHONES.auMobile}`)).toEqual(['Phone number'])
    expect(labels(`mobile ${PHONES.auMobileRunTogether}`)).toEqual(['Phone number'])
    expect(labels(`call ${PHONES.auMobileIntl}`)).toEqual(['Phone number'])
    expect(labels(`office ${PHONES.auLandline}`)).toEqual(['Phone number'])
    expect(labels(`US ${PHONES.usIntl}`)).toEqual(['Phone number'])
    expect(labels(`US ${PHONES.us}`)).toEqual(['Phone number'])
    expect(labels(`UK ${PHONES.ukIntl}`)).toEqual(['Phone number'])
    expect(labels(`UK ${PHONES.uk}`)).toEqual(['Phone number'])
    expect(labels(`PH ${PHONES.ph}`)).toEqual(['Phone number'])
    expect(labels(`DE ${PHONES.de}`)).toEqual(['Phone number'])
  })

  test('leaves dates, versions, IPs, ids and card numbers out of the phone check', () => {
    expect(labels('released 2026-10-14 at 15:02:00')).toEqual([])
    expect(labels('version 1.24.3, build 20261014')).toEqual([])
    expect(labels('host 192.168.100.200')).toEqual([])
    expect(labels('order id 4556737586899856')).toEqual([])
    expect(labels('timestamp 1791855008923')).toEqual([])
    expect(labels(`card ${CARD}`)).toEqual(['Payment card number'])
    expect(labels('card 4242 4242 4242 4242')).toEqual([])
  })

  test('a line marked commit-guard: allow is skipped', () => {
    expect(labels(`fixture email ${GMAIL} // commit-guard: allow`)).toEqual([])
  })
})

describe('what is shown', () => {
  const lines = ['const a = 1', 'const b = 2', `const key = "${AWS_KEY}"`, 'const c = 3', 'const d = 4', 'const e = 5']

  test('only the lines being committed are scanned', () => {
    expect(scanLines('x.ts', lines, [1, 2])).toEqual([])
    expect(scanLines('x.ts', lines, [3]).map(f => f.line)).toEqual([3])
  })

  test('the snippet numbers lines, marks the flagged one and shows it as written', () => {
    const rows = snippet(lines, 3)
    expect(rows.length).toBe(5)
    expect(rows[2]).toBe(`> 3 │ const key = "${AWS_KEY}"`)
    expect(rows[0]).toBe('  1 │ const a = 1')
  })

  test('the preview shows each file and value; the reason for Claude lists where, not the values', () => {
    const reports = [
      { path: 'x.ts', lines, findings: scanLines('x.ts', lines, [3]) },
      { path: '.env', lines: [], findings: [configFinding('.env')!] },
    ]
    const preview = previewText(reports)
    expect(preview).toContain('x.ts')
    expect(preview).toContain(`⚠ AWS access key, line 3: ${AWS_KEY}`)
    expect(preview).toContain('⚠ Environment file (.env)')
    const reason = denyReason(reports)
    expect(reason).toContain('x.ts:3 (AWS access key)')
    expect(reason).toContain('.env (Environment file (.env))')
    expect(reason).not.toContain('AKIA')
    expect(denyReason(reports, 'dismissed the confirmation for')).toContain('The person dismissed the confirmation for this commit')
    const unasked = unaskedReason(reports, 'dialog threw: no surface')
    expect(unasked).toContain('could not ask the person whether to commit (dialog threw: no surface)')
    expect(unasked).not.toContain('cancelled')
  })
})

describe('globToRegExp', () => {
  test('matches like .gitignore: a bare name anywhere, ** across folders', () => {
    expect(globToRegExp('*.snap').test('src/__snapshots__/a.snap')).toBe(true)
    expect(globToRegExp('fixtures/**').test('fixtures/users/a.json')).toBe(true)
    expect(globToRegExp('fixtures/**').test('src/fixtures/a.json')).toBe(false)
    expect(globToRegExp('*.ts').test('src/a.tsx')).toBe(false)
  })
})

describe('review', () => {
  const lines = ['a', 'b', `key = "${AWS_KEY}"`, `mail = "${GMAIL}"`, 'c']
  const reports = [
    { path: 'src/x.ts', lines, findings: scanLines('src/x.ts', lines, [3, 4]) },
    { path: '.env', lines: [], findings: [configFinding('.env')!] },
  ]
  const files = reviewFiles(reports)
  const review = { id: 'r1', action: 'commit' as const, repo: '/work/app', command: 'git commit -m x', files }

  test('cards carry each finding, secrets first, with its snippet', () => {
    expect(files[0]?.findings.map(f => f.label)).toEqual(['AWS access key', 'Email address'])
    expect(files[0]?.findings[0]?.snippet[2]).toBe(`> 3 │ key = "${AWS_KEY}"`)
    expect(files[1]?.findings[0]?.snippet).toEqual([])
  })

  test('commit is offered only when every file is kept', () => {
    expect(isAllIncluded(files, { 'src/x.ts': 'include', '.env': 'include' })).toBe(true)
    expect(isAllIncluded(files, { 'src/x.ts': 'include', '.env': 'exclude' })).toBe(false)
    expect(isAllDecided(files, { 'src/x.ts': 'fix' })).toBe(false)
  })

  test('instructions for Claude give each decision and note, never the values', () => {
    const reason = reviewReason(review, 'send', { 'src/x.ts': 'fix', '.env': 'exclude' }, { 'src/x.ts': 'read the key from AWS_KEY' }, 'one commit is fine')
    expect(reason).toContain('sent these instructions instead of committing')
    expect(reason).toContain('- src/x.ts (line 3 AWS access key, line 4 Email address): fix the flagged content before committing it. Note: "read the key from AWS_KEY"')
    expect(reason).toContain('- .env (Environment file (.env)): leave it out of the commit (do not stage it)')
    expect(reason).toContain('General note: "one commit is fine"')
    expect(reason).not.toContain('AKIA')
    expect(reason).not.toContain('jane.citizen')
    expect(reviewReason(review, 'cancel', {}, {}, '')).toContain('cancelled this commit in commit-guard')
  })
})
