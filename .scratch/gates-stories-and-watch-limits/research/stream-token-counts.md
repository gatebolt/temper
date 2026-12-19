# Do the stream's token counts cover a whole session, subagents included?

Probe, 2026-12-19, Claude Code (claude-haiku-5-5): `claude -p "<spawn one general-purpose subagent>" --output-format stream-json --verbose`.

## Stream (`--output-format stream-json`)
- Subagent replies **are** streamed: `assistant` events with `parent_tool_use_id` set to the Agent tool call. Their `message.usage` and `message.model` are present.
- One message is streamed once per content block, each copy with the same `message.id` and the same usage: count each id once.
- Input, cache-read and cache-creation counts summed over unique ids match the result's `modelUsage` exactly (6 / 49,101 / 45,427).
- **Output tokens do not**: the streamed figure is a snapshot taken at the start of the message (4, 4, 1 → 9) against 228 in `modelUsage`. Summing the stream under-counts output tokens badly.
- A session can emit more than one `result` (a second turn after a background task's notification); the later one's `modelUsage` is cumulative.

## Transcript on disk
- `~/.claude/projects/<cwd>/<session>.jsonl` holds the main session's messages; `~/.claude/projects/<cwd>/<session>/subagents/agent-*.jsonl` holds each subagent's.
- Their `message.usage` carries final counts: main 197 + 27 + 69, subagent 4 → 297 output, equal to the final `result`'s `modelUsage` (297). Input and cache counts match too.
- Each message also names its model, so per-model totals can be summed from the transcripts alone.

## Conclusion
For a session the watcher stops, the transcript files (main + subagents, each message id counted once) give exact per-model token counts, subagents included. The stream gives exact input counts but under-counts output.
