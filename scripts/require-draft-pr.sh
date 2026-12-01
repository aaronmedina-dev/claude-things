#!/bin/sh
# PreToolUse hook (Bash): refuses a `gh pr create` that does not open the PR as a draft.
# Exit 2 sends the reason back to Claude, which retries with --draft. `--web` is let through:
# gh does not take --draft there, and the person picks draft or ready in the browser.
input=$(cat)
# Most Bash calls never mention a PR: answer those without starting Python.
case "$input" in *create*) ;; *) exit 0 ;; esac
printf '%s' "$input" | exec python3 -I -c '
import json, re, shlex, sys

command = json.load(sys.stdin).get("tool_input", {}).get("command", "")
if not re.search(r"\bgh\s+pr\s+create\b", command):
    sys.exit(0)

# A heredoc body is data (a script, a document, a PR body), not commands: drop it, so a file that
# merely mentions gh pr create is not refused. The line that opens the heredoc stays.
def without_heredocs(text):
    kept, end = [], None
    for line in text.split("\n"):
        if end is not None:
            if line.strip() == end:
                end = None
            continue
        kept.append(line)
        opened = re.search(r"<<-?\s*([\x27\x22]?)([A-Za-z_][A-Za-z0-9_]*)\1", line)
        if opened:
            end = opened.group(2)
    return "\n".join(kept)

# A new line ends a command as ; does; inside quotes it stays part of the word.
command = without_heredocs(command).replace("\n", "\n;")

SEPARATORS = {"&&", "||", ";", "|", "&"}
try:
    lexer = shlex.shlex(command, posix=True, punctuation_chars=";&|")
    lexer.whitespace_split = True
    words = list(lexer)
except ValueError:
    words = command.split()

def creates():
    segment = []
    for word in words + [";"]:
        if word in SEPARATORS:
            i = 0
            while i < len(segment) and re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", segment[i]):
                i += 1
            if segment[i:i + 3] == ["gh", "pr", "create"]:
                yield segment[i + 3:]
            segment = []
        else:
            segment.append(word)

for args in creates():
    if "--draft=false" in args:
        reason = "it asks for a ready PR (--draft=false)"
    elif any(a in ("--draft", "-d", "--draft=true", "--web", "-w", "--help", "-h") for a in args):
        continue
    else:
        reason = "it has no --draft"
    print(f"Every PR must be opened as a draft, and this gh pr create is refused because {reason}. "
          "Run it again with --draft.", file=sys.stderr)
    sys.exit(2)
'
