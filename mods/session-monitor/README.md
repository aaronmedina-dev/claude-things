# session-monitor

[All mods](../../README.md#the-mods) · [Install](../../docs/installation.md) · Version 0.8.0

A master view of every Claude Code session running on this machine, grouped by git repository and
worktree. It reads the session registry every 2 seconds and gives each live session a phase:

![The status row changing as a session starts work, then the Sessions pane with three sessions in three repositories and one expanded](../../docs/assets/gifs/session-monitor.gif)

- **need you**: the session is waiting on a question or a permission prompt.
- **working**: Claude is busy, or the turn ended but a background shell is still running.
- **done**: everything else.

Use it when you run several sessions at once and need to know which one is blocked on you, to see
what each one is doing, or to answer a question in another session without switching windows.

## What's new in 0.7.0

- **What a permission prompt is for, with remote approve off**: no request file is written then, so
  a waiting session's card used to say only `needs you: permission prompt in its terminal`. The
  session's transcript already holds the call it is about to make (its `tool_use`, with its full
  input) before the dialog shows, so the card now reads `needs you: permission for`, then the preview of
  that call drawn exactly as a request card draws it (the `Edit` diff, the `Write` content, the `Bash`
  command, the red warnings, the hidden-character and truncation lines), then `Answer it in its
  terminal.` No **Allow** or **Deny** is offered. This shows in the transcript viewer and in the
  Sessions pane's expanded row; the expanded row reads the last 512 KB of the transcript once when you
  expand it (up to 8 MiB once, when 512 KB starts inside the record that may hold the call; if even
  that is cut, the card says the message is too large to read; again only if the file grows, or
  reuses an open viewer's rows), so nothing is read for rows you do not open.
- **Several calls at once**: when Claude made parallel calls that are all still running, every one is
  previewed with the line `n calls are running; one of these is asking (the transcript does not say
  which).` Their previews share 40,000 characters; an older one past that shows its name only.
- **No call running**: when nothing in the main conversation is running, the card says the prompt
  likely comes from a subagent or a hook, to answer in its terminal.
- **Row and status row name the call**: once the call is known (a viewer on screen, or the expanded row),
  the session's row reads `needs you: Edit icon.svg` instead of `permission prompt`, and the status
  row above the prompt adds `(<session> needs you: Edit icon.svg)` after the "need you" count.
- A viewer now keeps each running call's input (capped as a request file caps it, at 200,000
  characters) until the call settles, then lets it go.

Known limits of these previews:

- Which of several parallel calls is asking is not known; all are shown, except calls that started
  more than 30 seconds before the session began waiting while a newer one runs. If all are that old,
  they are shown as `maybe for`, and the row reads `maybe <call>`.
- A subagent's prompt is not previewed: subagent lines are not read, and a running `Agent` call is
  never taken for the call that asks.
- The preview is as of the session's last transcript write: it is the call as Claude wrote it, not
  the request file remote approve would write, so turn remote approve on when you need the exact
  request.
- A session's row and the status row name the call only while its viewer tab is on screen or its
  row is expanded. A viewer hidden behind another tab, the Sessions pane included, stops naming it at
  the next 2-second refresh.

## What's new in 0.6.0

- **Permission previews**: a pending permission in a transcript viewer or in the Sessions pane's
  expanded row now shows what the call would do, above **Allow** and **Deny**: an `Edit` as the diff of
  its old and new text (noting replace-all), a `MultiEdit` as one diff per edit, a `Write` as its path
  and new content, a `NotebookEdit` as its cell, mode and new source, a `Bash` call as its description
  and command, its title noting `in the background`, `sandbox DISABLED` and `timeout <n> ms` where
  set, with a red `Runs outside the sandbox (dangerouslyDisableSandbox)` line, a `WebFetch` as its URL and prompt, and any other tool as its input in JSON; any field a
  shaped preview does not draw follows as `Other input` JSON. Long lines wrap rather than being cut at
  the pane edge. Control and invisible characters are shown as symbols (`␛`, `␇`, `[U+202E]`), never
  dropped, with a red line saying the input holds them. A preview is cut at 200 lines or 20,000
  characters (any line at 1,000 characters, any path, URL or description in a title at 300) with a
  line saying what was left out. When the request file itself holds a clipped input (over 200,000 characters), a red
  `Preview truncated - check the session's window before allowing` line sits above the buttons;
  **Allow** stays, so read that warning before using it.
