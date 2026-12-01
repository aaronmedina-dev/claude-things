# assumption-review

[All mods](../../README.md#the-mods) · [Install](../../docs/installation.md) · Version 0.1.0

When Claude finishes a task, this mod asks a copy of the session (with the full context) to list up
to 8 assumptions it made that you did not state, and that would have changed the work. If there are
any, the Assumptions pane opens. You mark each one Correct or Wrong and type the right answer for the
wrong ones. Submitting sends Claude a prompt to redo the affected steps with your corrections.

![The Assumptions pane after a task: one assumption marked Wrong with a correction, then Submit and rerun](../../docs/assets/gifs/assumption-review.gif)

Each assumption is a card: a yellow `○` until you tag it, a green `✓` when Correct (the sentence
dims), a red `✗` and a red border when Wrong. The pane uses your theme's background.

Use it whenever silent guesses matter: scope, environment, file locations, defaults, data.

![Assumptions pane after /git-status: the assumption marked Wrong, with its correction](../../docs/assets/screenshots/git-status-and-assumptions.png)

**How to use it**

- Wait for the pane after a task, or run `/assumptions` to open it.
- Press **All correct** (**a**) to confirm everything. Once anything is marked Wrong, the button
  becomes **Rest correct**, and it never changes an item marked Wrong. It shows while anything is
  still untagged.
- Mark an item **Wrong** (the chosen button turns red; **Correct** turns green) and a three-line box
  opens for the correction. Save it and the card shows it with an **Edit** button. Leave the box
  empty and Claude asks you instead.
- Every item must be tagged before you submit. The line above **Submit** says what it will do:
  confirm all, rerun with your corrections, or first ask you about items marked Wrong without one.
- Press **Submit** (**s**), or **Submit and rerun** when anything is marked Wrong. **Dismiss** throws
  the review away.
- `/review-assumptions off` turns the check off for this session (and dismisses an open review), and
  `on` turns it back on. With no argument it shows the current state.

![The /review-assumptions command in the menu](../../docs/assets/screenshots/review-assumptions-command.png)

**Settings**

| Setting | Default | What it does |
| --- | --- | --- |
| `enabled` | `true` | Check every finished task. `/review-assumptions` changes it for one session only |

**Good to know**

- Each check is one extra model call after every main answer, small ones included. Turn it off in
  chatty sessions.
- A rerun is a new task, so it is checked again. The rerun prompt is sent as if you typed it.
- A newer task's review replaces one you have not submitted; a newer task with no assumptions
  clears it.
- While a review is open, session-monitor lists the session as needing you.
- Tests: `claude plugin test mods/assumption-review` (9 tests).

## Install

```text
/plugin install assumption-review --marketplace aaronmedina-dev/claude-things
```

Other ways to install, and how to remove a mod, are in the [installation guide](../../docs/installation.md).
