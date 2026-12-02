# claude-things

Things I built for [Claude Code](https://claude.com/claude-code). For now that means **mods**: small
plugins that add panes, status rows, slash commands and safety checks to Claude Code itself, or change
how Claude writes to you.

Documentation with screenshots: **[aaronmedina-dev.github.io/claude-things](https://aaronmedina-dev.github.io/claude-things/)**

![Commit check holding a commit for an AI co-author trailer and personal details in a config file, then Claude committing the clean file](docs/assets/gifs/commit-guard.gif)

## What a mod is

A mod is a program of **function hooks** that runs inside Claude Code. A skill or a command gives
Claude instructions. A mod changes the app Claude runs in: it can draw a pane beside the chat, put a
row above the prompt, answer a slash command without a model call, or hold a tool call until you
decide.

| | Mod | Skill | Command |
| --- | --- | --- | --- |
| What it is | Code that hooks Claude Code's events | Instructions Claude loads for a kind of task | A saved prompt you run with `/name` |
| Who acts on it | Claude Code's engine | The model | The model |
| Same result every time | Yes | No | No |
| Can draw interface | Yes | No | No |

The longer version, with classic hooks in the comparison and how to choose between them:
[What mods are](docs/what-are-mods.md).

## The mods

| Mod | What it gives you | Command | Opens by itself? |
| --- | --- | --- | --- |
| [session-monitor](mods/session-monitor/README.md) | Every running session on this machine, by repository and worktree: who needs you, who is working, who is done, with a live transcript tab for each | `/sessions` | Status row always; pane only if `openOnStart` |
| [history](mods/history/README.md) | Searchable list of past sessions, inside their transcripts too, with a ready resume command | `/history [words]` | No |
| [assumption-review](mods/assumption-review/README.md) | After each task, the assumptions Claude made, for you to confirm or correct | `/assumptions`, `/review-assumptions [on\|off]` | Yes, after a task with assumptions |
| [commit-guard](mods/commit-guard/README.md) | Holds Claude's commits and PRs that contain secrets, personal info, config files, AI traces or needless length, and opens every PR as a draft | none | Yes, when something is flagged |
| [idea-jar](mods/idea-jar/README.md) | One list of ideas shared by every session | `/idea [title \| details]` | No |
| [approval-stats](mods/approval-stats/README.md) | How many permission prompts you answer by hand, and how long they wait on you | `/approval-stats [show\|hide\|demo]` | Only if `openOnStart` |
| [system-monitor](mods/system-monitor/README.md) | CPU, memory and internet connection above the prompt | `/system-monitor [on\|off]` | Yes, at session start |
| [clawd-wave](mods/clawd-wave/README.md) | An animated Clawd above the prompt | `/clawd-wave [on\|off]` | Yes, at session start |
| [runbook-progress](mods/runbook-progress/README.md) | A pane following the status table of the runbook `/runbook` works through: phases, steps and bars on the steps under way | `/runbook-progress [runbook.md\|stop]` | Yes, when a runbook starts or resumes |
| [rizz-progress](mods/rizz-progress/README.md) | A progress bar above the prompt for the session's plan, and a panel of every agent with its model, context, cost and time | `/rizz-progress [on\|off]` | Bar while there is a plan; panel when a plan or a workflow starts |
| [junior-mode](mods/junior-mode/README.md) | Claude explains, asks and writes documentation for a junior technical reader, at a level from 1 to 5 | `/junior-mode [on\|off\|1-5]` | No pane; off until you turn it on in a session |

Each mod's README has its demo, screenshots, controls, settings and limits.

The screenshots and GIFs are real captures of Claude Code running these mods on made-up demo
projects. Most were recorded in a sandbox with a placeholder account, and the GIFs have idle time
trimmed.

## Install

One mod, at the prompt of a Claude Code session:

```text
/plugin install session-monitor --marketplace aaronmedina-dev/claude-things
```

Every mod, from a shell:

```bash
curl -fsSL https://raw.githubusercontent.com/aaronmedina-dev/claude-things/main/install.sh | bash
```

Or clone and look first:

```bash
git clone https://github.com/aaronmedina-dev/claude-things.git
cd claude-things
./install.sh --dry-run
./install.sh clawd-wave idea-jar
```

Then start a new Claude Code session. The [installation guide](docs/installation.md) covers all
three ways to install (marketplace, script, by hand), updating, removing, settings and
troubleshooting.

**Needs:** a Claude Code release with function hooks. These were built and tested on 2.1.287 to
2.1.304. The API is early access and changes between releases, so a newer release can break a mod
until it is updated. system-monitor is macOS only.

## What is in this repository

```text
.claude-plugin/marketplace.json   makes the repository a plugin marketplace
install.sh                        installs every mod, or the ones you name
mods/<name>/                      one folder per mod: manifest, hooks, tests, README
skills/runbook/                   the skill runbook-progress pairs with
scripts/require-draft-pr.sh       an optional classic hook: every PR Claude opens is a draft
docs/                             what mods are, installation, making your own mod, screenshots
```

## A note on trust

A mod is code that runs as you, inside Claude Code. It can read files and start processes. Read the
source before you install one, from here or from anywhere else. Everything these mods store stays
under `~/.claude` on your machine. Three of them reach outside it: system-monitor pings `1.1.1.1`
(and requests `captive.apple.com` when ping is blocked), commit-guard asks `gh` whether the
repository is public, and assumption-review makes one extra model call per task through Claude Code.

## Licence and credits

[MIT](LICENSE). The progress mods adapt parts of
[savvy-progress](https://github.com/JohnnyVizz/claude-kit/tree/main/plugins/savvy-progress) (MIT);
see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

This is a personal project. It is not affiliated with or endorsed by Anthropic.
