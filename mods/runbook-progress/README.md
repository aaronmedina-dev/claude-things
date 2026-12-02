# runbook-progress

[All mods](../../README.md#the-mods) · [Install](../../docs/installation.md) · Version 0.1.1

A Runbook pane for the runbook `/runbook` is working through: a deployment, a migration, an
incident fix or any other runbook. It reads the runbook's **Run status** table itself, every time
the file is saved, so the pane always matches the `.md` file,
including after an interruption, a resume or a compaction. It shows the run at a glance; the
runbook keeps the detail.

![The Runbook pane following a demo runbook: as the Run status table changes on disk, steps go from pending to in progress to done](../../docs/assets/gifs/runbook-progress.gif)

![Runbook pane following a demo runbook at 6 of 10 steps, with step 2.3 under way](../../docs/assets/screenshots/runbook-progress-pane.png)

Its look is rizz-progress's: the same colours and marks, and the hard-hat crab (copied in
`hooks/crabs.ts`) beside the title on the surfaces that draw pictures.

**What it shows**

- On top, the runbook's file name, which opens it in VS Code when clicked; under it the runbook's
  title, `done of total`, the steps under way, blocked or failed steps and open issues, and a bar
  for the whole run.
- Each `##` phase as a coloured circle (green done, blinking blue under way, red when a step in it
  is blocked or failed, an empty yellow ring before it starts) and `done/total`, with its steps
  listed under it.
- Each step: `✓` done, a blinking blue `●` under way (several at once when
  steps run concurrently), `○` pending, `◆` blocked, `✗` failed, `–` skipped. A step under way also
  shows how long it has run and a bar: filled when Claude reports a figure through the mod's `step`
  tool (`9 of 14 · AMI build running`), moving otherwise.
- **Click a step's or a phase's name** to open the runbook in VS Code at its heading (a step
  without its own `### <id>` heading opens at the top of the file and is listed under
  **Other steps**). **Run status table** opens it at the Run status heading; **Issues log (n)**,
  shown while issues are open, at the Issues log. In the terminal each name is a plain button (its
  label alone, no frame): click it, or focus the pane, Tab to it and press Enter. The pane reads the
  same whether or not the terminal supports hyperlinks. The desktop app and VS Code draw the names
  as links.
- The Run status section's "Current step… Progress:" line, above the links. The header reads
  `Complete · …` when the run is done, and the run bar is red while a step is blocked or failed.
- A toast when a step turns blocked or failed, and when the last step is done.

**How it finds the runbook**

| When | What happens |
| --- | --- |
| `/runbook TASKS/x-runbook.md`, or any resume of it | As soon as the skill has found or created the runbook, it sends the path to the mod's `step` tool, which follows that file and opens the pane |
| The session is resumed after an exit | Follows the same runbook again (kept per session in the mod's store) and reopens the pane if the run is not finished |
| `/runbook-progress <runbook>.md` | Follows any runbook by hand |

**Commands**

| You type | What happens |
| --- | --- |
| `/runbook-progress` | Opens or closes the pane for the runbook it follows; with none, says how to start one |
| `/runbook-progress <runbook>.md` | Follows that runbook and opens the pane |
| `/runbook-progress stop` | Stops following, closes the pane and forgets it for this session |

**A trick: several runbooks in one pane**

The pane follows one file, but that file can be an umbrella over several runbooks. Give the umbrella its own Run status table with a row for every step you want to see, and a `##` section for each runbook it covers, with a `###` heading for each of that runbook's steps. The pane then shows each runbook as a phase with its own `done/total`, and one bar for the whole job.

```markdown
# Release 2.4 runbook

## Run status

Current step: api.1. Progress: 2 of 5 steps done.

| Step | What | Status | When | Notes |
| --- | --- | --- | --- | --- |
| db.1 | Snapshot the database | done | | |
| db.2 | Run the migration | done | | |
| api.1 | Roll out the API | in progress | | |
| api.2 | Smoke test the API | pending | | |
| web.1 | Deploy the storefront | pending | | |

## Database migration

Full steps: [database-runbook.md](runbooks/database-runbook.md)

### db.1 Snapshot the database
### db.2 Run the migration

## API rollout

Full steps: [api-runbook.md](runbooks/api-runbook.md)

### api.1 Roll out the API
### api.2 Smoke test the API

## Storefront

Full steps: [storefront-runbook.md](runbooks/storefront-runbook.md)

### web.1 Deploy the storefront
```

Follow it with `/runbook-progress release-runbook.md`, or run it through `/runbook`. The pane shows three phases (Database migration 2/2, API rollout 0/2 with a step under way, Storefront 0/1) and 2 of 5 for the run.

- Everything the pane shows comes from the umbrella file. It does not open the runbooks the umbrella links to, so a link alone adds nothing: a step is shown only when it has a row in the umbrella's table.
- Statuses are read from the umbrella's table too. Update a step there as the work moves; a status changed only in a linked runbook is not seen.
- Step ids must be different across the runbooks, so give each runbook a prefix (`db.1`, `api.1`).
- For a shorter pane, use one row for each runbook in place of one for each step.
- A click on a step opens the umbrella at that step's heading, so put the link to the full runbook under it.

**Good to know**

- The pane only reads the runbook; it never writes it. Statuses come from the table alone, and the
  `step` tool only adds progress inside a step.
- Opening VS Code uses the `vscode://file` link through macOS `open`.
- The runbook needs a table with `Step` and `Status` columns (`What` and `When` optional) in its
  `## Run status` section. Statuses read: `done` (or complete), `in progress` (or running,
  `in_progress`, `in-progress`), `blocked`, `skipped`, `failed`; anything else is pending. Skipped
  steps count as done.
- A step's elapsed time comes from its When cell (`YYYY-MM-DD HH:MM`, read as local time), otherwise
  from when the pane first saw it under way.
- The `step` tool takes `step` (the table's id), `done`, `total`, `note` (up to 80 characters) and
  `runbook`. A report on a step that is not under way is accepted with a note, and is dropped once its
  step leaves `in progress`.
- On a host whose UI has no `Progress` element (older Claude Code builds), the bars are drawn in
  text instead.
- Tests: `claude plugin test mods/runbook-progress` (19 tests).

## Install

```text
/plugin install runbook-progress --marketplace aaronmedina-dev/claude-things
```

Other ways to install, and how to remove a mod, are in the [installation guide](../../docs/installation.md).

## Try it

A quick way to see it working once it is installed. In a scratch folder, have Claude write a small runbook, then follow it:

**Step 1**

```text
Create demo-runbook.md. Title: "Deploy shop-api v2.4 runbook". Add a "## Run status" section holding the line "Current step: 0.1. Progress: 0 of 5 steps done." and a table with columns Step, What, Status, When, Notes and these rows, all with Status pending: 0.1 Check tools and access; 1.1 Snapshot the database; 1.2 Run the migration; 1.3 Roll out the API; 2.1 Clean up. Then add "## Phase 0: Prepare", "## Phase 1: Deploy" and "## Phase 2: Close out" sections, each with a "### <step id> <step name>" heading and one sentence for each of its steps.
```

You should see: a runbook file with a status table of five pending steps.

**Step 2**

```text
/runbook-progress demo-runbook.md
```

You should see: the Runbook pane: three phases and five pending steps.

**Step 3**

```text
In demo-runbook.md, set step 0.1 to done and step 1.1 to in progress, and update the Current step line to match.
```

You should see: the pane follows the file: 0.1 is ticked, 1.1 shows as under way with a moving bar, and the run's own bar grows. `/runbook-progress stop` closes the pane.
