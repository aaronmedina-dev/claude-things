---
name: runbook
description: Walk the user through any runbook one step at a time, from a runbook file with a live status table: a deployment, migration, cutover, incident fix, maintenance task, release check or any other hands-on change the user runs themselves. Claude verifies the runbook first, gives one command block per step with the expected result and "x of z steps done", waits for the user's output, records it, troubleshoots anything unexpected, and resumes from the table after an interruption ("let's run the runbook", "walk me through the runbook", "pick up where we left off", "guide me through the deploy", "walk me through the migration").
argument-hint: <runbook path, or what the runbook is for>
user-invocable: true
model: opus
effort: max
---

# /runbook

Target: **$ARGUMENTS**

You guide; the user runs. A runbook changes something: **the target**, meaning the systems the
runbook is about (production, a staging environment, a database, a server, an account). Every
command that changes the target is run by the user in their own terminal and pasted back. You
verify, record and decide the next step. The runbook file is the single source of truth: if the
session is interrupted, compacted or restarted, the next session reads the runbook's **Run status**
table and carries on from it, with nothing held only in the conversation.

## Models and effort, stage by stage

The best available model is used at every stage. This skill's frontmatter asks for
`model: opus` and `effort: max`. Before stage 1, check which model the session is on. If it is not
the top Opus model, or effort is below max, tell the user to run `/model opus` and `/effort max`
and wait, because the frontmatter alone may not hold for the whole session.

| Stage | Model | Effort | Why |
| --- | --- | --- | --- |
| 1. Load or resume | Opus (latest) | max | Reading the tracker wrongly restarts or skips a step |
| 2. Prepare and verify the runbook | Opus (latest) | max | This is where the risk is removed: every assumption checked against live state |
| 2a. Read-only research subagents (optional) | Opus (`model: "opus"` on the Agent call) | max | Never send a cheaper model to gather facts that a step will rely on |
| 3. Step loop | Opus (latest) | max | Each result must be compared exactly with the expectation |
| 4. Troubleshoot | Opus (latest) | max | Diagnosis under pressure, on a live target |
| 5. Close out | Opus (latest) | max | Clean-up and records are part of the run, not an afterthought |

If a newer or stronger model than Opus becomes available, say so and ask the user before
switching. Never pick a cheaper model or a lower effort to save tokens.

## Stage 1. Load or resume

