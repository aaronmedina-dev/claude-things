# rizz-progress

[All mods](../../README.md#the-mods) · [Install](../../docs/installation.md) · Version 0.1.1

A progress bar above the prompt, and a Progress panel listing the plan, the main session and every
agent. Use it to see how far a multi-step task has got, which agents are working on what, and what the
session has cost so far.

![A four-step plan ticking from 0 of 4 to done, on the bar above the prompt and in the Progress panel](../../docs/assets/gifs/rizz-progress.gif)

Built on ideas from [savvy-progress](https://github.com/JohnnyVizz/claude-kit/tree/main/plugins/savvy-progress)
(MIT); its pricing table, context-window rule, text fitting and crab drawings are adapted, with
credit in the source files.

![Progress panel with a plan and two agents at work, and the plan's bar above the prompt](../../docs/assets/screenshots/rizz-progress-panel.png)

## The bar above the prompt

It shows the unfinished plan that changed last (when every plan is finished, the one that finished
last), from these sources:

| Source | Where it comes from |
| --- | --- |
| Todo list | Claude's `TodoWrite` calls in the main session |
| Tasks | Claude's `TaskCreate` and `TaskUpdate` calls in the main session |
| Progress plan | The mod's own `progress` tool, which Claude can call to lay out a plan (`title`, `tasks`, then `done`, `current`, `finished`). Fields left out keep their value, and a new `title` starts a new plan. Main session only: a subagent's call is ignored |
| Workflow | A `Workflow` run: one item per agent it starts, with its phase names |

With a plan, the bar shows `done/total`, the percentage, an ETA and the cost, with a bar under them
(finished items solid, items under way faint). The terminal also puts the plan title in front; the
desktop app and VS Code leave it to the panel. With no plan but agents at work it switches to activity: one crab
per live agent and how long they have run, with no percentage, since there is nothing to measure
against. With neither, it is hidden.

- A subagent's own todo list or task calls never replace the main session's plan.
- The ETA is the average time per finished item times the items left, minus the time since the last
  one finished. It shows once one item is done.
- A workflow's total grows as it starts agents, so it reads `n/m so far`. Its ETA averages how long its
  finished agents took and says when the ones running now should be done, marked `+` (`~2m+`) since later
  phases may add more. It shows once one agent has finished, and hides when every running one has gone past
  the average. Claude Code does
  not report a workflow's end, so it counts as done a minute after all its agents have finished.
- A finished plan reads `Done` for 5 minutes, then the bar hides.
- **n agents ›** (**Details ›** before any agent has run) opens or closes the panel. **✕ Hide** hides
  the bar until the next plan or the next round of agent activity, or until you run any
  `/rizz-progress` command.

## The Progress panel

| Command | What it does |
| --- | --- |
| `/rizz-progress` | Opens or closes the panel for this session. The on/off setting stays as it is |
| `/rizz-progress on` | Opens the panel now and at the start of every new session |
| `/rizz-progress off` | Closes the panel and stops it opening at session start |

The setting is kept in the mod's store on this machine. It also opens by itself once when Claude lays out a `progress`
plan or when a Workflow's first agent starts. A todo list or task list does not open it, since nearly
every task has one.

- **Header**: the plan title and its state in colour (green **done**, amber **waiting on you** while an
  agent waits on a permission or a question, blue **in progress**, and red **n failed** when any of its agents
  failed), then Cost (or Rate limits), Agents (live / total), Time and ETA.
- **Main session**: its model and effort, how full its context is, and how many agents it ran with
  their estimated cost.
- **Plan**: a `Plan · done/total` heading (a workflow adds `so far` and its phases, `a → b`), then
  each item with a mark: green `✓` done (struck through), blinking blue `●` under way, yellow `○`
  pending. The marks are text, so every editor shows them. An item an agent is working on shows that
  agent's crab (a coloured `▣` in the terminal). For a `progress` plan the link is the task number at
  the start of the agent's description (`3: Wire the CLI`); for a workflow, each item is an agent.
- **Running**: each agent, with subagents indented under the agent that started them. A row shows its
  description, costume, model, effort, `background` when it runs in the background, its context fill,
  tokens, estimated cost and time.
- **Waiting on background work**: an agent that has answered and reported back, but left a shell or
  other background work of its own running. Claude Code keeps such an agent waiting, for hours if
  a shell never returns, and starts it again for one more turn when the shell ends or is stopped.
  Its row has a `‖` mark and its time stays where its turn ended. It does not count as live, and it
  does not keep the bar above the prompt up. Once started again it is back under Running, then
  Finished.
- **Finished**: **Hide** / **Show** beside `Finished · n` folds the list. A failed agent shows why (`failed: error`,
  `failed: refused`).
- **↗** on an agent shows its transcript in the main view, in the terminal and the desktop app.
  Workflow agents have none, since Claude Code cannot show them there, and neither does the VS Code panel,
  which has no main view to switch. If any other view refuses once, the buttons are hidden for the
  rest of the session.

## The crabs

Each agent is drawn as a crab in a costume that matches its type:

| Costume | Agent types |
| --- | --- |
| Detective | Names with explore, search, analyse/analyze or investigate (`Explore`, `project-analyzer-agent`) |
| Police | review, verify, audit or security (`grounding-verifier-agent`) |
| Architect | plan, design or architect (`Plan`) |
| Hammer | generate, build, implement or fix (`docs-generator-agent`) |
| Hard hat | `general-purpose`, `claude`, and forks |
| Racer | A Workflow agent whose label names none of the verbs below (`shard-3`) |
| Maestro | The main session, in the panel and on the bar (not in the terminal): silver mane, tailcoat and bow tie; its baton conducts while Claude or its agents work |
| Plain | Everything else |

A Workflow's agents mostly share one type, so their costume comes from their label instead:
`survey`, `scan`, `find`, `search`, `explore`, `analyse`, `investigate` or `research` → detective;
`check`, `review`, `verify`, `audit`, `security`, `test`, `validate` or `judge` → police; `plan`,
`design`, `architect`, `outline` or `draft` → architect; `report`, `summarize`, `write`, `generate`,
`build`, `implement`, `fix`, `apply`, `edit` or `synthesize` → hammer. Agent types match on the part
after `plugin:`.

The first match in that order wins. The animations stop when your system asks for reduced motion. The
terminal draws a coloured `▣` per agent instead.

## Alerts

When a plan finishes, a toast says `Done: <title> · n tasks in m:ss`. When an agent fails, a toast
says `Agent failed: <description> (<reason>)`. An agent you stopped is not announced. With `alerts`
set to `notify`, each also goes to your notification channel (iTerm2, kitty, Ghostty or the bell).

**Settings**

| Setting | Default | What it does |
| --- | --- | --- |
| `costDisplay` | `dollars` | `dollars`: the session's cost. `rateLimit`: every limit the account reports (5-hour, 7-day, a spend limit as `$ n%`), falling back to dollars when there are none (an API key) |
| `alerts` | `toast` | `toast`, `notify` (toast plus a native notification) or `off` |
| `stepReports` | `false` | Registers the mod's `step` tool and adds one line to each new subagent's prompt (not Workflow or resumed agents) asking it to report its steps, so its row shows `done/total · note` and a coloured step bar. Off, or for an agent that never calls it, the bar shows its context fill in grey |

**Good to know**

- The session cost is Claude Code's own figure; until Claude Code reports one, the agents' estimate
  shows as `≈$x`. An agent's cost is an estimate from its token use and
  a price table; an agent on a model the table does not know shows `$?`, and totals that include one
  show `+`.
- An agent's context window is a guess (200K for Haiku 4 and Claude 3 models, 1M otherwise), so its
  context fill is approximate.
- The panel's ↗ only works when you press it; Claude cannot open a transcript for you.
- The 1-second clock ticks only while an agent runs or a plan is open. While an agent waits on
  background work, the mod still asks Claude Code for its status once a second, with no clock moving.
- A row still shown at work for an agent Claude Code has stopped listing is moved to Finished after
  five seconds. That covers an ending the mod did not see, such as one that happened while the mod
  was reloading. A workflow's agents are never listed, so this does not apply to them.
- The mod cannot see what an agent left running, only that Claude Code lists it as waiting after
  its turn ended, so the panel says background work, not which shell.
- Under an organization MCP policy that blocks plugin tools (`allowedMcpServers (managed)`), the
  `progress` and `step` tools are not added. The bar and panel still follow todos, tasks, workflows
  and agents, and `stepReports` does nothing.
- The bar only moves when Claude actually calls `TodoWrite` (or the task tools). A to-do list written
  as plain text in a reply is not a plan to the mod.
- Plans, agents and figures live in memory and reset with the session. Only the `/rizz-progress
  on|off` setting is kept, in the mod's store on this machine.
- Tests: `claude plugin test mods/rizz-progress` (113 tests).

## Install

```text
/plugin install rizz-progress --marketplace aaronmedina-dev/claude-things
```

Other ways to install, and how to remove a mod, are in the [installation guide](../../docs/installation.md).

## Try it

A quick way to see it working once it is installed. In a scratch folder, type:

```text
Use the progress tool to lay out a plan titled "Build a to-do page" with four steps: write todo-demo/index.html, write todo-demo/style.css, write todo-demo/app.js, write todo-demo/README.md. Then carry the plan out one step at a time, updating the plan as you go. Do steps 2 and 3 with two background agents.
```

You should see: a bar above the prompt and the Progress panel with the plan, ticking from 0 of 4 to done with cost and time, and a crab for each background agent while it works.
