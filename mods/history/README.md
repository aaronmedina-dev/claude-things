# history

[All mods](../../README.md#the-mods) · [Install](../../docs/installation.md) · Version 0.1.1

A History pane listing your recent sessions, running or ended, grouped by day. Each row shows the
session's title (its `/rename` title, the generated title or the first prompt), its folder and when it
was last active.

![The History pane: sessions listed by day, a search that finds a word inside a transcript, and a session opened for its resume command](../../docs/assets/gifs/history.gif)

Use it to find and resume a past session without remembering its folder or id.

![History pane grouped by day, with one session open showing its last prompt and resume command](../../docs/assets/screenshots/history-pane.png)

**How to use it**

1. Run `/history`, or `/history <words>` to open it already searching for those words, inside every
   transcript too.
2. Type. The search box takes the keyboard as the pane opens, so there is no need to Tab to it
   first. As you type, the list keeps the sessions whose title, last prompt or folder path holds
   every word (any case).
3. Press **Enter** to also search inside every transcript, subagent and workflow-agent transcripts
   included. A session matches when each word appears somewhere in its files, not necessarily in the
   same one. The status line shows `· searching inside transcripts…`, then `· N found inside
   transcripts`. The words stay in the box. Changing them drops those results until you press Enter
   again.
4. A session found inside its transcripts shows a dim `≈` line quoting the first word where the
   transcript first holds it (`≈ in a subagent: …` when only a subagent's transcript holds it). The
   quote is the text of that prompt, reply or tool output, starting a few words before the match so
   the word still shows in a narrow pane; `…` marks an end where the text goes on.
5. Click a row (or Tab to it and press Enter) to expand it. You get the last prompt (when it differs
   from the title), the resume command, **Copy resume command** (**c**) and **Open folder in
   <app>** (**o**). Clicking the `↗` path also opens the folder.

Rows are grouped by day (Today, Yesterday, then dates). The current session is marked `THIS`, and
other sessions still running are marked `◐ running`. The list refreshes every 10 seconds while the
pane is open.

The copied command is `cd '<folder>' && claude --resume <id>`, which resumes the session where it ran.

**Settings**

| Setting | Default | What it does |
| --- | --- | --- |
| `openFolderWith` | empty | Folder-open command; empty uses session-monitor's setting, then Finder |
| `limit` | `40` | How many sessions are listed (at most 100) |

**Good to know**

- The list comes from the 100 most recently changed transcripts, plus any older session a
  transcript search finds; the search itself reads every transcript. The mod writes nothing.
- Subagent and workflow transcripts are not listed as sessions of their own, but Enter searches them
  and lists the session they belong to. Sessions with no title or prompt are left out.
- The transcript search reads the raw transcript lines, so tool output counts as well as what was
  said. Saved tool results kept outside the transcript are not searched. A word found only in the
  transcript's own bookkeeping (a field name, a number) is quoted as the raw line around it.
- If the folder of a session is gone, **Open folder** says so. A folder command that is not found
  is retried in a login shell (so `code` is found), then falls back to Finder.
- Tests: `claude plugin test mods/history` (28 tests).

## Install

```text
/plugin install history --marketplace aaronmedina-dev/claude-things
```

Other ways to install, and how to remove a mod, are in the [installation guide](../../docs/installation.md).

## Try it

A quick way to see it working once it is installed. In any session, type:

```text
/history
```

You should see: the History pane, with your past sessions grouped by day. Type a word to narrow the list, press Enter to search inside the transcripts too, and click a session for its last prompt and a resume command to copy.
