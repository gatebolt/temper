# How agents nested two or more levels deep are stored

Checked 2026-12-19 on this Mac: all 3,409 `agent-*.meta.json` files under `~/.claude/projects`.

- `spawnDepth` counts: 3,352 at 1, 57 at 2, none deeper. The 57 come from 22 sessions on 14 Claude Code versions (2.1.282–2.1.352).
- **Stored flat.** Every agent's files sit in the same `<session>/subagents/` folder, whatever its depth. There are no subfolders per parent.
- **Linked the same way at every depth.** The child's `meta.toolUseId` is the id of an `Agent` call in its parent's log. For a depth-2 child the parent is `agent-<parentAgentId>.jsonl` in the same folder (57 of 57). For a depth-1 child it is `<session>.jsonl`.
- `parentAgentId` is present only when the depth is 2 or more. Its value is the parent's file id (`agent-<id>`), and that parent is at depth 1 (57 of 57).
- So the rule is: a child's parent is the log that holds the `Agent` call whose id equals the child's `toolUseId`. That covers any depth with no special cases, and `parentAgentId` can be used to cross-check it.
- Nothing deeper than 2 has been seen, so depth 3+ is assumed to follow the same rule. A test fixture builds a made-up depth-3 chain to cover it.
