# CC Safety Net (kenryu42/cc-safety-net) — research notes

Researched 2026-12-16 against `main` (v2.9.6). Sources: repo files (paths below) and the
docs site https://ccsafetynet.com/docs (Mintlify; `.md` variants listed in `/llms.txt`).

## 5. Runtime, version, licence

- Latest release **v2.9.6**, 2026-12-12 (v2.9.5 12-11, v2.9.4 12-10: releases are frequent). npm `cc-safety-net@2.9.6`.
- **Node >= 22** (`package.json` `engines.node: ">=22"`; README "You need Node.js 22 or higher"). Built with Bun, ships `dist/` JS.
- **MIT** (`LICENSE`, `package.json` `license`, `.claude-plugin/plugin.json` `license`).
- Bins: `cc-safety-net` and `ccsn` -> `dist/bin/cc-safety-net.js` (`package.json` `bin`).
- Also a library: `checkCommand` exported (`package.json` `exports["./api"]`, `src/entries/api.ts`).

## 1. Install and wiring

Three forms, all the same hook binary:

1. **Claude Code plugin.** `npx -y cc-safety-net@latest install --claude-code` adds marketplace
   `cc-marketplace` (from GitHub `kenryu42/cc-marketplace`) and installs plugin
   **`cc-safety-net@cc-marketplace`** (docs `installation/claude-code.md`). Manual: `/plugin install cc-safety-net@cc-marketplace`.
   Plugin manifest: `.claude-plugin/plugin.json` (name `cc-safety-net`).
   Plugin hook (`hooks/hooks.json`): PreToolUse, **no matcher (all tools)**, command
   `node "${CLAUDE_PLUGIN_ROOT}/dist/bin/cc-safety-net.js" hook --coding-cli`.
2. **npm package** `cc-safety-net` (npx).
3. **Plain settings.json hook — yes, officially supported.** Docs `guides/cloud-environments.md`:
   ```json
   { "hooks": { "PreToolUse": [ { "matcher": "*", "hooks": [
       { "type": "command", "command": "npx -y cc-safety-net@latest hook --coding-cli" } ] } ] } }
   ```
   `hook --coding-cli` (alias `-cc`, legacy `--claude-code`) is "the canonical hook entrypoint, the
   same one the installed plugin invokes" (docs `reference/cli/hook.md`). It reads the PreToolUse JSON on
   stdin and prints a deny (or, see below, an "ask"). Cost: one npx spawn per tool call — better to
   install globally / pin a version and call `node <path>/dist/bin/cc-safety-net.js hook --coding-cli`.
   Since the hook is a shell command, env vars can be prefixed in the command string
   (`CC_SAFETY_NET_HOME=... CC_SAFETY_NET_WORKTREE=1 ... hook --coding-cli`).
- Claude Code fails open if the hook crashes/times out; plugin does not set `"onFailure": "block"`
  (CC >= 2.1.295 supports it) — our own settings entry could set it.
- Deny verified to hold in `default`, `auto`, `bypassPermissions` modes (docs claude-code page).
- **"ask" caveat:** at `standard` level, in permission modes `default|acceptEdits|plan|auto`, two
  "could not verify" denials become `permissionDecision: "ask"` (`src/hosts/claude-code/hook.ts`
  `PERMISSION_MODES_THAT_PROMPT_ON_ASK`). At `strict`/`paranoid` it never asks. For unattended runs use strict.
- Other agent integrations exist (Codex, Cursor, etc.) — irrelevant here.

## 2. What it blocks out of the box

Tools hooked in Claude Code: **all tools** (no matcher). Shell analysis for `Bash`, `PowerShell`,
`Monitor` (`src/hosts/claude-code/hook.ts` `CLAUDE_CODE_COMMAND_TOOLS`). File tools get path checks
for secret protection only: Read, Write, Edit, MultiEdit, NotebookEdit, Glob, Grep, LS, etc.
(`src/core/tool-input.ts` PATH/GREP/GLOB tool name sets).

Destructive (docs `reference/blocked-commands.md`, code `src/gate/analyzer/git/rules.ts`, `src/core/rules/destructive.ts`):
- git: `reset --hard|--merge`, `clean -f`, `checkout -- <files>`/`checkout .`/`--force`/`<ref> -- <path>`,
  `restore <files>`, `switch -f|--discard-changes`, `rm -f`, `push --force|-f` (`--force-with-lease` allowed),
  `push --delete`, `push --mirror`, `branch -D`, `rebase --abort`, `merge --abort`, `tag -d`, `reflog delete`,
  `stash drop|clear`, `worktree remove --force`, `-c alias.x='!...'`, inline `GIT_SSH_COMMAND` on network cmds.
