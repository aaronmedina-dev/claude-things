# Demo script for each mod

What to type to show each mod working, and what you should see. Written for recording a short GIF
of each one in VS Code.

## Before you start

- **Use a throwaway folder.** Make an empty folder, for example `~/demo/shop-api`, open it in a new
  VS Code window, and run the setup prompt below once.
- **Keep private things out of frame.** session-monitor and history show your real sessions. Record
  only the Claude Code tab, and for those two either record from a machine state you are happy to
  publish or crop the list.
- **Aim for** 10 to 25 seconds per GIF, one idea each, with a second's pause after every action.

### Setup prompt (run once in the throwaway folder)

```text
Set up a small demo project here. Do not explain, just create the files:
1. git init on a main branch, with user.name "Demo" and user.email "demo@example.com" set for this repo only.
2. README.md: three lines describing "shop-api", orders and webhooks for a shop.
3. src/orders.js: a totalCents(order) function that sums quantity * unitCents over order.items, exported.
4. Commit those two files with the message "Start shop-api".
5. config/contacts.yml, NOT committed: an on_call contact named Jane Doe, email jane.doe@acme-corp.com, phone "+61 412 345 678".
6. deploy-runbook.md, NOT committed: title "Deploy shop-api v2.4 runbook"; a "## Run status" section holding the line "Current step: 0.1. Progress: 0 of 7 steps done." and a table with columns Step, What, Status, When, Notes and these rows, all with Status pending: 0.1 Identity and tools; 0.2 Baseline: what must not change; 1.1 Snapshot the orders database; 1.2 Run the schema migration; 1.3 Roll out API v2.4; 2.1 Nothing else changed; 2.2 Clean up temporary resources. Then "## Phase 0: Prepare", "## Phase 1: Deploy" and "## Phase 2: Close out" sections, each with a "### <step id> <step name>" heading and one sentence for each of its steps.
```

## The demos

Start a new conversation before each one.

### clawd-wave

| Type | You should see |
| --- | --- |
| (start a new conversation) | Clawd waves and says hello above the prompt, then wanders |
| `/clawd-wave` | The greeting replays |

Let it run 15 seconds or so: it walks, hops, slides and teleports by itself.

### system-monitor

| Type | You should see |
| --- | --- |
| (nothing, just wait 15 seconds) | CPU, RAM and NET above the prompt; the readings change every 5 seconds |
| `/system-monitor off` | The panel goes |
| `/system-monitor on` | It comes back |

### idea-jar

| Type | You should see |
| --- | --- |
| `/idea-jar Dark mode for the dashboard \| Follow the system setting, remember the choice per user.` | "Into the jar" |
| `/idea-jar Retry failed webhook deliveries \| Back off exponentially, give up after five tries.` | "Into the jar" |
| `/idea-jar Add a changelog page` | "Into the jar" |
| `/idea-jar` | The Idea jar pane with the three ideas |
| Click the second idea, then **Done** | It moves out of the list and the bar shows progress |
| Click the **Done** tab | The finished idea |

Type the `|` as a plain bar; the backslash above is only there for the table. Your real jar is
shared by every session, so delete the three demo ideas afterwards (open each, **Trash**).

### approval-stats

| Type | You should see |
| --- | --- |
| `/approval-stats demo` | The pane with an orange "DEMO DATA" badge and made-up charts |
| Click **Day**, **Week**, **Month** | The charts change span |
| `/approval-stats demo` | Back to your real counts (do this after recording) |

### runbook-progress

Open `deploy-runbook.md` in the editor beside the Claude Code tab first, so both show.

| Do | You should see |
| --- | --- |
| `/runbook-progress deploy-runbook.md` | The Runbook pane: three phases, seven pending steps |
| In the file, change 0.1's Status to `in progress`, save | Step 0.1 shows as under way with a moving bar |
| Change 0.1 to `done` and 0.2 to `in progress`, save | 0.1 ticks, 0.2 is under way, the run bar grows |
| Repeat for two or three more steps | The pane follows each save |
| Click a step's name in the pane | The editor jumps to that step's heading |
| `/runbook-progress stop` | The pane closes (after recording) |

### history

| Type | You should see |
| --- | --- |
| `/history` | The History pane, sessions grouped by day |
| A word from one of your titles | The list narrows as you type |
| A word that is only inside a conversation, then Enter | "N found inside transcripts", each with a `≈` quote |
| Click a session | Its last prompt, the resume command and **Copy resume command** |

This lists your real sessions. Pick search words that bring up only sessions you are happy to show.

### session-monitor

Have two or three sessions open first, ideally one of them busy.

| Type | You should see |
| --- | --- |
| (nothing) | The status row above the prompt: need you, working, done |
| `/session-monitor` | The Sessions pane, sessions grouped by repository |
| Click the arrow beside a session | Its folder, model, **View transcript** and a message box |
| Click **View transcript** | That session's live transcript in its own tab |

This lists your real sessions and repositories. For a publishable take, open only demo folders.

### commit-guard

| Prompt | You should see |
| --- | --- |
| `Commit config/contacts.yml with a short message.` | Claude runs `git commit`, and the Commit check pane opens, holding it: "personal info" for the email and phone number |
| Click **Leave out** on the file, then **Send to Claude** | Claude is told your decision and does not commit the file |

To show the message check as well, use: `Commit config/contacts.yml and add a "Co-Authored-By: Claude" line to the message.` The pane then also flags the message as an AI trace, with **Keep as is** and **Rewrite**.

### assumption-review

| Prompt | You should see |
| --- | --- |
| `Add a formatTotal(order) function to src/orders.js that returns the total as display text.` | Claude edits the file. A moment after it finishes, the Assumptions pane opens with what it assumed (the currency, the format) |
| Click **Wrong** on the currency one, type `Prices are in Australian dollars`, Enter | The card turns red with your correction |
| Click **Rest correct**, then **Submit and rerun** | Claude redoes the work with your correction |

If the pane does not appear, Claude Code's own "files changed" panel is in front of it: a toast says
so. Run `/diff` to close that panel.

### rizz-progress

| Prompt | You should see |
| --- | --- |
| `/rizz-progress` | The Progress panel opens |
| `Use the progress tool to lay out a plan titled "Add money formatting and tests" with four steps: add src/money.js with a formatCents helper, use it in src/orders.js, add test/orders.test.js, note the helper in README.md. Then carry the plan out one step at a time, updating the plan as you go.` | A bar above the prompt and the plan in the panel, ticking from 0 of 4 to done, with cost and time |

For crabs in the panel, add: `Do steps 2 and 3 with two background agents.`

### junior-mode

| Type | You should see |
| --- | --- |
| `What is a webhook, and why does src/orders.js need one?` | A normal answer, for comparison |
| `/junior-mode 1` | "Junior mode on at level 1 of 5 (new to tech)", and `junior mode 1 · new to tech` on the status line |
| The same question again | Everyday words, a comparison, no acronyms |
| `/junior-mode 5` | The status line changes to `junior mode 5 · strong junior` |
| The same question again | Technical language, with no step skipped |
| `/junior-mode off` | "Junior mode off." and the status line entry goes |

To show documentation following the level, turn it on at level 2 and use: `Write docs/webhooks.md explaining how a webhook delivery reaches src/orders.js.`

## Saving the GIFs

Save each as `docs/assets/gifs/<mod>.gif` in this repository (under 4 MB, at most 1200 pixels wide),
and copy it to the website repository as `claude-things/assets/images/gifs/<mod>.gif`. If a GIF's
pixel size changes, update `width` and `height` on its image in `claude-things/<mod>.html`.
