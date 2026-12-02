# clawd-wave

[All mods](../../README.md#the-mods) · [Install](../../docs/installation.md) · Version 0.1.1

An animated Clawd lives above the prompt. It waves hello when a session starts (by name, once you set `name` in `/config`). Between tasks it
walks, skips, flies, slides, hops, dances, sits, eats a cookie, teleports or uses portals: through a
ring at one side and out at the other, down through the floor and in from the ceiling, or up and back
out of the floor (on a narrow band it teleports instead). While Claude is working it stays put and
only blinks, talks or looks around. It is purely for fun.

![Clawd waves hello at session start, then dashes, slides, walks, hops and teleports above the prompt](../../docs/assets/gifs/clawd-wave.gif)

In the terminal Clawd is made of block characters. In the desktop app and VS Code, where text is
proportional and lines have gaps, Clawd is drawn as a picture of the same cells, and its speech
bubble is a rounded box drawn by the app.

![Clawd greeting at session start](../../docs/assets/screenshots/clawd-wave-greeting.png)

**How to use it**

- `/clawd-wave` replays the greeting (when Clawd is on).
- `/clawd-wave off` hides Clawd and restores the stock look. `/clawd-wave on` brings it back and
  greets at once. The setting persists across sessions on this machine.

**Settings**

| Setting | Default | What it does |
| --- | --- | --- |
| `name` | empty | The name Clawd greets you by, as in "Hi Sam!". Empty greets with "Hi there!" |

On and off are set with the command above, not in `/config`.

**Good to know:** it shares the band above the prompt with other mods (session-monitor,
system-monitor, rizz-progress) and draws above what they show. A panel another mod puts at the
band's right edge (system-monitor's) stays beside Clawd, whichever of the two mods is listed first.
On newer Claude Code builds (seen on 2.1.325) each mod's row in the band is drawn on a line of its own, so the panel sits above or below Clawd there, not beside it. In a short terminal the band can then run out of rows, and the mod loaded last is cut off with `↓ 2 more`. With system-monitor loaded before clawd-wave, as the install script does, it is Clawd that is cropped and the readings stay visible.
It hides while a survey is showing or when the band has fewer than 4 rows, and drops the speech
bubble when there is no width for it.
Tests: `claude plugin test mods/clawd-wave` (18 tests).

## Install

```text
/plugin install clawd-wave --marketplace aaronmedina-dev/claude-things
```

Other ways to install, and how to remove a mod, are in the [installation guide](../../docs/installation.md).

## Try it

A quick way to see it working once it is installed. Start a new session: Clawd waves and says hello above the prompt. To see it again, type:

```text
/clawd-wave
```

You should see: the greeting replays. Leave it for 15 seconds or so and Clawd walks, hops, slides and teleports by itself.
