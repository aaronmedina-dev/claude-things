# idea-jar

[All mods](../../README.md#the-mods) · [Install](../../docs/installation.md) · Version 0.2.0

A jar of ideas shared by every session. Drop an idea in mid-task without interrupting Claude, then
review the list when you have time.

![Three ideas added with /idea-jar, the jar opened, one idea opened and marked done, then the Done tab](../../docs/assets/gifs/idea-jar.gif)

![Idea jar with one idea open](../../docs/assets/screenshots/idea-jar-pane.png)

**How to use it**

- `/idea-jar <title>` or `/idea-jar <title> | <details>` adds an idea straight away, even while Claude is
  working.
- `/idea-jar` with nothing after it opens the jar on the List tab.
- The tabs are **List**, **Done**, **Archived** and **Trash**. Click a tab to switch. In a pane too
  narrow for all four, whole tabs move to a second row.
- On the List tab, type in **New idea** (`title`, or `title | details`) and press Enter.
- Click an idea, or Tab to it and press Enter, to see its details and actions:
  - in List: **Done** (**d**), **Edit** (**e**), **Up** (**k**) and **Down** (**j**) where there is
    room to move, **Archive** (**a**), **Trash** (**t**);
  - in Done and Archived: **Back to list** (**b**), **Trash** (**t**);
  - in Trash: **Back to list** (**b**), **Delete forever** (**x**).
- Esc returns you to the prompt.

**Settings:** none.

**Good to know:** ideas are stored in `~/.claude/idea-jar/ideas.json`. If you keep your Claude Code
config in git, track that file to share the jar across machines, and keep secrets and personal
details out of ideas. Two
sessions changing the jar at the same moment can lose one of the changes. Changes from other sessions
show up within 3 seconds. Tests: `claude plugin test mods/idea-jar` (10 tests).

## Install

```text
/plugin install idea-jar --marketplace aaronmedina-dev/claude-things
```

Other ways to install, and how to remove a mod, are in the [installation guide](../../docs/installation.md).

## Try it

A quick way to see it working once it is installed. In any session, type:

**Step 1**

```text
/idea-jar Dark mode for the dashboard | Follow the system setting, remember the choice per user.
```

You should see: "Into the jar". The part before the bar is the title and the part after it is the details.

**Step 2**

```text
/idea-jar
```

You should see: the Idea jar pane with your idea in it. Click the idea, then **Done**, and it moves out of the list. Open another session and type `/idea-jar` there: it is the same jar. Trash the demo idea when you are finished.