- `rm -rf` outside cwd / root / home (inside cwd allowed unless paranoid), `find -delete`, `rsync --delete`,
  disk tools (dd, mkfs...), `curl|bash`, cloud metadata endpoints, unshare, container runs that mount host.
- Sees through `bash -c`, `python -c`/`node -e` (dangerous content), `sudo`, `env`, `xargs`, `parallel`,
  wrappers (`timeout`, `nohup`, ...), and reads local shell scripts (`sh x.sh`) best-effort. Does NOT read
  `python3 tool.py` files.
- 10 **catastrophic** rules (rm of `/` or home, deleting `.git` metadata, ...) can never be turned off.
- Always-on guards: `guard.policy-config` (agent can't modify/delete any `policy.json`),
  `guard.policy-apply` (agent can't run `policy apply`).

Secrets (docs `reference/secret-protection.md`, code `src/core/rules/secret.ts`, `src/gate/secret/secret-protection.ts`):
- 138 rules; blocks **reads and writes** from shell AND file tools: `.env*` basenames, `~/.ssh`, `~/.aws`,
  `~/.gcp`, `~/.config/gcloud`, `~/.kube/config`, `~/.docker/config.json`, `~/.config/gh/hosts.yml`, key
  files/extensions, coding-CLI credentials (on). Coding-CLI *config* tier (e.g. `~/.claude/settings.json`)
  is **off by default** (13 rules, opt-in via `"on"`).
- `cat .env`, `curl -d @.env`, `python -c "open('.env')"`, `docker compose config` all block.
- Standard allows existence checks (`test -f .env`, `ls ~/.ssh`); strict blocks them.

## 3. Custom rules

Two files, two scopes (docs `configuration/custom-rules.md`, `configuration/policy.md`, `configuration/environment.md`;
code `src/core/policy/paths.ts`, `rules-config.ts`, `rulebook.ts`):

| File | User scope | Project scope |
|---|---|---|
| `policy.json` (levels, rule on/off, allow/deny paths, worktree mode) | `~/.cc-safety-net/policy.json` or `$CC_SAFETY_NET_HOME/policy.json` | `<session cwd>/.cc-safety-net/policy.json` |
| `rule.json` (lists rulebooks, overrides, wrappers, command_tools) | `~/.cc-safety-net/rules/rule.json` | `.cc-safety-net/rules/rule.json` |
| rulebook | `.../rules/<name>/rulebook.json` | `.cc-safety-net/rules/<name>/rulebook.json` |

- "Project" = the directory the agent session runs in (not changed by `cd`). Files are re-read on every tool call.
- Merge: project overrides user for scalars; allow/deny path lists are unioned; `messages`/`audit` user-only.
  `CC_SAFETY_NET_PROJECT_TIGHTEN_ONLY=1` drops project weakenings.
- Rulebook example (v2, blocks every `git push`):
  ```json
  { "rulebook_version": 2, "name": "temper", "version": "1.0.0", "allowed_commands": ["git","gh"],
    "rules": [ { "name": "no-push", "command": "git", "match": { "command_path": ["push"] },
                 "reason": "Cards never push; results land on the local bare repo.", "intent": "hard_stop" } ] }
  ```
  rule.json: `{ "version": 1, "rules": ["temper"], "overrides": {}, "transparent_wrappers": [] }`.
  v1 rules: `command` + optional `subcommand` + non-empty `block_args` (any token present blocks).
  v2: `match.command_path` (non-empty, exact words in order), optional `any_args`, `exclude_args` (literal tokens).
  Intents: `hard_stop|use_alternative|scope_down|manual_only|stop_and_explain`.
- **Deny-only.** "Custom rules only add blocks. They never relax a built-in rule." No allow rules.
  `command_path` cannot be empty, so **no rule can match every call of a command** (docs say so
  explicitly for `aws`). "Deny all `gh` except `gh repo view --json defaultBranchRef`" is therefore **not
  expressible exactly**: you'd enumerate a v2 rule per gh top-level subcommand (`pr`, `api`, `issue`,
  `release`, `repo`, `workflow`, `auth`, `secret`, `run`, aliases, extensions...) and use
  `exclude_args: ["defaultBranchRef"]` on `["repo","view"]` — literal-token matching, fragile, and new/
  extension subcommands slip through. Use Claude Code `permissions` (allow/deny) for that instead.
- Custom rules match shell commands only, never file tools ("a rule cannot protect a file such as ~/.zshrc").
- Per-session / per-project: yes via (a) project files in the session cwd, (b) `CC_SAFETY_NET_HOME=<dir>`
  moves the whole user scope (policy.json + rules/), so a launcher can point each session at a
  temper-generated config dir. No env var for an arbitrary rule file path.
- **Path rules:** `secret_protection.deny_paths` blocks all read+write of a named file/folder (shell and
  file tools), can't be home or above. `destructive_command_protection.allow_paths` exempts dirs from
  recursive-delete rules. There is **no "deny writes outside folder X"** containment; docs say "No complete
  filesystem containment" (`guides/known-limitations.md`).
- `rule.json` and rulebooks are NOT protected from the agent (only `policy.json` is): an agent could edit
  them to drop our rules unless they live outside its reach (e.g. under `CC_SAFETY_NET_HOME`, ideally
  plus Claude Code deny rules on that path, or a secret deny_path covering it).

## 4. Modes, env vars, worktrees

Env vars (`src/core/policy/env.ts` `ENV_FLAGS`; docs `configuration/environment.md`):
`CC_SAFETY_NET_LEVEL=standard|strict|paranoid` (raises only), `CC_SAFETY_NET_STRICT`, `_PARANOID`,
`_PARANOID_RM`, `_PARANOID_INTERPRETERS`, `CC_SAFETY_NET_WORKTREE`, `CC_SAFETY_NET_HOME`,
`CC_SAFETY_NET_PROJECT_TIGHTEN_ONLY`, `CC_SAFETY_NET_AUDIT_SCOPE=all|blocked`, `CC_SAFETY_NET_DEBUG`,
`CC_SAFETY_NET_NO_UPDATE_CHECK`. Legacy `SAFETY_NET_*` aliases. Env can raise, never lower.
- strict = fail_closed (unparseable cmds, odd heredocs e.g. `python3 - <<'PY'`, `rm -rf "$x"`, remote uploads, secret existence checks).
- paranoid = strict + `rm -r` inside cwd blocked + every `python -c`/`node -e` blocked.

Worktree mode (`CC_SAFETY_NET_WORKTREE=1` or `workflow.worktree_mode: true`; code
`src/gate/analyzer/git/worktree-relaxation.ts`; docs `configuration/modes.md`): inside a **confirmed linked
worktree** allows `git reset --hard`, `git reset --merge`, `git clean -f`/`-fd`, `git restore`, `git checkout -- f`,
`git checkout --force`, `git switch -f|--discard-changes`, `git rm -f`, `git rebase --abort`, `git merge --abort`
(all flagged `localDiscard` in `git/rules.ts`). Never relaxed: push --force, branch -D, stash drop/clear,
worktree remove --force, main worktree, submodules.
Gotchas that keep the block:
- **`git reset --hard <ref>` (e.g. `origin/main`, `HEAD~1`) is NOT relaxed** — any positional after
  reset makes it `sharedState` (`resetHasRef` in `src/gate/analyzer/git/rules.ts`). Only bare `git reset --hard`
  (or `-- paths`). To allow with a ref you must turn `git.reset-hard` off globally for that scope.
- `git clean -ffd` (two -f) not relaxed; dynamic args (`$`, `*`, `?`, `[`), `git -C <path>`
  unresolvable, `--git-dir/--work-tree`, `GIT_DIR`/`GIT_WORK_TREE`/`GIT_INDEX_FILE` env, recurse-submodules,
  `checkout -B -f` all keep the block.
- Repos under a temp dir (`/tmp`) already allow discards without worktree mode.

## Fit with temper's plan

- Wiring: feasible — per-session settings `hooks.PreToolUse` with `matcher: "*"` and command
  `CC_SAFETY_NET_HOME=<temper dir> CC_SAFETY_NET_LEVEL=strict CC_SAFETY_NET_WORKTREE=1 <node> <pinned cc-safety-net.js> hook --coding-cli`.
- Destructive + secrets: covered well, including file tools.
- Temper-only rules: only **denies** of specific command shapes are expressible. Allow-list rules
  ("only this gh form"), "nothing outside the worktree" write containment, and per-file rules for tool
  writes (except deny_paths) are not. Those must stay in Claude Code permissions or our own hook.
- `git reset --hard <ref>` in the card's worktree stays blocked under worktree mode.
