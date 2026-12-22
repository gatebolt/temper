# How AI coding-agent systems handle context-window size (research for temper)

Researched 2026-12-21. Every claim has a URL. Anything not checked at the owning source is marked **[UNVERIFIED]**.
Fetched pages were read through a summarising fetch tool, except the Claude Code docs, the OpenHands SDK source and the GitHub issues, which were read as raw text.

## 1. Claude Code and the Claude Agent SDK

**What it measures.** Total tokens currently in the context window, taken from the latest API response.
- The statusline JSON carries `context_window.used_percentage`, `context_window_size`, `total_input_tokens` and `current_usage`. Input includes cache reads and writes. (https://code.claude.com/docs/en/statusline.md)
- The Agent SDK's `query.getContextUsage()` returns `totalTokens`, `maxTokens` and `percentage`.
  - It also gives a breakdown by category, skill and tool.
  - `maxTokens` is the model window, or the lower auto-compact window when one applies.
  - `apiUsage` is the latest response only, not a running total.
  - (https://code.claude.com/docs/en/agent-sdk/typescript, section `SDKControlGetContextUsageResponse`)
- A watcher running `claude -p` could therefore read the usage from the stream/result usage fields or the statusline JSON. **[UNVERIFIED]** whether `claude -p --output-format stream-json` exposes per-turn `usage` in a form that matches `/context`. I did not test this.

**Auto-compact thresholds.** (https://code.claude.com/docs/en/model-config.md, section "Default auto-compact thresholds")
- With no window set, Claude Code compacts when the conversation reaches the model's context limit. Exceptions:
  - Sonnet 4.6 and Opus 4.6 without extended context compact at the 200K boundary.
  - Current native-1M models (Fable, Sonnet 5+, Haiku 5.5, Opus 4.7+) compact near 400K by default ("`auto`... tuned per model"). "Your later requests are smaller when compaction runs sooner, so long sessions use fewer tokens."
- Ways to set the window:
  - `/autocompact 500k`, `--autocompact`, the `autoCompactWindow` setting, or the `CLAUDE_CODE_AUTO_COMPACT_WINDOW` env var. The env var wins in scripts.
  - A subagent can lower its own window via the `autoCompactWindow` frontmatter field, 100000 or more. (https://code.claude.com/docs/en/sub-agents.md)
- `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` (1–100) sets the percentage of the window at which compaction triggers. It applies to main conversations and subagents. (https://code.claude.com/docs/en/env-vars.md)
- **Our 60% idea is already expressible.** `CLAUDE_CODE_AUTO_COMPACT_WINDOW=N` per role session sets a hard ceiling. A role that stays small never reaches it.

**What happens at the limit.**
- The older history is summarised and the recent exchanges are kept.
  - The SDK emits `{type:"system", subtype:"compact_boundary", compact_metadata:{trigger:"manual"|"auto", pre_tokens}}`. (https://code.claude.com/docs/en/agent-sdk/typescript, `SDKCompactBoundaryMessage`; https://code.claude.com/docs/en/agent-sdk/agent-loop.md)
  - A `PreCompact` hook fires first, with `trigger` set to `manual` or `auto`. It can archive the transcript. (same agent-loop page)
  - A watcher can therefore **detect compaction with a stream message, with no guessing**. `pre_tokens` is the size at the trigger.
- What survives: CLAUDE.md, auto memory and the plan reload from disk. Up to five recently modified file paths are given back. Early-conversation instructions "may not be preserved". (https://code.claude.com/docs/en/context-window.md#what-survives-compaction; agent-loop.md: "Persistent rules belong in CLAUDE.md")
- Compaction is itself a large request, because it reads the whole conversation. (https://code.claude.com/docs/en/costs.md)

**Thrash guard.** Anthropic's own changelog entry: "Fixed autocompact thrash loop — now detects when context refills to the limit immediately after compacting three times in a row and stops with an actionable error instead of burning API calls." (quoted in https://github.com/anthropics/claude-code/issues/41796)
- Real failures:
  - 211 compactions in one session with zero progress (https://github.com/anthropics/claude-code/issues/24179, closed).
  - Thrash within 3 turns on fresh sessions (https://github.com/anthropics/claude-code/issues/60485, closed).
  - Still reported on v2.1.220 (https://github.com/anthropics/claude-code/issues/82131, open).
- The cause in one report was the harness re-injecting CLAUDE.md and rules after every compaction (claudeissues.com/issue/85489, a mirror, **[UNVERIFIED]** against GitHub). The compaction reload table above is consistent with this: the baseline overhead refills part of the window every time.

**Subagents for context isolation.** Verbose work stays in the subagent's context and only a summary returns. (https://code.claude.com/docs/en/costs.md, "Delegate verbose operations to subagents"; https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents: subagents return "often 1,000-2,000 tokens" after using "tens of thousands of tokens or more".)
- Each subagent and each agent-team member has its own window. Agent teams use about 7x the tokens of a standard session. (costs.md)

**Guidance on limits.**
- Clear between unrelated tasks.
- Keep CLAUDE.md under 200 lines.
- Prefer CLI tools to MCP tools.
- Have hooks trim output, for example the last 100 lines of test output.
- Use plan mode first.
- Test incrementally.
- (all costs.md)

## 2. Anthropic's published guidance

- **Context rot.** "the model's ability to accurately recall information from that context decreases" as it grows. It is "a performance gradient rather than a hard cliff". There is no numeric threshold. (https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- **Compaction** is the recommended first lever. The lightest form is clearing old tool results. Structured note-taking goes to memory outside the window. Sub-agents handle deep exploration. Same page.
- **Long-running harness.** (https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)
  - "each new session begins with no memory of what came before".
  - Compaction "doesn't always pass perfectly clear instructions to the next agent" and "compaction isn't sufficient".
  - Fix:
    - An initializer session writes a feature list (JSON, all items starting as "failing"), `claude-progress.txt`, an init script and a first commit.
    - Every later session works on **one feature at a time**, commits, and leaves a structured update.
  - Failure modes:
    - "to do too much at once—essentially to attempt to one-shot the app".
    - A feature left "half-implemented and undocumented".
    - Declaring victory too early.
    - Marking a feature done without testing.
- **Multi-agent research system.** (https://www.anthropic.com/engineering/multi-agent-research-system)
  - The lead saves its plan to memory because the window "will be truncated" past 200,000 tokens.
  - Agents "spawn fresh subagents with clean contexts while maintaining continuity through careful handoffs".
  - Each subagent needs "an objective, an output format, guidance on the tools and sources to use, and clear task boundaries". Vague delegation caused duplicated work.
  - The effort scaling rules are written into the prompt: 1 agent with 3–10 tool calls, 2–4 subagents with 10–15 calls, or more than 10 subagents. Early agents over-invested, for example "spawning 50 subagents for simple queries".
  - Multi-agent systems used about 15x the tokens of chat. Token use alone "explains 80% of the variance" on BrowseComp.
- **Context editing and memory tool.** Context editing "automatically clears stale tool calls and results... when approaching token limits". In a 100-turn search eval it cut tokens 84%. Edit plus memory gave +39%, edit alone +29% (Anthropic's internal eval, not independent). (https://claude.com/blog/context-management)

## 3. Other systems

### Cline
- Measures token usage. Auto Compact summarises "when you're getting close to the limit", but the page gives no percentage. Only some models get LLM summarisation. Others "fall back to standard rule-based context truncation". (https://docs.cline.bot/features/auto-compact)
- `new_task` is a model-called tool that ends the session and starts a new one, with approval. A user-written `.clinerules` entry defines when and what goes in the `<context>` block. The blog's example rule is "if context usage > 50%", on the reasoning that "after exceeding 50% of the context window, performance can dip... often noticeable past ~50% usage for many models". This is a blog example and a general observation, not a built-in setting or a measurement. (https://cline.bot/blog/unlocking-persistent-memory-how-clines-new_task-tool-eliminates-context-window-limitations)
- I found no official docs page giving a default new_task threshold. The docs.cline.bot new-task page I tried returned 404 or had no content on it. A mirror's "80%" advice is **[UNVERIFIED]**.

### Roo Code
- Intelligent context condensing. The threshold slider defaults to **100%**, and the docs suggest a lower value such as 80%. 30% of the window is reserved (20% for output, 10% buffer). On a context-window error it cuts context by 25% and retries. (https://roocodeinc.github.io/Roo-Code/features/intelligent-context-condensing)
- Condensing uses your active model and costs a call. The default prompt "can drop workflow-specific details". Checkpoints keep the originals, but the summary is what the model sees. Same page.

### Aider
- The repo map is bounded by `--map-tokens`, default 1k. It is adjusted dynamically and can grow when no files are in the chat. Files are ranked by a dependency graph, and the highest-ranked fit the budget. (https://aider.chat/docs/repomap.html)
- No condensation. Nothing found on splitting tasks.

### OpenHands
- `LLMSummarizingCondenser`:
  - `max_size` defaults to 240 events and `keep_first` to 2.
  - An optional `max_tokens` trigger.
  - `minimum_progress` defaults to 0.1: "If fewer than this proportion of events would be forgotten, condensation is treated as an error."
  - `hard_context_reset_max_retries` defaults to 5.
  - (source: https://github.com/OpenHands/software-agent-sdk/blob/main/openhands-sdk/openhands/sdk/context/condenser/llm_summarizing_condenser.py; docs: https://docs.openhands.dev/sdk/guides/context-condenser)
  - A condensation that frees too little is an error rather than a silent loop. That is the same idea as Claude Code's thrash guard.
- Blog result: costs fall to under half of baseline, with a 54% solve rate against 53% on a SWE-bench Verified subset. It adds turns. (https://openhands.dev/blog/openhands-context-condensensation-for-more-efficient-ai-agents)

### SWE-agent
- History processors. `last_n_observations` keeps the last `n` observations and elides the rest as "Old environment output: (n lines omitted)". The docs warn that this breaks prompt caching. `cache_control` defaults to `last_n_messages: 2`. (https://swe-agent.com/latest/reference/history_processor_config/)
- Paper "The Complexity Trap" (JetBrains Research): simple observation masking "halves cost relative to the raw agent" and matches LLM summarisation's solve rate. Observations are about 84% of an average turn (from a secondary summary of the paper, **[UNVERIFIED]** against the paper text). A hybrid saves a further 7% and 11% versus masking alone and summarisation alone. (https://arxiv.org/abs/2508.21433)
- I could not confirm the paper's claim that summarisation lengthens trajectories. Do not rely on it.

### Sourcegraph Amp
- Amp deliberately has no compaction, and offers **Handoff** instead. It writes a new-thread prompt plus a file list from the old thread, and you can edit it before sending. Reasons: compaction is "lossy", "whether the summary keeps what matters is up to the agent", and it "encourages long, meandering threads". It wants "focused threads". No numbers or thresholds are published. (https://ampcode.com/news/handoff)

### Cursor
- When the window fills, older messages are summarised. This is lossy, so Cursor saves the chat history as a file and gives the agent a reference to search for missing detail. (https://cursor.com/blog/dynamic-context-discovery)
- Composer is trained to summarise itself at a fixed token trigger (tests used 80k and 40k). This cut compaction error by 50% against a prompt-based baseline, at about one-fifth of the tokens, and the summaries averaged about 1,000 tokens. (https://cursor.com/en-US/blog/self-summarization)
- Forum reports of agents looping or losing skills after summarisation exist (forum.cursor.com). They are anecdotal and I did not read them closely.

### GitHub Copilot coding agent
- Nothing on context limits. On task size: "clear, well-scoped tasks", with a description, acceptance criteria and which files to change. Avoid "broad-scoped, context-rich refactoring". The page gives no splitting guidance. (https://docs.github.com/en/copilot/tutorials/cloud-agent/get-the-best-results)

### Factory
- Factory's own eval of compression strategies. It covered 36,611 messages and probes for recall, artifact, continuation and decision, judged by GPT-5.2.
  - Scores out of 5: Factory 3.70, Anthropic 3.44, OpenAI 3.35.
  - Artifact tracking (which files changed) was the weakest for all, at 2.19–2.45.
  - Factory's "anchored iterative summarization" keeps a persistent structured summary with fixed sections (intent, file modifications, decisions, next steps) and merges new spans into it.
  - Anthropic's approach, which regenerates the full summary each time, is linked by the authors to details drifting over repeated cycles.
  - This is a vendor's own benchmark. No trigger threshold is given.
  - (https://factory.com/news/evaluating-compression)

### Devin (Cognition)
- Sonnet 4.5 was "aware of its own context window", which they call "context anxiety". Near the end it took shortcuts or left tasks incomplete "even with room left", and it "consistently underestimates how many tokens it has left".
- Their fix: "enabling the 1M token beta but cap usage at 200k", so the model "thinks it has plenty of runway".
- Notes written to the filesystem "were not comprehensive enough" to replace their memory systems ("the model didn't know what it didn't know"). Parallel tool calls burn context faster. (https://cognition.com/blog/devin-sonnet-4-5-lessons-and-challenges)
- Whether this applies to models newer than Sonnet 4.5 is **[UNVERIFIED]**.

## 4. Research on quality loss as context grows

- **Chroma "Context Rot"** (July 2025): 18 LLMs, including Claude Opus 4 and Sonnet 4. Reliability falls as input grows, even on simple tasks.
  - Holding the task fixed and adding irrelevant text still lowers scores.
  - On LongMemEval (about 113k-token full prompts versus about 300-token focused ones) every model did better on the focused prompt. Part of the Claude gap was abstention.
  - Caveats: the tasks are simple, and the authors say they do not explain the mechanism. (https://www.trychroma.com/research/context-rot)
- **NoLiMa** (13 models advertised at 128K or more): at 32K, 11 of 13 fell below half of their short-context baseline. GPT-4o fell from about 99.3% to 69.7%. (https://arxiv.org/abs/2502.05167)
- None of these test coding agents on real repos at a given fill percentage. **I found no primary source that gives a percent-of-window threshold at which coding-agent quality drops.** Cline's 50% is a heuristic. Anthropic says there is no cliff. Cursor's tests used 40k–80k triggers, with no quality-versus-threshold curve published.

## 5. Pitfalls (with evidence)

1. **Compaction death spirals.** After each compaction the baseline (CLAUDE.md, rules, tools) re-enters and an oversized tool output refills the window. Sessions logged 211 compactions with no progress (https://github.com/anthropics/claude-code/issues/24179). Claude Code's mitigation is a stop after 3 back-to-back refills (https://github.com/anthropics/claude-code/issues/41796). OpenHands rejects condensations that free under 10% (source above).
2. **Summaries lose detail**, especially file paths and the artifact trail (Factory eval), and "specific instructions from early in the conversation may not be preserved" (agent-loop.md). Repeated regeneration drifts (Factory). Anthropic's own harness post says compaction "isn't sufficient".
3. **Half-finished handoffs.** An agent that ends mid-feature leaves the next session confused (harness post). A mid-task split needs the work saved and committed first.
4. **Context anxiety.** A model that sees a window filling can cut corners before it needs to (Devin). A low limit that the model can see may trigger this. **[UNVERIFIED]** whether `claude -p` exposes the remaining-token count to the model.
5. **Over-aggressive splitting or delegation.** 50 subagents for simple queries (multi-agent post). Agent teams use about 7x the tokens (costs.md). Each extra session also re-pays the baseline context.
6. **Cache loss.** Compaction, or eliding old observations, invalidates the prompt cache (prompt-caching.md; SWE-agent docs). That is a cost, not a correctness issue.
7. **Overreach in one session.** Agents try to one-shot too much (harness post). The one-feature-per-session rule exists for this reason.

## 6. What this means for temper's design

1. **Detect compaction from the stream, not by estimating.** Watch for `system/compact_boundary` (`trigger`, `pre_tokens`), and add a `PreCompact` hook to save state. Optionally read `getContextUsage()` or the statusline `used_percentage` for the 60% warning. These give a measured number per session. (https://code.claude.com/docs/en/agent-sdk/typescript; https://code.claude.com/docs/en/agent-sdk/agent-loop.md)
2. **Set the ceiling per role session with `CLAUDE_CODE_AUTO_COMPACT_WINDOW` (or `--autocompact`), and make it a temper CLI setting.** The default is about 400K on 1M models, which is far above any evidence-backed "good" range. A smaller window also cuts per-request cost. Devin found a lower cap helped. Whether a given number is right for temper is untested, so log `pre_tokens` and the outcome per role to tune it. (https://code.claude.com/docs/en/model-config.md; https://cognition.com/blog/devin-sonnet-4-5-lessons-and-challenges)
3. **Treat a compaction as "stop, commit, hand off", with a progress guard so it cannot loop.** Anthropic's own pattern is a progress file plus git commits plus one unit of work per fresh session. Add a guard modelled on the thrash guards: if a split task again compacts without a new commit or without the diff growing, mark it blocked and ask for a human instead of splitting forever. Claude Code stops after 3 refills in a row, and OpenHands treats a condensation that frees under 10% as an error. (https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents; https://github.com/anthropics/claude-code/issues/41796; OpenHands source above)
4. **Write the handoff as structured sections (intent, files changed, decisions, next step), written by the session or the watcher from git and the board, not as a free-form summary.** Factory found artifact tracking is where all summarisers fail. A fixed-section note you can check against `git diff` is more reliable than a generated summary. (https://factory.com/news/evaluating-compression)
5. **Estimate fit up front from things you can measure, and calibrate on real runs.**
   - Inputs: the baseline overhead (CLAUDE.md, rules, tools, skills), the sizes of the files named in the task, and the number of files to change.
   - Calibrate by recording each finished session's `pre_tokens` or final `percentage` against those inputs.
   - Keep Fibonacci for effort, and add this separate token estimate as the fit check.
   - No system publishes a validated sizing formula. I found none, so this is a recommendation from first principles. Copilot's guidance only says "well-scoped tasks with acceptance criteria and which files to change". Anthropic's multi-agent post shows that effort rules written into the prompt work. (https://docs.github.com/en/copilot/tutorials/cloud-agent/get-the-best-results; https://www.anthropic.com/engineering/multi-agent-research-system)
6. **Keep each session's baseline and tool output small.** Trim command output with hooks, avoid large MCP tool sets, and push verbose work (tests, logs) into a subagent. Each of these also reduces what refills the window after a compaction. Mask old observations rather than summarise where you control the loop: JetBrains found masking matched summarisation at half the cost. (https://code.claude.com/docs/en/costs.md; https://arxiv.org/abs/2508.21433)

## Not found or not verified
- Any percent-of-window threshold with measured coding-agent quality. Cline's 50% is a heuristic, and none of the sources measure it.
- Whether `claude -p` stream-json exposes usage per turn in the same shape as `getContextUsage()`.
- Devin and Factory publish nothing on task sizing or splitting beyond what is quoted above. Cursor publishes no sizing guidance I could find.
- Cline's `new_task` official default trigger. The official docs I could reach give none.
- Several arXiv results surfaced by search for compression and reliability were not opened, so I did not use them.
