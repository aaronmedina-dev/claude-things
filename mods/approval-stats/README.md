# approval-stats

[All mods](../../README.md#the-mods) · [Install](../../docs/installation.md) · Version 0.1.0

Counts every permission prompt you answer by hand, approved or denied, and how long each one waited
for you, across all sessions on this machine. Use it to see how much permission prompts cost you and
whether allow rules would help (it pairs with the `fewer-permission-prompts` skill).

![Approval stats on demo data, switching between the Day, Week and Month views](../../docs/assets/gifs/approval-stats.gif)

![Approval stats, weekly view with demo data](../../docs/assets/screenshots/approval-stats-week.png)

![Approval stats, monthly view with demo data](../../docs/assets/screenshots/approval-stats-month.png)

**How to use it**

- `/approval-stats` opens or closes the pane. `show` and `hide` force one or the other.
- `/approval-stats demo` switches to made-up data for this session only, to see how the charts look.
  Run it again to return to your real counts.
- In the pane, **Day** (**d**) shows 14 days, **Week** (**w**, the default) shows 12 weeks and
  **Month** (**m**) shows 12 months.
- The first summary line gives this period's prompts and waiting time; the second totals the whole
  span shown, split approved and denied, with the average wait per prompt. The charts show prompts
  per period (blue approved, orange denied) and the time spent waiting. Weeks start on Monday.

**Settings**

| Setting | Default | What it does |
| --- | --- | --- |
| `openOnStart` | `false` | Open the pane at session start |

**Good to know:** it counts in every session whether or not the pane is open. Prompts that rules or
the permission mode approve automatically are not counted, and neither are questions Claude asks you
(`AskUserQuestion`). Pressing Esc at a permission prompt counts as a denial. The counts stay on this
machine. Tests: `claude plugin test mods/approval-stats` (7 tests).

## Install

```text
/plugin install approval-stats --marketplace aaronmedina-dev/claude-things
```

Other ways to install, and how to remove a mod, are in the [installation guide](../../docs/installation.md).

## Try it

A quick way to see it working once it is installed. In any session, type:

```text
/approval-stats demo
```

You should see: the pane with an orange "DEMO DATA" badge and made-up charts, so there is something to look at before your own counts build up. Click **Day**, **Week** and **Month** to change the span. Type the same command again to go back to your real counts.
