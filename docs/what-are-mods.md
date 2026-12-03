# What mods are

[Back to the README](../README.md)

A mod is a small program that runs inside Claude Code and changes Claude Code itself: what it
draws, what it does before a tool call runs, which slash commands it answers. Skills and commands
change what Claude knows or is asked to do. A mod changes the app Claude runs in.

## In one paragraph

A mod is a Claude Code plugin made of **function hooks**. It is a folder with a manifest
(`.claude-plugin/plugin.json`) and one hooks module written in TypeScript or JavaScript. The module
exports a `register` function that attaches hooks to events: a tool call about to run, a prompt
being submitted, a part of the interface being drawn, a session starting, a slash command being
typed. Each hook receives the engine interface (written `$`), the event, and a `next` function that
continues to the other plugins and then to Claude Code's own behaviour. A hook can let the event
pass, change it on the way through, or answer it itself.

```tsx
import type { Register } from 'claude-code'

export const register: Register = on => {
  // Refuse any shell command that would force-push.
  on('tool.call', { tool: 'Bash' }, ($, e, next) =>
    /git push .*--force/.test(e.command) ? { deny: 'Force pushes are off in this project.' } : next(e),
  ).catch(($, e, next) => (next.called ? next(e) : { deny: 'The force-push guard failed, so the command was refused.' }))
}
```

That is a complete mod (with a two-line manifest beside it). Nothing is sent to the model, and the
check runs the same way every time. The `.catch` at the end says what happens if the hook itself
fails: a guard should refuse, not wave the command through.

## What a mod can do

| You want | A mod does it with |
| --- | --- |
| A pane beside the chat that stays open and updates | A pane drawn by a `ui.render` hook (session-monitor, history, idea-jar) |
| A row above the prompt | A band (clawd-wave, system-monitor, the rizz-progress bar) |
| A slash command answered at once, without a model call | A registered command and a `command.run` hook (`/idea-jar`, `/session-monitor`) |
| A check before a tool call runs | A `tool.call` hook that can refuse, rewrite or hold the call (commit-guard) |
| A tool the model can call | A registered tool (the `progress` tool in rizz-progress) |
| An instruction the model reads beside every prompt, and every agent's task | A `prompt.submit` hook that attaches context, and an `agent.spawn` hook that adds to the task (junior-mode) |
| Work on a timer, files, child processes, a model call | The engine interface: `$.clock`, `$.fs`, `$.process`, `$.model` |
| Settings the person can change | `userConfig` fields in the manifest, shown as rows in `/config` |

The module runs in an environment of its own, with no DOM and no Node. Everything outside it is
reached through `$`. The same mod draws in the terminal, the desktop app and VS Code, because it
describes its interface with the elements each surface provides.

## Why a mod, when you could just tell Claude?

You can write "always open pull requests as drafts" in a prompt or in `CLAUDE.md`, and most of the
time Claude will do it. A mod makes it happen every time. The difference is who carries the rule
out.

An instruction is text the model reads. It is one consideration among everything else in the
conversation, and following it is a judgement the model makes afresh on each turn. A mod's hook is
code the engine runs when the event happens. The model is not asked, so it cannot forget the rule,
misread it or be talked out of it.

| | An instruction in a prompt or `CLAUDE.md` | A mod |
| --- | --- | --- |
| Who carries it out | The model, each time it judges that the instruction applies | Claude Code's engine, on every event the hook matches |
| When it can be missed | A long session where it has faded, an instruction given mid-conversation and lost when the conversation is compacted, a later instruction that conflicts with it, a case the wording did not foresee | The mod is not loaded, its hook fails, or another plugin answers the event first (the limits are below) |
| Can later text override it | Yes: a later prompt, or text in a file or web page Claude reads, can argue against it | No. Text cannot change what code does |
| What it costs | Its words sit in the context and are paid for on every turn | Nothing per turn, unless the mod itself calls the model |
| How you know it works | By watching what Claude does | By tests: `claude plugin test` runs the hook against the engine |
| What it is good at | Judgement, taste, anything that depends on context | Rules with a yes or no answer, and anything to show, count or remember |

The same rule, both ways:

- **"Open every pull request as a draft."** As an instruction, Claude adds `--draft` when it
  remembers to. commit-guard adds it to every `gh pr create` before the command runs.
- **"Never commit secrets."** As an instruction, Claude has to notice the secret. commit-guard scans
  the added lines of every commit Claude runs and holds the commit until you decide.
- **"Tell me what you assumed."** As an instruction, you get a list when Claude thinks to give one.
  assumption-review asks after every task.

