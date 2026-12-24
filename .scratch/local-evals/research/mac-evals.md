## Investigation, 2026-12-24: why the evals fail on the Mac

All 29 evals pass locally, once each, on the subscription (Claude Code 2.1.358, Node 26.15.1). The three runs each that CI used have not been done yet. No Mac config was changed: every change was in a temporary folder and in the environment of the eval command.

Before the workaround, `engineer-build` scored 0.38. The causes, all from the eval's sandbox on macOS:

- **git:** `/usr/bin/git` is Apple's launcher, and it fails in the sandbox with "xcode-select: Failed to locate 'git'". The real one in `/Library/Developer/CommandLineTools/usr/bin` runs by its full path, but the sandbox reports it as not executable, so a shell skips it on the PATH. A two-line wrapper script that calls the full path works.
- **node:** `fnm` puts node on the PATH through a link in `~/.local/state`, which the sandbox can't read. A copy of node and npm in the eval folder works.
- **npm test:** exits 255, as looking up `sh` stops at the first PATH folder the sandbox can't read. A short PATH works: the eval folder's tools, then the system folders.
- **Node version:** Node 22, the shell's default, prints `# pass 1` where Node 24 and 26 print `ℹ pass 1`, the format the evals were written against. The passing runs used Node 26, as `.nvmrc` says.

## The commands that passed

The PATH was the wrapper folder, the node copy's bin, /usr/bin, /bin, /usr/sbin and /sbin. `claude` was called by its full resolved path. `--case` takes no {a,b} patterns.

```bash
#!/bin/bash
# run.sh <label> <case> [runs]
W=$(dirname "$0"); mkdir -p "$W/tmp-$1"
env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN TMPDIR="$W/tmp-$1/" "$CLAUDE_BIN" plugin eval "$W/temper" --trust-plugin --scaffold --ablation none \
  --allow-tools Bash Write Edit WebFetch WebSearch "WebFetch(domain:nodejs.org)" "WebFetch(domain:raw.githubusercontent.com)" \
  --case "$2" --runs "${3:-1}" --concurrency ${J:-1} --no-publish --output-dir "$W/results-$1" --keep-temp > "$W/$1.log" 2>&1
echo "exit $?" >> "$W/$1.log"
```

```sh
#!/bin/sh
exec /Library/Developer/CommandLineTools/usr/bin/git "$@"
```
