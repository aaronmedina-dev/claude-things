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
| A slash command answered at once, without a model call | A registered command and a `command.run` hook (`/idea`, `/sessions`) |
| A check before a tool call runs | A `tool.call` hook that can refuse, rewrite or hold the call (commit-guard) |
| A tool the model can call | A registered tool (the `progress` tool in rizz-progress) |
| Work on a timer, files, child processes, a model call | The engine interface: `$.clock`, `$.fs`, `$.process`, `$.model` |
| Settings the person can change | `userConfig` fields in the manifest, shown as rows in `/config` |

The module runs in an environment of its own, with no DOM and no Node. Everything outside it is
reached through `$`. The same mod draws in the terminal, the desktop app and VS Code, because it
describes its interface with the elements each surface provides.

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
