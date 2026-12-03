# Installing the mods

[Back to the README](../README.md)

There are three ways to install. Pick one and use it for every mod: installing the same mod two
ways loads it twice.

| Way | Best when | Updates |
| --- | --- | --- |
| [Plugin marketplace](#1-plugin-marketplace) | You want one or two mods, the standard way | `claude plugin update` |
| [Install script](#2-install-script) | You want several mods or all of them in one go | Run the script again |
| [By hand](#3-by-hand) | You want to read, edit or fork a mod | `git pull` |

## Before you start

- **Claude Code with function hooks.** The mods were built and tested on Claude Code 2.1.287 to
  2.1.304. Check yours with `claude --version`.
- **macOS for some features.** system-monitor reads this Mac's CPU, memory and network and draws
  nothing elsewhere. session-monitor brings a session's terminal to the front with AppleScript, and
  runbook-progress opens files in VS Code through `open`. The rest of each mod works on any platform.
- **A wide terminal.** About 110 columns for a pane you open with a command, about 144 for a pane
  that opens by itself. On a narrower terminal the mod says so instead of drawing.
- **The fullscreen layout** for docked panes: set `CLAUDE_CODE_NO_FLICKER` to `1` in the `env` block
  of `~/.claude/settings.json`.

## 1. Plugin marketplace

This repository is a plugin marketplace. At the prompt of a Claude Code terminal session:

```text
/plugin install session-monitor --marketplace aaronmedina-dev/claude-things
```

Claude Code asks whether to add the marketplace (answer `y`), then for a scope (Enter picks your
user scope), then shows the mod's settings if it has any. The mod is active from then on.

From a shell, the same thing:

```bash
claude plugin install session-monitor --marketplace aaronmedina-dev/claude-things
```

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box, then
**Plugins**, **Add marketplace** with `aaronmedina-dev/claude-things`, then **Add plugin**.

Replace `session-monitor` with any of: `approval-stats`, `assumption-review`, `clawd-wave`,
`commit-guard`, `history`, `idea-jar`, `junior-mode`, `rizz-progress`, `runbook-progress`,
`session-monitor`, `system-monitor`.

To update and remove:

```bash
claude plugin marketplace update claude-things
claude plugin update session-monitor@claude-things
claude plugin uninstall session-monitor@claude-things
```

## 2. Install script

`install.sh` installs every mod, or the ones you name. Without cloning:

```bash
# every mod
curl -fsSL https://raw.githubusercontent.com/aaronmedina-dev/claude-things/main/install.sh | bash

# only some
curl -fsSL https://raw.githubusercontent.com/aaronmedina-dev/claude-things/main/install.sh | bash -s -- clawd-wave idea-jar
```

Read a script before you pipe it into a shell. To do that, clone first and run it locally:

```bash
git clone https://github.com/aaronmedina-dev/claude-things.git
cd claude-things
./install.sh --dry-run          # prints what it would do and changes nothing
./install.sh                    # every mod
./install.sh clawd-wave idea-jar
```

| Option | What it does |
| --- | --- |
| `<mod> ...` | Install only the mods named. With none, every mod |
| `--method plugin` | The default. Runs `claude plugin install` for each mod, the same as way 1 |
| `--method dirs` | Copies each mod to `~/.claude/mods/<mod>` and adds it to `CLAUDE_CODE_PLUGIN_DIRS` in `settings.json`, the same as way 3 |
| `--uninstall <mod> ...` | Removes mods installed by the same method. Data the mods saved is kept |
| `--source <where>` | Install from another copy: `owner/repo`, a git URL or a folder |
| `--no-skill` | Do not copy the runbook skill when installing runbook-progress |
| `--dry-run` | Print each step without doing it |
| `--list` | List the mods |

What the script changes:

- With `--method plugin`, only what `claude plugin install` changes: Claude Code's own plugin
  records and the `enabledPlugins` entry in your settings.
- With `--method dirs`, the folders under `~/.claude/mods/`, and one value in
  `~/.claude/settings.json` (`env.CLAUDE_CODE_PLUGIN_DIRS`). It writes a dated backup,
  `settings.json.bak-<date>-<time>`, beside the file first, and stops without changing anything if
  the file is not valid JSON. This method needs `python3`.
- When runbook-progress is among the mods, it copies the runbook skill to `~/.claude/skills/runbook`,
  unless a folder is already there.

If `CLAUDE_CONFIG_DIR` is set, the script uses that folder in place of `~/.claude`.

## 3. By hand

Claude Code loads any folder listed in `CLAUDE_CODE_PLUGIN_DIRS` as a plugin when a session starts.

1. Get the code:

   ```bash
   git clone https://github.com/aaronmedina-dev/claude-things.git ~/claude-things
   ```

2. Copy the mods you want into your config folder (or leave them in the clone and point at it):

   ```bash
   mkdir -p ~/.claude/mods
   cp -R ~/claude-things/mods/clawd-wave ~/claude-things/mods/idea-jar ~/.claude/mods/
   ```

3. List each folder in the `env` block of `~/.claude/settings.json`, separated by `:`
   (`;` on Windows). `~` is allowed. This setting is read from your user settings only, never from a
   project's.

   ```json
   {
     "env": {
       "CLAUDE_CODE_NO_FLICKER": "1",
       "CLAUDE_CODE_PLUGIN_DIRS": "~/.claude/mods/clawd-wave:~/.claude/mods/idea-jar"
     }
   }
   ```

4. Start a new Claude Code session.

To try a mod for one session without changing any settings:

```bash
claude --plugin-dir ~/claude-things/mods/clawd-wave
```

To remove a mod, take its folder out of `CLAUDE_CODE_PLUGIN_DIRS` and delete the folder.

A mod loaded this way is watched: save a change to its code and Claude Code reloads it.

## Check that it worked

Start a new session, then:

- `claude plugin list` shows each mod, as `<mod>@claude-things` (ways 1 and 2) or under
  "Session-only plugins" (way 3).
- Type `/` at the prompt: the mod's command is in the menu, for example `/idea-jar` or `/session-monitor`.
- clawd-wave and system-monitor draw above the prompt as soon as the session starts.

## Changing a mod's settings

A mod's settings are the `userConfig` fields in its `plugin.json`. Change them in any of three ways:

- Open `/config` and find the rows named `<mod>.<setting>`, for example `commit-guard.ignorePaths`.
- Type `/config <mod>.<setting>=<value>`, for example `/config approval-stats.openOnStart=true`.
- Edit `settings.json` under `pluginConfigs["<mod>"].options`. A mod loaded from a folder may also
  be keyed `<mod>@inline`.

Each mod reads its settings when it starts. Start a new session if a change does not show. The
settings each mod has are listed in its own README.

## What goes with which mod

| Mod | Needs | Optional |
| --- | --- | --- |
| runbook-progress | Nothing to follow a runbook by hand with `/runbook-progress <file>` | The [runbook skill](../skills/runbook), so `/runbook` opens the pane by itself. The install script copies it |
| commit-guard | `git`; `gh` for the PR checks | [The draft-PR hook](#optional-the-draft-pr-hook) |
| history | Nothing | Uses session-monitor's `openFolderWith` setting when its own is empty |
| system-monitor | macOS | Sits beside clawd-wave in the band |
| approval-stats | Nothing | Pairs with the built-in `fewer-permission-prompts` skill |

Every mod works alone. None needs another mod.

## Optional: the draft-PR hook

commit-guard already adds `--draft` to every `gh pr create` Claude runs. If you want that one rule
without the mod, [`scripts/require-draft-pr.sh`](../scripts/require-draft-pr.sh) is a classic hook
that refuses a non-draft `gh pr create`. Copy it somewhere stable and list it in
`~/.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          { "type": "command", "command": "~/.claude/scripts/require-draft-pr.sh", "timeout": 10 }
        ]
      }
    ]
  }
}
```

It needs `python3`.

## Where mods keep data

Everything is under your config folder (`~/.claude`), and none of it leaves your machine.

| Data | Location |
| --- | --- |
| Idea jar | `idea-jar/ideas.json` |
| Session monitor state (per-session reports, attention flags, request and answer files) | `session-monitor/` |
| Approval counts | `approval-stats/events/<session>.jsonl` |
| System monitor's latest reading, shared by sessions | `system-monitor/sample.json` |
| Small per-mod stores, for example clawd-wave on or off | `plugins/store/` |

Uninstalling a mod leaves its data. Delete the folder to remove it.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| A mod's command is not in the `/` menu | Start a new session. Check `claude plugin list`. For way 3, check the path in `CLAUDE_CODE_PLUGIN_DIRS` exists and is in your user `settings.json`, not a project's |
| A pane opens inline instead of beside the chat | Set `CLAUDE_CODE_NO_FLICKER=1` in the `env` block of `settings.json` and start a new session |
| The mod says the terminal is too narrow | Widen it to about 110 columns, or 144 for assumption-review |
| The system-monitor panel is above or below Clawd, not beside it | Newer Claude Code builds (seen on 2.1.325) draw each mod's row in the band on its own line. On 2.1.304 the panel sits beside Clawd. In a short terminal the band can run out of rows and cut off the mod loaded last (`↓ 2 more`): load system-monitor before clawd-wave, as the install script does, so the readings stay visible, or use a taller terminal |
| Everything a mod draws shows twice | The mod is installed two ways. Remove it from `CLAUDE_CODE_PLUGIN_DIRS`, or uninstall the plugin |
| `<mod>: its ... hook was skipped` in the transcript | Another plugin, often an organisation's policy plugin, answered that event first. The mod's README says what still works |
| A mod's tools are missing (rizz-progress `progress`, runbook-progress `step`) | A managed policy blocks plugin tools. The bars and panes still follow todos, tasks and the runbook file |
| A mod does nothing and says nothing | Run `claude --debug`: the debug log has a line for every hook the engine refused, with the reason |
| `Marketplace file not found` | The source is wrong. Use `aaronmedina-dev/claude-things` exactly |
| A mod broke after a Claude Code update | The function-hook API is early access and moves between releases. Open an issue with your `claude --version` |