1. Find the runbook: the path in the arguments, or search `TASKS/` (or the repo's equivalent) for
   a file matching the target. If there is none, create one from
   [runbook-template.md](runbook-template.md) in stage 2.
2. If it has a **Run status** table with any row not `pending`, this is a **resume**:
   - Read the whole runbook, including the Issues log.
   - Report: the last `done` step and when, any `in progress` or `blocked` step and its notes,
     open issues, and "x of z steps done".
   - Re-check the live state of the last `done` step and the `in progress` step with read-only
     commands before going on, because things may have changed during the break.
   - Then go on from the first step that is not `done`.
3. Read the project's CLAUDE.md, rules and memories for constraints: who may change what on the
   target, cloud profile, naming, forbidden commands, commit rules.

## Stage 2. Prepare and verify (before anything changes)

Nothing that changes the target is run until this stage is finished and the user agrees to start.

1. **Verify each step against reality.** For every command and expectation in the runbook, check
   the assumption it rests on with read-only commands you run yourself: resource names, IDs,
   current versions, counts, parameters, permissions, what the app and the infrastructure
   actually do. Read the code that the step depends on. Never assume a value; look it up or ask.
2. **Test risky steps away from the target first.** Where a step could break something (new code
   against a managed service, a migration, a script that deletes), reproduce it locally or in a
   one-off isolated resource, and record the result.
3. **Fix the runbook, not the run.** Correct commands and expectations in the file before the run
   starts. Add guards to each block: a check that prints `STOP` and does nothing if the state is
   not what the step expects.
4. **Write the Run status table** (format below), one row per step, every row `pending`, and a
   **Current step** line above it. Group the steps under `## Phase <n>: <name>` headings, each step
   under its own `### <step> <what>` heading, as the template does: the Runbook pane draws phases and
   steps from them.
5. **Write a baseline step first** that records the state of everything that must not change
   (other clients, shared stacks), and a final step that proves it did not change.
6. Show the user the summary: number of steps, risky steps and how they were de-risked, anything
   that needs their decision. Wait for "go".

## The Run status table (mandatory)

The runbook carries a summary table of every step with its status. It is updated **after every
step, before the next prompt is shown**, so that an interruption at any moment loses nothing.

```markdown
## Run status

Current step: **4.2 (parameters: apply)**. Progress: 17 of 36 steps done.

| Step | What | Status | When | Notes |
| --- | --- | --- | --- | --- |
| 0.1 | Identity and tools | done | 2026-10-15 09:22 ACDT | the key results, briefly |
| 4.2 | Parameters: apply | in progress | 2026-10-15 10:05 ACDT | guard passed; waiting for output |
| 4.3 | Parameters verified | pending | | |
```

- Status values: `pending`, `in progress`, `done`, `blocked`, `skipped` (with the reason and the
  user's agreement), `failed` (only together with an Issues log entry).
- **When** is local time with the zone. **Notes** records the evidence: counts, versions, IDs,
  run numbers, exit codes. Never secret values.
- Mark a step `in progress` when its command is given, and `done` only when its output matches
  the expectation. A step with sub-parts (a, b, c) stays `in progress` until every part is done,
  with each part's result in its notes.
- Keep the **Current step** line and the progress count in step with the table.
- Below it, an **Issues log**: `| # | Step | Issue | Blocking? | Resolution | Status |`.
- If the work is in git, the runbook stays uncommitted during the run unless the user asks.
  Commit it at close-out, after telling the user.

## The Runbook pane (runbook-progress)

The runbook-progress mod draws the runbook in a Runbook pane: each phase and step with its status,
read from the Run status table every time the file is saved. Keeping the table current is all it
needs for statuses; never report a status to it. Do not mirror the run into any other progress tool
(the rizz-progress `progress` tool opens a panel of its own over this one). Two things are yours to
send, through `mcp__runbook-progress__step` (load it with ToolSearch; if it is missing, carry on
without it and do not mention it again):

- **The runbook's path**, as soon as stage 1 has found or created the runbook, on every start and
  every resume (`runbook: "TASKS/<name>-runbook.md"`, or the absolute path). This call is how the
  pane learns which runbook to follow; sending it again is harmless.
- **Progress inside a step under way**, when it can be told: a build or a wait you are watching
  (`step: "2.2", done: 9, total: 14, note: "AMI build running"`), checks that pass one by one
  (`done: 3, total: 5`), or just a `note` (`"waiting for DNS"`). Send it when the step starts and
  when the figure moves while you watch it; do not invent a figure you cannot measure.

## Stage 3. The step loop

For each step, one message to the user containing, in this order:

1. **Progress**: "x of z steps done", counted from the table after updating it, and the stage
   that comes next.
2. **What this step does and why**, in two or three plain sentences, and what it touches.
3. **One command block** the user copies as a whole. Rules for it:
   - It works in the user's shell (check: zsh does not word-split `$VAR`, treats `$R:a` and
     `$R:h` as modifiers, so write `${R}`; avoid `#` comments that break pasting).
   - It starts with its guard and prints `STOP` instead of acting when the guard fails.
   - It never prints secret values; it prints lengths, hashes, counts or "set / not set".
   - It ends by printing exactly the facts needed to judge the result.
   - For console or browser steps, give the exact clicks and what to screenshot instead.
4. **Expected result**: the exact lines, values or counts that mean "done".
5. **Then stop and wait.** Never run a command that changes the target yourself and never assume
   its result.

When the user pastes the output or screenshot:

- Compare it with the expectation, item by item.
- **Match**: update the row to `done` with the evidence and the time, update Current step and
  progress, then give the next step.
- **Anything different, missing or surprising**: go to stage 4. Do not go on.

## Stage 4. Troubleshoot

1. Mark the step `blocked` or `failed` and open an Issues log entry straight away.
2. Say plainly what differs from the expectation and whether the target is affected right now.
3. Diagnose with read-only commands, your own or ones you give the user. Reason from evidence;
   say what is confirmed and what is only plausible.
4. If the target is harmed, the first proposal is the rollback or containment step, before any
   further diagnosis.
5. Propose the fix, with its risk and how it will be proved. The user decides. Any fix that
   changes the target goes through the same loop: command, expectation, wait.
6. Re-run or re-check the original step until its expectation is met, record the resolution in
   the Issues log, correct the runbook so a re-run would not hit it again, and return to the loop
   from where it stopped.

## Stage 5. Close out

1. Run the final "nothing else changed" check against the stage 2 baseline.
2. Remove every temporary resource created for testing (task definitions, images, keys, test
   data) and prove each one is gone.
3. Update the related records: runbooks, docs, backlog, decision logs.
4. Give the user a short list: what was done, open issues, follow-ups and whose they are, and the
   housekeeping still to do (branches, local images, worktrees).
5. Tell the user before every commit, push or PR, and follow the repo's commit rules.

## Standing rules

- The user runs every command that changes the target. You run read-only checks only, unless the
  user says otherwise for a specific command.
- Never assume. When something is unclear, ask, and say what you do not know.
- Never print, log or record secrets. Secrets travel only by the channel the user names.
- Only the systems the runbook is about may change; everything else is checked unchanged.
- One step per message. Never batch several steps that change the target into one block unless the
  runbook says they are one step.
- Report results faithfully: a failed check is reported as failed, with its output.
