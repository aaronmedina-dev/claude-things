# system-monitor

[All mods](../../README.md#the-mods) · [Install](../../docs/installation.md) · Version 0.1.0

A small panel above the prompt with this Mac's CPU load, memory use and internet connection. It sits
at the right of the band, beside Clawd, and refreshes every 5 seconds. It does not matter which of
system-monitor and clawd-wave is listed first.

![The CPU, RAM and NET panel beside Clawd, with readings changing and one dropped connection that recovers](../../docs/assets/gifs/system-monitor.gif)

Use it to notice a machine running hot, or a dropped connection, without leaving Claude Code.

![System monitor at the right of the band above the prompt, with CPU, RAM and network](../../docs/assets/screenshots/system-monitor-band.png)

```text
CPU ███░░░░░░░ 34%
RAM █████████░ 90% 43/48G
NET ● online 12ms
```

**What it shows**

- **CPU**: how busy the processors are (user plus system time over one second, from `iostat`).
- **RAM**: memory in use as Activity Monitor counts it (app memory, wired and compressed, from
  `vm_stat`), as a percentage and in GB of the installed total.
- **NET**: `● online` with the round trip of one ping to `1.1.1.1`; `● online` with no time when ping
  is blocked but `captive.apple.com` answers; `○ offline` in red when neither does.
- The CPU and RAM bars are green, yellow from 70% and red from 90%. The ping time turns yellow from
  200 ms.
- On a band narrower than 128 columns the panel becomes one line under Clawd, without bars:
  `CPU 34% · RAM 90% 43/48G · NET ● online 12ms`.

**How to use it**

| You type | What happens |
| --- | --- |
| `/system-monitor off` | Hides the panel and stops taking readings |
| `/system-monitor on` or `/system-monitor` | Shows it again (no argument turns it on; it does not toggle) |

The choice is kept in the mod's store on this machine, so new sessions follow it. Sessions already
open keep showing or hiding it until they restart.

**Settings:** none; only on/off, set with the command above.

**Good to know**

- macOS only: it runs `iostat`, `vm_stat`, `sysctl` and `ping`, and `curl` when ping fails. Elsewhere
  no reading is made and nothing is drawn.
- It draws nothing until the first reading lands, and steps aside while a survey holds the band.
- Every session draws the panel but they share one reading: a reading another session took in the
  last 4 seconds is reused from `~/.claude/system-monitor/sample.json` (this machine only), so several sessions
  do not each run the commands.
- A failed reading leaves the last one on screen until the next.
- On newer Claude Code builds (seen on 2.1.325) each mod's row in the band is drawn on a line of its own, so the panel sits above or below Clawd there, not beside it. In a short terminal the band can then run out of rows, and the mod loaded last is cut off with `↓ 2 more`. With system-monitor loaded before clawd-wave, as the install script does, it is Clawd that is cropped and the readings stay visible.
- On 2.1.304 the panel is beside Clawd whichever of the two mods loads first. One arrangement still stacks it
  under Clawd: clawd-wave listed first, system-monitor last, and another mod that draws in the band
  (session-monitor, for example) between them.
- Each reading sends one ping to 1.1.1.1 and, if that fails, one HTTP request to captive.apple.com.
- Tests: `claude plugin test mods/system-monitor` (9 tests).

## Install

```text
/plugin install system-monitor --marketplace aaronmedina-dev/claude-things
```

Other ways to install, and how to remove a mod, are in the [installation guide](../../docs/installation.md).

## Try it

A quick way to see it working once it is installed. Start a new session and look above the prompt: CPU, RAM and NET are there without typing anything, and the readings change every 5 seconds. Then type:

```text
/system-monitor off
```

You should see: the panel goes. `/system-monitor on` brings it back.
