# <What the runbook does> runbook

**Goal:** <one sentence>.
**Scope:** only <system> changes. <Other systems> must not change, and are checked before and after
(steps 0.x and N).
**Who runs what:** the owner runs every command that changes the target; Claude verifies and records.
**Rollback:** <how to undo, and from which step it stops being simple>.

## Run status

Current step: **0.1 (identity and tools)**. Progress: 0 of <z> steps done.

| Step | What | Status | When | Notes |
| --- | --- | --- | --- | --- |
| 0.1 | Identity and tools | pending | | |
| 0.2 | Baseline: what must not change | pending | | |
| 1.1 | <first change> | pending | | |
| N | Nothing else changed (compare with 0.2) | pending | | |
| N+1 | Clean up temporary resources | pending | | |

### Issues log

| # | Step | Issue | Blocking? | Resolution | Status |
| --- | --- | --- | --- | --- | --- |

## Decisions

| # | Decision | By | When |
| --- | --- | --- | --- |

## Phase 0: Prepare (nothing changes)

### 0.1 Identity and tools

What it does and why.

```bash
<guarded command block>
```

Expected: <exact values>.

### 0.2 Baseline: what must not change

...

## Phase 1: <the change>

### 1.1 <first change>

...

## Phase 2: Close out

### N Nothing else changed (compare with 0.2)

...

### N+1 Clean up temporary resources

...
