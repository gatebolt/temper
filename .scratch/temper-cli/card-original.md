# One CLI to install, update, check and remove a watcher VM

Setting up a watcher VM is manual today: `temper-watch install` only does the last step. Make one small CLI that does the whole job end to end.

## Commands
- **install**: installs or checks node, git, gh (2.50 or newer) and claude; turns on linger (asks for sudo); installs the temper plugin; prompts for the GitHub fine-grained token and the Kaneo key (typed by the user, never echoed or logged); then writes and starts the systemd service.
- **status**: one health report covering tool versions, gh login and the token's repos, the Kaneo key and that Kaneo can be reached, linger, Safety Net, the service, the current card, and the last events.
- **update**: pulls the new plugin version and restarts the service, since the service keeps running old code until it is reinstalled.
- **uninstall**: stops and removes the service, and deletes state, clones and the key file after a confirmation (as the README's "Stop the watcher first" section lists).
- **logs**: follows the events log, plus the service journal for crashes.
- **pause** / **resume**: stops taking new cards but finishes the current one, for maintenance or a token swap.
- **rotate**: replaces the GitHub token or the Kaneo key in one step, then restarts the service.
- **prune**: frees disk by removing old clones, worktrees and Docker leftovers from finished cards.
- **status gives fixes**: each failed check prints the exact command that fixes it.

## Later
- **Unattended install**: reads the secrets from files passed in, then deletes them, so a script (cloud-init) can build a new VM. Do this after TEMPER-1.

## Out of scope
- Creating the VM itself (for example an incus container): it depends on the host, and it belongs to TEMPER-1.

## Notes
- It can grow out of the existing `temper-watch install|uninstall|status`, or be a new name. Decide in the grill.
- Secrets stay manual input. Never put them in arguments, files the repo keeps, or logs.
- Re-running it is safe: each step checks before acting.
- Linux only, like the watcher. Check overlap with TEMPER-1 (sandboxing), which may change the VM layout.

Raised 2026-12-17 during the PR #23 rig test, where every step was done by hand.
