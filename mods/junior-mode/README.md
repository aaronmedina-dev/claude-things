# junior-mode

[All mods](../../README.md#the-mods) · [Install](../../docs/installation.md) · Version 0.1.0

One command that changes who Claude writes for. With junior mode on, Claude explains things, asks
its questions and writes documentation for a junior technical reader, at a level from 1 to 5 that
you pick. It has no pane: it works on the words, not on the interface.

Use it when an explanation is going over your head, when you are gathering requirements from someone
less technical, or when the documentation you are writing is for people newer than you.

```text
/junior-mode 2
Junior mode on at level 2 of 5 (knows the basic terms), from your next message until this session
ends. /junior-mode off turns it off.
```

**The levels**

| Level | The reader | What Claude does |
| --- | --- | --- |
| Off | No reader is set | Writes as it normally does: short, and assuming you know the terms it uses |
| 1 | New to technical work, has not programmed | Everyday words, no acronyms, an everyday comparison for each new concept, one idea at a time |
| 2 | Knows the basic terms, little hands-on experience | Defines every technical term on first use, spells out each step, says why before how |
| 3 | A junior developer who reads code | Assumes common programming terms, explains what is specific to the stack or the business, says what each command does |
| 4 | A junior who already works on this stack | Assumes the stack's terms, gives the reason and the trade-off for each decision, says what can go wrong |
| 5 | A strong junior, close to mid-level | Normal technical language, with no skipped steps and no unexplained shorthand |

The same question with the mode off and at three levels (an illustration of the difference, not captured output):

```text
What is a webhook?

Off      An HTTP callback: the provider POSTs event payloads to an endpoint you expose. Verify the
         signature, return a 2xx fast and keep the handler idempotent.

Level 1  A webhook is a way for one app to tell another app that something happened, without being
         asked. Think of a doorbell: you do not keep opening the door to check for visitors, the
         bell tells you when one arrives.

Level 3  A webhook is an HTTP request that another service sends to your app when an event happens,
         for example when a payment succeeds. You give the service a URL, it sends a POST request
         with a JSON body to that URL, and your code handles it.

Level 5  A webhook is an event callback over HTTP: the provider POSTs a signed JSON payload to an
         endpoint you register. Verify the signature, answer with a 2xx quickly and do the work
         afterwards, because providers retry on a timeout, so the handler must be safe to run twice.
```

Off and level 5 are not the same. Level 5 still uses technical language, but it leaves no step out
and explains its shorthand, where a normal answer assumes you can fill the gaps.

**How to use it**

| You type | What happens |
| --- | --- |
| `/junior-mode on` | Turns it on at the level last used in this session, or at the default level (3) |
| `/junior-mode 1` to `/junior-mode 5` | Turns it on at that level, or changes the level. `/junior-mode on 4` and `/junior-mode level 4` do the same |
| `/junior-mode off` | Turns it off and tells Claude the earlier level no longer applies |
| `/junior-mode` | Says whether it is on, at which level, and lists the levels |

While it is on, the status line under the prompt reads `junior mode 3 · junior developer`.

**What it changes, and what it leaves alone**

| Written at the level | Left as it is |
| --- | --- |
| What Claude explains or reports to you | Code, identifiers and commands |
| The questions Claude asks you: requirements, clarifications, choices | Commit messages and pull request descriptions |
| Documentation Claude writes or edits: READMEs, guides, doc pages | A piece whose audience you name ("write this for the security team") |

Simpler wording never means less information: Claude is told to keep every fact, step and warning,
and not to talk down to the reader.

**Subagents get the level too.** An agent Claude starts while the mode is on (through the Agent tool
or a workflow) has the level added to the end of its task, so documentation written by an agent
comes out at the same level. The agent's own report back to Claude stays in normal technical
language, because Claude reads it, not the reader.

**Settings**

| Setting | Default | What it does |
| --- | --- | --- |
| `defaultLevel` | `3` | The level `/junior-mode on` starts at when you have not picked one in this session. One of `1` to `5` |

Change it with `/config junior-mode.defaultLevel=2`.

**Good to know**

- It lasts for the session. Every new session starts with it off, so you turn it on each time you
  want it.
- It takes effect from your next message. The mod attaches a short hidden note (about 180 words) to
  every prompt while it is on, which you never see in the transcript. That costs roughly 250 tokens
  per prompt.
- The mod makes sure Claude is told on every prompt. How well the writing matches the level is still
  up to the model, as with any instruction. Repeating the note on every prompt is what keeps it
  from fading in a long session.
- Turning it off does not rewrite what was already said. Claude is told the earlier notes are over
  and writes normally from the next message.
- A fork of the conversation already carries the notes and is not given another. A resumed agent
  keeps the task it started with.
- An agent that was already running when you turned the mode on does not get the level.
- Claude Code's output styles also change how Claude answers, as a setting that stays until you
  change it. This mod is for switching by the session, with levels, from one command.
- Tests: `claude plugin test mods/junior-mode` (19 tests).

## Install

```text
/plugin install junior-mode --marketplace aaronmedina-dev/claude-things
```

Other ways to install, and how to remove a mod, are in the [installation guide](../../docs/installation.md).

## Try it

A quick way to see it working once it is installed. In any session, ask a question three times: with the mode off, at level 1 and at level 5.

**Step 1**

```text
What is a webhook, and when would I use one?
```

You should see: a normal answer, to compare against.

**Step 2**

```text
/junior-mode 1
```

You should see: "Junior mode on at level 1 of 5 (new to tech)", and `junior mode 1 · new to tech` on the status line. Ask the same question again: everyday words, a comparison, no acronyms.

**Step 3**

```text
/junior-mode 5
```

You should see: the status line changes to `junior mode 5 · strong junior`. Ask the question once more: technical language, with no step skipped. `/junior-mode off` goes back to normal.
