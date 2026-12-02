# How a mod is built

[Back to the README](../README.md)

For reading, changing or forking the mods here. To write a new mod from nothing, ask Claude Code:
it has a built-in skill for authoring mods, and the API types it writes into each mod folder are
the reference.

## What a mod folder holds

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

## Run a mod from its folder

```bash
claude --plugin-dir mods/clawd-wave
```

The folder is watched. Save a file and Claude Code reloads the module: `register` and
`session.start` run again, the mod's stored values and session state stay, and the module's own
variables start over.

## Test and validate

| Command | What it does |
| --- | --- |
| `claude plugin test mods/<name>` | Runs every `*.test.ts` and `*.test.tsx` under the folder against the engine. Exits 1 when a test fails |
| `claude plugin validate mods/<name>` | Reads the manifest and the hooks module as the engine will, lists the hooks it registers, and reports what the engine would refuse |
| `claude plugin validate .` | Validates the marketplace file and the manifest of every mod it lists |

Every mod here has tests: 392 in total. Run them all:

```bash
for mod in mods/*/; do claude plugin test "$mod" || break; done
```

## Find out why a mod did nothing

Run `claude --debug`. A hook that fails is skipped, and the debug log has a line for every hook the
engine skipped or refused, with the reason. While a mod runs from a watched folder, the transcript
also shows one dim line naming the mod, the event and the reason.

To record a demo of a mod, [recording-demos.md](recording-demos.md) has what to type for each one.

## Add a mod to this repository

1. Create `mods/<name>/` with the layout above.
2. Add an entry to `.claude-plugin/marketplace.json`:
   `{ "name": "<name>", "source": "./mods/<name>" }`.
3. Add the name to `ALL_MODS` in `install.sh`.
4. Run `claude plugin test mods/<name>` and `claude plugin validate .`.
5. Write `mods/<name>/README.md` and add a row to the table in the root README.
