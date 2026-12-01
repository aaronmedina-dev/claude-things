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
- Tests: `claude plugin test mods/runbook-progress` (18 tests).

## Install

```text
/plugin install runbook-progress --marketplace aaronmedina-dev/claude-things
```

Other ways to install, and how to remove a mod, are in the [installation guide](../../docs/installation.md).
