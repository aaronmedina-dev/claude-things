// A runbook in the shape /runbook writes: phases, step headings, a code block with `#` lines, a Notes
// cell holding a `|`, and an Issues log. Shared by the parser and pane tests.
export const RUNBOOK = `# Runbook: rebuild the dev server

**Goal:** a new box.

## Run status

Status values: \`pending\`, \`in progress\`, \`done\`.

Current step: **2.2 (merge and wait)**. Progress: 3 of 6 steps done.

| Step | What | Status | When | Notes |
|---|---|---|---|---|
| 0.1 | Session directory and helpers | done | 2026-11-16 22:10 ACDT | hash \`c99c\` |
| 0.2 | Tools and identity | done | 2026-11-16 22:19 ACDT | ok |
| 2.1 | PR: minimum PHP version check | done | 2026-11-16 22:40 ACDT | PR #29 |
| 2.2 | Merge and wait for the AMI build | in progress | 2026-11-16 22:50 ACDT | run 438 | watching |
| 2.3 | Check the new AMI | \`in-progress\` | | |
| 3.1 | Deploy | pending | | |

### Issues log

| # | Step | Issue | Blocking? | Resolution | Status |
|---|---|---|---|---|---|
| 1 | 0.3 | Baseline drift | no | re-recorded | resolved |
| 2 | 2.2 | Build slow | no | | open |

## Phase 0: Prepare (nothing changes)

### 0.1 Session directory and helpers

\`\`\`bash
# 9.9 not a heading
echo hi
\`\`\`
### 0.2 Tools and identity

## Phase 2: The golden AMI (nothing on the box changes)

### 2.1 PR: minimum PHP version check (Claude)

### 2.2 Merge, and wait for the AMI build

### 2.3 Check the new AMI (Claude)

## Phase 3: Deploy

### 3.1 Deploy: replace the dev server
`