- **Remote approve is a setting, off by default**: `remoteApprove` in `/config`. Off, the mod adds no
  `tool.check` hook at all, so a policy plugin no longer causes a "tool.check hook was skipped" notice
  on each permission prompt; the pane shows `Remote approve is off in /config
  (session-monitor.remoteApprove)` in place of the toggle, and request cards show the preview with
  "answer it in the session's window" instead of **Allow** and **Deny**. Answering questions
  (`AskUserQuestion`) from the monitor works either way.
- **Bypass detection**: with `remoteApprove` on, an **Allow** that never reaches this mod's
  `tool.check` (because another policy plugin answered the permission check
  itself) is recorded in `~/.claude/session-monitor/remote-approve-bypassed`, and that session shows the toast
  "Remote approve was bypassed by another plugin's permission check; answer in the session's window".
  For 24 hours after, every pane and viewer shows request cards without **Allow** and **Deny**, with
  a note saying why and how long ago; the pane's **Offer Allow again** button under the bypass line ends that early.
  An **Allow** whose re-run is refused before any permission check (another plugin's `tool.call`
  guard) is not counted as a bypass. The mod does not try to get past the policy plugin.

## What's new in 0.5.0

- **Repository and worktree tree**: the Sessions pane groups sessions by git repository, then by
  worktree (branch, `[primary]` or `⑂ <folder>`, path), then session. Folders outside git get a group
  marked `(not a git repo)`. This replaces the old grouping by project folder.
- **Model, age and spinner on each session row**: a spinner while it works, a blinking `!` while it
  needs you, `●` when done, then its model (`opus-5.5`), how long it has been in its current state,
  and how long the session has been up.
- **Fuller self-report**: each session's `~/.claude/session-monitor/agents/<session>.json` now also holds its
  model, current directory and project root, git repository and worktree, and its last rate-limit and
  context reading. Reports from 0.1.0 still work.
- **Status footer**: the pane's last row shows each rate-limit window (`5h`, `7d`, `$`) with use and a
  reset countdown, this session's context fill, how many sessions are running a background shell, and
  how old the readings are. The status row above the prompt shows the rate limits too.
- **Port count option**: turn on `showPorts` to add the number of TCP ports the sessions and their
  child processes are listening on to the footer (checked every 30 seconds while the pane is shown).
- **Transcript viewer tabs**: open a session's live transcript in a tab of its own with `≡` beside its
  name or **v** in its expanded row. Close it with **close** or **x**. Scroll with the mouse wheel or
  arrow keys; scrolling up stops following, and **end** or **e** jumps back to the newest row. Click a
  tool or thinking line to open it; an edit shows its diff.
- **Composer**: a message box at the bottom of each viewer sends that session a message, and shows
  **Allow** (**a**) and **Deny** (**d**) for a pending permission when remote approve is on.
- **No classic hooks**: the old catch-all `classic.*` hook is gone. A policy plugin placed above your own plugins answers classic events without passing them on, so the engine printed
  `session-monitor: its classic.SessionStart hook was skipped` (and the same for
  `InstructionsLoaded`). The mod now reads everything from the engine on its 2-second refresh, and
  each session's permission mode from the last `permission-mode` record in its transcript.

Known limits:

- Viewers open as tabs, one shown at a time; panes cannot sit side by side.
- Claude's replies appear block by block as the transcript records them, not word by word.
- Model and permission mode are read-only for other sessions: the monitor shows them but cannot change
  them.
