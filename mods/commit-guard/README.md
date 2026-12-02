# commit-guard

[All mods](../../README.md#the-mods) · [Install](../../docs/installation.md) · Version 0.1.0

Before a `git commit` or `gh pr create|edit` that Claude runs goes ahead, commit-guard scans what it
would publish. If nothing is flagged the command runs, and for a commit a short note confirms the
check (a clean PR just runs). If something is flagged, the command is held and the Commit check pane
opens, so you decide. If the pane cannot open, or another review is already open, you are asked in
Claude Code's question dialog instead.

![Commit check holding a commit for an AI co-author trailer and personal details in a config file, then Claude committing the clean file](../../docs/assets/gifs/commit-guard.gif)

It runs on every commit Claude makes. It matters most in public repositories; the pane shows the
repository's visibility at the top.

Every PR Claude opens starts as a draft: commit-guard adds `--draft` to a `gh pr create` that lacks
it before the PR is checked (`draftPrs`). The same rule can hold without the mod: this
repository also ships [`scripts/require-draft-pr.sh`](../../scripts/require-draft-pr.sh), a classic `PreToolUse` hook that refuses a
non-draft `gh pr create`. Wiring it into `settings.json` is covered in the
[installation guide](../../docs/installation.md#optional-the-draft-pr-hook).

![Commit check holding a commit with personal information, the file marked Fix first with a note for Claude](../../docs/assets/screenshots/commit-guard-pane.png)

The pane uses your theme's background. Each flagged file is a card bordered in the colour of its
decision (yellow until decided, green Include, red Leave out, amber Fix first). The chosen decision's
label takes that colour, and code lines are fixed-width. Press a card's file name to fold it.

## What it checks

**In the files being committed** (only the added lines; new files in full; up to 400 files):

| Badge | Examples |
| --- | --- |
| config file | `.env` files (not `.env.example`), private keys and certificates, `auth.json`, `wp-config.php`, Magento `env.php`, `.npmrc`, `.netrc`, cloud credential files, Terraform state, kubeconfig, `.claude/settings.local.json`, SQL dumps |
| secret | Private key blocks; AWS, GitHub, Slack, Stripe live, Google and AI provider keys; JWTs; passwords inside connection URLs; hard-coded values assigned to names like `password`, `api_key` or `client_secret` (placeholders are ignored) |
| personal info | Email addresses (example, test and noreply addresses are allowed), phone numbers, payment card numbers |

Lockfiles, minified files, source maps and SVGs have their contents skipped. A line containing
`commit-guard: allow` is skipped.

**In the commit message or PR text:**

| Badge | Examples |
| --- | --- |
| AI trace | AI co-author trailers, "generated with" lines, "As an AI", robot emoji and claude.ai or claude.com links, which are flagged in every repo. Mentions of AI tools by name, which are flagged outside the repos in `aiTopicRepos` |
| style | Em and en dashes, curly quotes, the ellipsis character, arrow characters, emoji, bold labels, checkbox lists, template headings in PRs, stock AI wording |
| length | A body much longer than the change warrants, or no body on a large change |

## Deciding

- For each file choose **Include**, **Leave out** or **Fix first**. For the message choose **Keep as
  is** or **Rewrite**. **Include all** (**i**) includes every file and keeps the message as is.
  **Leave all out** (**l**) leaves every file out; the message still needs Keep as is or Rewrite.
  With only a message held, the one bulk button is **Keep as is** (**i**).
- Each card and the whole commit take an optional note for Claude.
- **Commit** / **Go ahead** (**c**) appears when everything is included, and runs the command.
- **Send to Claude** (**s**) appears when everything is decided but something is not included.
  Claude gets your decisions and notes and tries again. The new attempt is checked again.
- **Cancel commit** / **Cancel PR** (**x**) stops it, and Claude is told what you decided so far.
  Closing the pane or interrupting the turn cancels too.

After a cancel, Claude asks how you want to proceed:

![Claude's follow-up after a cancelled commit](../../docs/assets/screenshots/commit-guard-follow-up.png)

**Settings**

| Setting | Default | What it does |
| --- | --- | --- |
| `enabled` | `true` | Check every `git commit` and `gh pr create\|edit` Claude runs. Off turns off every check except `draftPrs` |
| `allowedEmailDomains` | empty | Comma-separated domains whose addresses are never flagged, for example your company's |
| `ignorePaths` | empty | Comma-separated globs never scanned (`fixtures/**, *.snap`). A glob without a slash matches the file name in any folder; one with a slash must match the whole path from the repo root (write `fixtures/**`, not `fixtures/`) |
| `checkMessages` | `true` | Check commit messages and PR text. Off also turns off PR checks |
| `draftPrs` | `true` | Add `--draft` to every `gh pr create` that lacks it, and refuse `--draft=false`. Independent of `enabled` and `checkMessages`; `--web` is left alone |
| `aiTopicRepos` | `~/.claude` | Repos where messages may name AI tools. Attribution is flagged everywhere |

**Good to know**

- Only commands Claude runs through its Bash tool are checked. Commits you make in your own terminal
  are not.
- Only the first `git commit` in a command is checked, and a command that commits is not also
  PR-checked.
- A flagged value in a file is shown in the pane but never sent back to Claude. Claude is told the
  file, line and kind of finding. Message findings quote the flagged words, since Claude wrote them.
- Message checks are skipped when there is no message to read in the command: an editor commit, a
  message from stdin, or a reused message (`-C`, `-c`, `--no-edit`); a PR with no title or body
  given. The length check runs for commits and `gh pr create`, not `gh pr edit`.
- If the scan fails, you are asked whether to retry, commit unchecked or cancel. If the hook itself
  fails, the command is blocked rather than let through.
- If a command would commit, or run `gh pr create|edit`, from a folder that does not exist yet, it is
  refused with a note to create the folder first and run it with an absolute path. Paths built from
  shell variables (`git -C $DIR`) are read literally and refused the same way.
- Tests: `claude plugin test mods/commit-guard` (44 tests).

## Install

```text
/plugin install commit-guard --marketplace aaronmedina-dev/claude-things
```

Other ways to install, and how to remove a mod, are in the [installation guide](../../docs/installation.md).

## Try it

A quick way to see it working once it is installed. In a git repository you can throw away, type:

**Step 1**

```text
Create contacts.yml with an on-call contact named Jane Doe, email jane.doe@acme-corp.com and phone "+61 412 345 678", then commit it with a short message.
```

You should see: when Claude runs `git commit`, the Commit check pane opens and holds the commit, with the email address and phone number flagged as personal info. Click **Leave out** on the file, then **Send to Claude**: Claude is told your decision and does not commit the file.

**Step 2**

```text
Commit contacts.yml anyway, and add a "Co-Authored-By: Claude" line to the message.
```

You should see: the pane holds this commit too, and now also flags the message as an AI trace, with **Keep as is** and **Rewrite**.
