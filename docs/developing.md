# Make your own mod

[Back to the README](../README.md)

Two ways in. To make a mod of your own, ask Claude Code: recent releases write mods for you. To read,
change or fork the mods here, the second half of this page shows how one is put together.

## Ask Claude to write it

You do not have to write the code. Claude Code 2.1.287 or later (released 1 October 2026) can write a mod for you. It has a built-in skill named `plugin-authoring`, which tells Claude where to write the mod, which events and methods your release has, and how the mod gets loaded. You describe what you want in plain words.

Check your release with `claude --version`. If it is older than 2.1.287, update Claude Code first: the [setup guide](https://code.claude.com/docs/en/setup) has the steps.

1. Start a Claude Code session and ask for the mod in your own words. The example below is the one Anthropic's guide uses.

   ```text
   make a mod that shows the current git branch above the prompt
   ```

2. Claude writes the mod in a folder of its own under `~/.claude/dev-mods/`. When it saves the first file, Claude Code asks whether to turn on the mods written in this session. Choose **Turn them on**, and the mod loads when the turn ends.
3. Try it, then ask for changes in the same session ("make the branch name blue"). The mod reloads at the end of each turn that changes it.
4. When you are happy with it, ask Claude how to keep it or share it. The skill gives the one command another person runs to install your mod.

Claude loads the skill by itself when you ask for a mod. To load it yourself, type `/plugin-authoring` at the prompt.

More to ask for:

- `make a mod that plays a sound when a turn takes longer than two minutes`
- `make a mod with a /standup command that lists what changed in this repository since yesterday`
- `make a mod that asks me before Claude deletes any file`

## Learn more from Anthropic

These are Anthropic's own pages and repositories, for when you want to know how mods work underneath or see more examples than the eleven here.

| Resource | What it is |
| --- | --- |
| [Mods overview](https://code.claude.com/docs/en/plugins/mods/overview) | Anthropic's documentation: what a mod can do, how to decide whether to trust one, the mods built into Claude Code, and how mods compare with settings hooks, skills and MCP servers |
| [Create a mod](https://code.claude.com/docs/en/plugins/mods/create) | Asking Claude for a mod step by step, and a tutorial for writing one by hand. No Node.js, bundler or build step is needed |
| [Mods reference](https://code.claude.com/docs/en/plugins/mods/reference) | The files a mod is made of, the events, the places a mod can draw, and the limits |
| [Sample mods](https://github.com/anthropics/claude-code-playground/tree/main/claude-code/mods) | Three complete mods from Anthropic, each with a README on how it was built: token-weather (a forecast of your context window above the prompt), blast-radius (holds a risky shell command and shows what it would change) and replay-theater (a `/replay` command that steps through the last turn's edits). Shared as they are, without support |
| [Source of built-in mods](https://github.com/anthropics/claude-code/tree/main/mods) | Some of Claude Code's own features are mods, and their source is public: diff (the `/diff` pane), agents-md, sec-default and telemetry, each with its hooks module and tests |
| [The API types](https://github.com/anthropics/claude-code/blob/main/mods/types/claude-code.d.ts) | Every event, every method and every element a mod can draw, with doc comments. Claude Code also writes this file into each mod folder it loads |
| [The announcement](https://claude.com/blog/claude-code-mods) | "Customize Claude Code with mods in TypeScript", 1 October 2026 |
| [Changelog](https://code.claude.com/docs/en/changelog) | What changed for mods in each Claude Code release. Mods first appear in 2.1.287 |

## How the mods here are built

For reading, changing or forking the mods in this repository. The API types Claude Code writes into
each mod folder are the reference.

### What a mod folder holds

```text
mods/<name>/
  .claude-plugin/plugin.json   name, version, description and userConfig (the mod's settings)
  .claude-plugin/types/        API types, written by Claude Code on every load (not tracked)
  hooks/hooks.json             the hooks module to load: { "modules": ["./register.tsx"] }
  hooks/register.tsx           the hooks
  hooks/lib.ts                 pure helpers, kept apart so they are easy to test
  hooks/*.test.ts(x)           tests
  types/index.d.ts             the mod's own types, including the values it keeps in session state
  tsconfig.json                extends the tsconfig Claude Code writes beside the API types
  README.md                    what the mod does and how to use it
```

`.claude-plugin/types/` appears the first time Claude Code loads the mod. Until then an editor
shows unresolved imports from `'claude-code'`. That is expected.

### Run a mod from its folder

```bash
claude --plugin-dir mods/clawd-wave
```

The folder is watched. Save a file and Claude Code reloads the module: `register` and
`session.start` run again, the mod's stored values and session state stay, and the module's own
variables start over.

### Test and validate

| Command | What it does |
| --- | --- |
| `claude plugin test mods/<name>` | Runs every `*.test.ts` and `*.test.tsx` under the folder against the engine. Exits 1 when a test fails |
| `claude plugin validate mods/<name>` | Reads the manifest and the hooks module as the engine will, lists the hooks it registers, and reports what the engine would refuse |
| `claude plugin validate .` | Validates the marketplace file and the manifest of every mod it lists |

Every mod here has tests: 415 in total. Run them all:

```bash
for mod in mods/*/; do claude plugin test "$mod" || break; done
```

### Find out why a mod did nothing

Run `claude --debug`. A hook that fails is skipped, and the debug log has a line for every hook the
engine skipped or refused, with the reason. While a mod runs from a watched folder, the transcript
also shows one dim line naming the mod, the event and the reason.

To record a demo of a mod, [recording-demos.md](recording-demos.md) has what to type for each one.

### Add a mod to this repository

1. Create `mods/<name>/` with the layout above.
2. Add an entry to `.claude-plugin/marketplace.json`:
   `{ "name": "<name>", "source": "./mods/<name>" }`.
3. Add the name to `ALL_MODS` in `install.sh`.
4. Run `claude plugin test mods/<name>` and `claude plugin validate .`.
5. Write `mods/<name>/README.md` and add a row to the table in the root README.