### "Every time" has limits

A mod is more dependable than an instruction. It is not infallible.

- **It has to be loaded.** A mod that is not installed, was added after the session started, or is
  blocked by an organisation's policy does nothing.
- **A hook that fails is skipped.** If a hook throws or answers in the wrong shape, the engine skips
  it and carries on as if it were not there. A hook that guards something should end with a `.catch`
  handler that refuses, as the example above does. commit-guard does: if its own hook fails, the
  command is blocked.
- **Another plugin can answer first.** Hooks form a chain. A plugin higher in the chain, such as an
  organisation's policy plugin, can answer an event without passing it on, and the hooks beneath it
  never run.
- **A hook sees only what it hooks.** commit-guard checks the commits Claude runs through its Bash
  tool. A commit you type in your own terminal never passes through Claude Code, so nothing checks
  it.
- **A mod that calls the model keeps the model's judgement for that part.** assumption-review always
  asks, but the list that comes back is still a model's answer.
- **The API is early access.** A Claude Code update can change an event, and a mod can stop working
  until it is updated.

None of this makes instructions the wrong tool. Most of what you want from Claude is judgement, and
only an instruction can ask for that. Use an instruction or a skill for how to think about a task,
and a mod for the few rules that must hold whatever happens and for anything you want to see.

## Mods, skills, commands and classic hooks

They are easy to mix up because all four customise Claude Code. They work at different layers.

| | Mod | Skill | Command | Classic hook |
| --- | --- | --- | --- | --- |
| What it is | A program of function hooks | A folder of instructions (`SKILL.md`) and optional files | A saved prompt in a Markdown file | A shell command listed in `settings.json` |
| Written in | TypeScript or JavaScript | Markdown | Markdown | Any executable |
| Who acts on it | Claude Code's engine runs it | The model reads it | The model reads it | Claude Code runs it as a child process |
| When it runs | On every event it hooks | When you invoke it, or when Claude decides the task matches | When you type `/name` | On the lifecycle event it is listed under |
| Same result every time | Yes, it is code | No, the model interprets it | No, the model interprets it | Yes, it is code |
| Uses model tokens | No, unless it calls the model itself | Yes, its text enters the context | Yes, its text enters the context | No |
| Can draw interface | Yes: panes, bands, toasts, themes | No | No | No |
| Can stop or rewrite a tool call | Yes | No, it can only ask Claude not to | No | It can block or allow one, by exit code or JSON |
| Keeps state | Yes, per session and across sessions | No | No | Only what its script saves itself |

A way to choose:

- **You want Claude to know how to do something**: write a **skill**. Example: the steps and
  conventions for walking a deployment runbook.
- **You want a prompt you can fire with one word**: write a **command**. Example: `/git-status`
  asking Claude to summarise every repository in a workspace.
- **You want something to happen every time, with no model in the loop**: use a **classic hook** for
  a simple shell check, or a **mod** when it needs interface, state or to work with the event.
- **You want to see something**: only a **mod** can draw it.

### They work together

The pieces are meant to be combined, and this repository does:

- **runbook-progress** (a mod) draws a pane that follows a runbook's status table. The **runbook**
  skill (in [`skills/runbook`](../skills/runbook)) is what tells Claude how to walk the runbook. The
  skill does the thinking, the mod does the showing.
- **commit-guard** (a mod) holds a commit and opens a pane so you decide file by file.
  [`scripts/require-draft-pr.sh`](../scripts/require-draft-pr.sh) is a classic hook that enforces one
  of the same rules, draft PRs, with a plain shell script and no interface.
- **approval-stats** (a mod) counts the permission prompts you answer. The built-in
  `fewer-permission-prompts` skill is what then proposes allow rules.

## Good to know before you install one

- **The API is early access.** Function hooks change between Claude Code releases. These mods were
  built and tested on Claude Code 2.1.287 to 2.1.304. A newer release can break one until it is
  updated.
- **A mod is code that runs as you.** It can read files and start processes. Read the source of a
  mod before you install it, here or anywhere else.
- **Organisations can restrict plugins.** A managed policy may block plugins, or the tools a plugin
  adds. The affected parts then do nothing.
- **Panes want room.** A pane you open with a command needs a terminal about 110 columns wide, and
  one that opens by itself about 144. They dock beside the chat in the fullscreen layout
  (`CLAUDE_CODE_NO_FLICKER=1`).

## Where to go next

- [Install the mods](installation.md)
- [The mods in this repository](../README.md#the-mods)
- [How a mod folder is laid out, and how to test one](developing.md)