- A single transcript line over 8 MiB (one huge tool result) is skipped by the viewer.
- `tool.check`, which remote approve needs, can still be passed by a policy plugin that answers
  permission checks itself; the session's own terminal then asks as well. From 0.6.0 the mod notices
  this and stops offering **Allow** and **Deny** for 24 hours (see What's new in 0.6.0). The pane's
  **Offer Allow again** button, or deleting `~/.claude/session-monitor/remote-approve-bypassed`, clears it sooner;
  a remote allow that then reaches the mod's `tool.check` keeps it cleared.

## The row above the prompt

Every session shows one status row above the prompt. The "need you" count blinks while any session is
waiting.

![session-monitor status row above the prompt](../../docs/assets/screenshots/session-monitor-band.png)

## The Sessions pane

Run `/session-monitor` to open it.

![Sessions pane with three repositories and one working session expanded](../../docs/assets/screenshots/session-monitor-pane.png)

With more sessions, worktrees and the rate-limit footer, the pane reads like this:

```
▍acme-shop  ·  3 sessions
  main  [primary]  ~/.claude
    ▸ ⠹ Doc pipeline fixes  opus-5.5  working · 12m · up 1h
    ▸ ● THIS  session-monitor plan  opus-5.5  done · 3m · up 2h
  feat/orca-tree  ⑂ orca-tree  ~/.claude-wt/orca-tree
    ▸ ! Tree grouping  sonnet-4.6  permission prompt · 41s · up 20m
▍SCRATCH-NOTES  (not a git repo)  ·  1 session
  ▸ ● Pre-render failure  opus-5.5  done · 2h · up 5h

────────────────────────────────────────────────────────────────────────────
5h 42% ↺2h48m · 7d 59% ↺4d6h · ctx 31% · 4 shells             as of 12s ago
```

- **Counts row**: `● need you`, `◐ working`, `✓ done`, `◆ subagents working`.
- **Remote approve** toggle (key **r**): shown only when `remoteApprove` is on in `/config`; when the
  toggle is on, a permission prompt in any session can be answered from this pane. With the setting
  off, the toggle's place says so. After a recorded bypass, a yellow line under it says when, with an **Offer Allow again** button.
- **One group per git repository**, coloured by its most urgent session, ordered by most waiting, then
  most working, then name.
  Sessions in any subfolder of a repository land in it. A folder outside git is a group of its own,
  marked `(not a git repo)`. Repositories with the same name are labelled with as many parent folders
  as it takes to tell them apart. A session is grouped by the folder it is in now, so a session that
  changed directory moves to that folder's group.
- **One row per worktree** under a repository that has sessions in more than one worktree: its branch
  (`detached <sha>`, or `no commits` in a new repository), `[primary]` for the main checkout or
  `⑂ <folder>` for a linked worktree, and its path. The primary worktree comes first. A repository
  with one worktree shows its branch (and `⑂ <folder>` for a linked worktree) on the repository row
  instead, and its sessions sit right under it. Within a worktree, sessions that need you come first,
  then working, then done.
- **One row per session**: a spinner while it works, a blinking `!` while it needs you, `●` when done;
  its `/rename` title, else the name Claude Code gave it (a generated title, or one made from the
  folder such as `claude-17`), else its folder name; a `≡` that opens its transcript; its model
  (`opus-5.5`); what it is waiting for or doing and for how long; `· n agents` while subagents run;
  and how long the session has been up. `THIS` marks the session you are in. A row also shows:
  - the workflow being run, with phases as `[✓]`, `[◐]` and `[ ]`, `n of m phases done`, and the
    current phase's agents;
  - the session's task list (from TodoWrite in the main session, and the task tools in any agent),
    headed `x of y queued tasks done`, with up to 10 tasks; the oldest finished ones drop out first,
    and once every task is done only the count line remains;
  - running subagents, each with its type, description, tool-use count and age, then `↳ <last call>`.
- **Footer** (the pane's last row):
  - each rate-limit window (`5h`, `7d`, and `$` for a gateway's spend limit) with how much is used and
    a countdown to its reset; yellow from 80%, red from 95%. Rate limits are the account's, so each
    window shows the newest reading any running session has measured. A window whose reset time has
    passed shows `--` until a session measures it again;
  - `ctx`: how full this session's context window is;
  - how many sessions are running a background shell (each counts once, however many it runs);
  - with `showPorts` on, how many TCP ports the sessions, and the processes they started, are
    listening on;
  - `as of`: the age of the oldest window reading shown. Sessions measure after each turn, or when a
    window moves a whole point, so a quiet machine shows an older reading. Before a session has
    measured, its own footer uses the engine's last reading dated from the session's start; that
    reading is never passed on to other sessions. A window the newest reading no longer lists is
    dropped once its last reading is 10 minutes old or its reset time has passed.
- **Status row** above the prompt: also shows each rate-limit window's use, with its reset countdown
  once it is 80% used or more. In a narrow terminal it is cut at the end rather than wrapped.

## Transcript viewers

Click `≡` beside a session's name, or press **v** in its expanded row, to open that session's live
transcript in a pane tab of its own, titled `<repository> · <session>`. Each session gets one tab; the
surface draws the tab row when several are open.

```
◐ Tree grouping  acme-shop · feat/orca-tree · sonnet-4.6 · default    terminal  following  close
──────────────────────────────────────────────────────────────────────────────────────────────────
… 12 earlier rows not shown
╭────────────────────────────────────────╮
│ Group the sidebar by repo and worktree │
╰────────────────────────────────────────╯
 ▸ Thinking
 ● ▸ Read lib.ts
 ● ▸ Edited lib.ts  +38 -12
 ✗ ▸ Ran pnpm build
     Exit code 1
 I've replaced groupByProject with groupByRepo; tests pass.
  Worked for 4s
╭ Message from tax-rules ─────────────────╮
│ ACME-412 fixed on branch tax-rules.     │
╰─────────────────────────────────────────╯
  ◐ Working…
──────────────────────────────────────────────────────────────────────────────────────────────────
╭ Message Tree grouping, Enter sends… ────────────────────────────────────────── Send ╮
```

- **Rows**: your prompts and slash commands in a box, including ones typed while the session was busy;
  Claude's replies as Markdown; thinking as one dim line when the transcript kept its text (most
  transcripts keep only a signature, which gets no row); each tool call as one line (for example
  `Read`, `Edited` with lines added and removed, `Created`, `Wrote`, `Ran`, `Searched`, `Fetched`,
  `Started agent`, `Sent to`; `Reading`, `Running` and so on with a blue `◐` while it runs), red with
  its error when it failed; `Worked for` at each turn end; messages from other sessions as cards;
  background-task results (`Task completed: …`), `Conversation compacted` and other notices as dim
  lines, warnings and errors in yellow.
  Subagent work and the summary a compaction writes for the model are left out. Click a tool line or a thinking line to open it: an edit shows its diff.
- **Header**: phase, name, repository, branch, model and permission mode. **terminal** focuses the
  session's terminal, **end** (key **e**) jumps to the newest row and follows again, **close** (key
  **x**) closes the tab. In a pane too narrow for one line, the controls wrap onto rows under the name.
- **Following**: new rows scroll into view while you are at the end. Scroll up to read and it stops
  following until you press **end** or scroll back down. While you read, the row at the top of the
  screen stays put: new rows wait below (`… n newer rows below; press e for the end`) and the viewer
  keeps up to 400 rows instead of 200, so old rows are not dropped from under you.
- **Message box**: sends to the session as a message from another session, the same as the box in the
  Sessions pane. A pending permission shows its preview (the diff, file, command or input), then
  **Allow** (**a**) and **Deny** (**d**) when remote approve is on, or "answer it in the session's
  window" when it is off or bypassed; the card goes as soon as the request is answered anywhere. The
  preview's room is taken from the rows above it. A pending question points you to
  `/session-monitor` or its terminal. A message that was not delivered stays in the box to try again.

**Controls**

- Click a session name to bring its terminal to the front. This works for iTerm2 and Terminal.app. For
  VS Code it raises the window, which needs Accessibility permission.
- Click `▸` or Tab to a row to expand it. The expanded row shows:
  - its folder (`~/…`);
  - its model, with "(from its transcript)" when the session does not run this version of the mod, and
    the permission mode its transcript last recorded;
  - **Open in Finder/code** (key **o**);
  - **View transcript** (key **v**), the same as `≡` on the row;
  - the pending question with **Send answer** (**s**) and **Decline** (**d**), or the pending
    permission with its preview and **Allow** (**a**) and **Deny** (**d**) (or the note to answer it
    in the session's window when remote approve is off or bypassed);
  - a box to send that session a message (not for THIS session).
- Use the mouse wheel or the arrow keys to scroll. Esc returns you to the prompt.

**Settings**

| Setting | Default | What it does |
| --- | --- | --- |
| `openFolderWith` | empty (Finder) | Command used to open a folder, for example `code` or `cursor` |
| `openOnStart` | `false` | Open the pane at session start. The status row shows either way |
| `showPorts` | `false` | Count listening TCP ports in the footer. Runs `ps` and `lsof` every 30 seconds while on and the Sessions pane is shown |
| `remoteApprove` | `false` | Allow or deny other sessions' permission prompts from the monitor (then toggled with **r**). Off, the mod registers no `tool.check` hook and request cards only show the preview. Questions can be answered either way |

**Good to know**

- **Panes open full width.** `/session-monitor` and each transcript viewer ask to dock as wide as the
  terminal. In the fullscreen layout Claude Code gives the dock as much of that as its layout
  spares, and a width you dragged the dock to wins over the request. On the main screen (not fullscreen) a pane opens inline and already spans the full width.
  The terminal's width is read when you run `/session-monitor`: after widening the terminal, run `/session-monitor`
  again and the pane, and each viewer you open after that, asks for the new width.
- **Remote approve is one switch for every session**, once the `remoteApprove` setting is on. While it is on, every tool call that asks for
  permission writes its input to `~/.claude/session-monitor/requests/` so the pane can show it. Turn it off
  with **r** when you do not need it. Each session reads the switch at its 2-second refresh, so a
  toggle made in another session reaches it within that time. An approval from the monitor allows
  that one call only.
- **The mod hooks no classic hook events.** A policy plugin seated above your own plugins answers classic events itself and passes the plugins beneath it by, and the
  engine prints `session-monitor: its classic.<Event> hook was skipped` for each one. Everything the
  report holds is read from the engine on each refresh instead. The one hook such a plugin can still
  pass by is `tool.check`, which remote approve needs; while that plugin answers permission checks
  itself, an approval from the monitor may still raise the dialog in the session's own terminal. The
  mod then records the bypass and stops offering **Allow** for 24 hours. With `remoteApprove` off (the
  default) it has no `tool.check` hook to pass by.
- Each session running the mod writes a report to `~/.claude/session-monitor/agents/<session>.json`, rewritten
  only when something in it changes. Besides its subagents and tasks, the report holds:
  - its model;
  - its directory and project root, read on each refresh, so a `cd` shows within 2 seconds;
  - its git worktree (repository, branch, primary or linked);
  - its last measured rate-limit and context reading.

  Reports from an older version of the mod lack these fields and still work. git runs at start, after
  a directory change, when a checkout rewrites `HEAD` (or, in a reftable repository, its table list),
  or when a `.git` appears in a directory that was outside git. A directory outside git and a
  repository with no commit yet are asked again every minute, so a `git init` in a parent folder or a
  first commit shows up; a repository git refuses (a `safe.directory` ownership check) is asked again
  too, rather than shown as outside git.
- **Permission mode and fallback model come from transcripts.** No engine call gives a session's
  permission mode, so one batched shell reads the last `permission-mode` record in the tail of each
  session's transcript, and, for sessions without this version of the mod, the last model line. It
  runs for a new session, or when a transcript has grown (at most every 10 seconds). A session without
  this version of the mod also gets its repository from `git rev-parse`, run per folder with its own
  5-second limit, beside the refresh rather than in it, so a folder on a stalled network mount costs
  only its own answer. Their model is the last one the session replied with, so it lags a `/model`
  switch until the next reply.
- The spinners turn only while the Sessions pane is the one on screen and a session is working, about
  twice a second, since each turn redraws the whole pane.
- **A transcript viewer reads the file only while its tab is on screen.** Showing it starts one
  `tail -F` on the session's JSONL; hiding it behind another tab or closing it ends that process, and
  showing it again picks up where it stopped. A viewer first reads the last 512 KB of the transcript;
  one whose transcript grew more than that while hidden starts again from the last 512 KB, with an
  `Earlier activity skipped while this viewer was hidden` notice. Colour codes and other control
  characters in another session's output are removed before they are drawn.
  It keeps the last 200 rows, each text clipped to 2,000 characters, and draws the newest rows that fit
  in about 60,000 characters, so a long session shows `… n earlier rows not shown`. The transcript
  format is the CLI's own and undocumented: record types the viewer does not know are skipped.
- **The shell count counts sessions, not shells.** A session the registry marks as running a background
  shell after its turn ended counts once. A working session counts none, since nothing outside a
  classic hook says how many shells it holds.
- **The port count can miss servers.** It covers processes that are still children of a session. A
  server started with `nohup`, `setsid` or `&` and then left by its shell, or one started outside
  Claude, is not counted. Where `lsof` cannot be found the footer shows no port count rather than 0,
  and a count is dropped while the pane is hidden, so an old one is never shown as current. CPU and
  memory are left to the [system-monitor](../system-monitor/README.md) mod.
- assumption-review marks a done session as "need you" while it has assumptions waiting for review.
- When another session starts needing you, a toast says so (`<name> needs you (<what>)`).
- A session's report file is deleted when the session ends.
- **Messages from your web monitor**: every 2 seconds each session reads
  `~/.claude/session-monitor/inbox/<session id>/*.json` (`{ "text": … }`), deletes each file and submits its
  text as your own prompt. Nothing in this repository writes there: it is a hook for a separate web monitor of your own, and it is unused until you build one.
  Anything that can write to `~/.claude` can already run code through hooks and mods, so this adds no
  new way in, but keep the web monitor itself on localhost unless it has proper authentication.
- Focusing a terminal uses AppleScript, so it works on macOS only.
- Tests: `claude plugin test mods/session-monitor` (134 tests).

## Install

```text
/plugin install session-monitor --marketplace aaronmedina-dev/claude-things
```

Other ways to install, and how to remove a mod, are in the [installation guide](../../docs/installation.md).

## Try it

A quick way to see it working once it is installed. Open two or three Claude Code sessions and give one of them something to do. Then, in any of them, type:

```text
/session-monitor
```

You should see: the Sessions pane, with every running session grouped by repository and marked as needing you, working or done. Click the arrow beside a session for its folder and model, then **View transcript** to watch it live in a tab of its own.
