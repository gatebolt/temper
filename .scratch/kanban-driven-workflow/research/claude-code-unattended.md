# Claude Code — facts for unattended card sessions (code.claude.com docs, 2026-12-14)

- Plugin hooks (`hooks/hooks.json`) fire in **every** session the plugin is enabled in; no session scoping. => Guardrails must not ship as plugin hooks (R3); pass them per card session via `--settings <file>`.
- `claude -p` flags: `--settings`, `--plugin-dir`, `--permission-mode` (default|acceptEdits|plan|auto|dontAsk|bypassPermissions), `--allowedTools/--disallowedTools`, `--max-turns`, `--output-format stream-json --verbose`, `--append-system-prompt[-file]`, `--permission-prompts none`. Plugin slash commands work in -p when the prompt starts with `/`.
- Default -p mode denies anything needing approval unless allowed.
- Deny rules hold in every mode incl. bypassPermissions; hooks can't override deny/ask rules. `Bash(git push *)` doesn't match `git -C . push` — use a PreToolUse hook for those forms.
- PreToolUse input: session_id, cwd, permission_mode, tool_name, tool_input. Deny: stdout `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"…"}}` or exit 2.
- `${CLAUDE_PLUGIN_ROOT}` is substituted in command/skill markdown but not exported to Bash tool env; `bin/` at plugin root is on the Bash PATH.
- Monitor tool streams a background command's lines back to the session (max 30 min); Bash run_in_background writes to a file.
- Plugin monitors don't start under -p.

## Bash sandbox for card sessions (sandboxing.md, sandbox-setup.md, sandbox-reference.md, settings-reference.md)

- `sandbox.*` keys apply through `--settings` (the reference names `--settings` for allowUnsandboxedCommands, excludedCommands, strictAllowlist; `sandbox.enabled` via `--settings` not shown as an explicit example → verify live).
- Keys: enabled, autoAllowBashIfSandboxed, allowUnsandboxedCommands (false ⇒ dangerouslyDisableSandbox ignored), excludedCommands, failIfUnavailable, filesystem.{allowWrite,denyWrite,denyRead,allowRead}, network.{allowedDomains,deniedDomains,allowUnixSockets,allowLocalBinding,strictAllowlist}, credentials.files [{path,mode:"deny"}], credentials.envVars [{name,mode:"deny"}].
- Writes default to cwd + $TMPDIR + --add-dir. Worktree gotcha: git in a linked worktree writes to the main repo's `.git` — it must stay writable or commits fail.
- Hidden by default: ~/.ssh keys, ~/.aws, gcloud, azure, gnupg, Claude tokens. NOT hidden: ~/.config/gh, npm, git-https creds, docker creds — gh/git need these to push and open PRs.
- Child processes of Bash/Monitor run in the sandbox (a script running `git push --force` is still confined; network via proxy).
- macOS needs nothing installed; Linux needs bubblewrap + socat.
- Read tool is not sandboxed → pair with `Read(...)` deny rules.
- Docker socket under sandbox unconfirmed; docs' example for excludedCommands is `docker compose *`.
- Docs: sandbox is not a security boundary.

## Long-running processes

- Bash run_in_background: unattended runs stopped at 30 min / `timeout` ≤ 2 h; "A local terminal session has no limit on background commands." Raise caps with BASH_MAX_TIMEOUT_MS / BASH_DEFAULT_TIMEOUT_MS.
- Monitor: watch ends at deadline (≤30 min, ≤10 min in -p); re-arm by starting a new `tail -F <log>` Monitor.
- What happens to background commands when an interactive session exits: unconfirmed → test.
