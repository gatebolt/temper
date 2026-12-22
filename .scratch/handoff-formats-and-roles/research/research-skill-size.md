# Research: size and structure of instruction files for AI coding agents

Researched 2026-12-21. Every claim has a URL. "UNVERIFIED" marks anything I did not confirm in a primary source. Quotes are as returned by the fetch tool. Where it paraphrased, I say so.

## Short answer

- **Only Claude Code states a size target for always-loaded files.** CLAUDE.md should stay under 200 lines, and the docs say longer files "reduce adherence".
- **Anthropic gives 500 lines as the SKILL.md ceiling.** Its own largest skill breaks that limit, and 14 of 16 repo skills fit it.
- **Nobody publishes a controlled A/B of "short skill vs long skill".** The nearest evidence is two indirect lines of work:
  - Instruction-count scaling studies (IFScale, ManyIFEval).
  - One AGENTS.md benchmark (arXiv 2602.11988), which found context files don't help on average.
- **Anthropic's consistent method is "evals first, minimal instructions, iterate".** That is the part temper can copy directly.

## 1. Anthropic

### Agent Skills best practices
Source: https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices

- **Size limit:** "Keep the `SKILL.md` body under 500 lines for optimal performance." It is repeated in the checklist and under "Token budgets". It is a line count, with no word or token figure.
- **Split when near the limit:** "Split content into separate files when approaching this limit."
- **Conciseness:**
  - "The context window is a public good."
  - "Once Claude loads it, every token competes with conversation history and other context."
  - "Default assumption: Claude is already very smart. Only add context Claude doesn't already have."
  - The page asks three questions of each paragraph, e.g. "Does this paragraph justify its token cost?"
- **Progressive disclosure:**
  - "`SKILL.md` serves as an overview that points Claude to detailed materials as needed, like a table of contents."
  - Reference files cost nothing until read: "Reference files, data, or documentation don't consume context tokens until actually read."
  - Scripts cost only their output: "Only the script's output consumes tokens."
- **Keep references one level deep.** The reason is that "Claude might partially read files when they're referenced from other referenced files … `head -100`". Reference files over 100 lines should open with a table of contents.
- **Degrees of freedom:** use text for heuristics and scripts for "fragile and error-prone" steps. "Prefer scripts for deterministic operations".
- **Model sensitivity:** "What works perfectly for Opus might need more detail for Haiku." The page says to test with each model you'll use.
- **Evals first.**
  - "Create evaluations BEFORE writing extensive documentation."
  - The loop is: run Claude without the skill, record the gaps, build 3 scenarios, measure a baseline, "Write minimal instructions … just enough content to address the gaps and pass evaluations", iterate.
  - The checklist asks for "At least three evaluations".
  - The page says "There is not currently a built-in way to run these evaluations."
- **Navigation checks:** it lists "Ignored content: If Claude never accesses a bundled file, it might be unnecessary or poorly signaled".
- **Description limits:** the `description` is at most 1,024 characters, and the `name` at most 64.
- **Hard limits on body size:** none. 500 lines is guidance.

### Skills in Claude Code
Source: https://code.claude.com/docs/en/skills

- "Keep `SKILL.md` under 500 lines. Move detailed reference material to separate files."
- Skills load differently from CLAUDE.md: "a skill's body loads only when it's used, so long reference material costs almost nothing until you need it."
- Once loaded it stays: "Once a skill loads, its content stays in context across turns, so every line is a recurring token cost."
- The listing is capped: the combined `description` and `when_to_use` text "is truncated at 1,536 characters in the skill listing".
- "Custom commands have been merged into skills." `.claude/commands/` files still work, and the docs say to prefer a skill for new work because skills support supporting files.
- **Preloaded skills in subagents behave differently:** "the full skill content is injected at startup". Skills are not lazy there. This matters for temper's role sessions.

### Claude Code memory and CLAUDE.md
Source: https://code.claude.com/docs/en/memory

- "Size: target under 200 lines per CLAUDE.md file. Longer files consume more context and reduce adherence."
- "The more specific and concise your instructions, the more consistently Claude follows them."
- "Imports help you organize a long file but don't reduce its context cost, because imported files load together with the CLAUDE.md that imports them."
- **Path-scoped rules** under `.claude/rules/` load only when Claude works with matching files, and are the suggested place for part-of-codebase instructions.
- CLAUDE.md is advisory: "They aren't enforced configuration. To block an action regardless of what Claude decides, use a PreToolUse hook instead."
- **Truncation (the 4 MiB, 40,000-character and 200-line/25KB figures in the next two bullets are paraphrased from the same page, by grep of the fetched text):**
  - Files over 4 MiB are skipped.
  - `/status` warns at 40,000 characters per file with a 200K window.
  - Auto-memory `MEMORY.md` loads only "the first 200 lines or 25KB".
  - Subdirectory CLAUDE.md or rules files over the per-file limit load only their start. A note tells Claude to read the rest, so "until Claude chooses to, the later instructions aren't in its context."
- **Prompt audit:** `/doctor prompt-audit` looks for "instructions written for older models … files that contradict each other". Conflicting instructions: "Claude may pick one arbitrarily."

### Claude Code best practices
Source: https://code.claude.com/docs/en/best-practices (https://www.anthropic.com/engineering/claude-code-best-practices redirects here)

- **Keep CLAUDE.md short:** "every line in it takes a little of Claude's attention on every task, whether it's relevant or not." The file should hold only what Claude "couldn't work out from the code itself".
- **Emphasis does not fix a long file:** "If Claude keeps ignoring a line that is in CLAUDE.md, adding IMPORTANT probably won't fix it. Either the file has grown long enough that the line gets lost, or the line is a rule that can't have exceptions, in which case it belongs in a hook."
- **Enforce in code, not prose:**
  - "if you have hooks for things that are only preferences, delete them" is the reverse case.
  - "a hook is for a rule with zero exceptions".
- **Skills are lighter than CLAUDE.md:** "The CLAUDE.md rule applies to skills too: only write down what Claude can't find on its own."
- **Old advice to drop:** "Add IMPORTANT or ALL CAPS … piling on emphasis mostly makes Claude over-apply the rule." Also "Describe your architecture and file layout in CLAUDE.md": "Claude reads the repo itself."

### Subagents
Source: https://code.claude.com/docs/en/sub-agents

- A subagent's start context holds its system prompt, the delegation message, the CLAUDE.md hierarchy, git status, and any `skills` listed. The page says "It doesn't see your conversation history".
- **Descriptions:** "Those descriptions take up context, so keep them short … move detail into each subagent's system prompt, which only loads when that subagent runs."
- **Skills field:** "The full content of each listed skill is injected into the subagent's context at startup".
- No published size target for a subagent prompt. I did not read the final ~13,800 characters of the page.

### Prompting best practices
Source: https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices

- **Key test:** "Show your prompt to a colleague with minimal context on the task and ask them to follow it. If they'd be confused, Claude will be too."
- **Explain why:** "Providing context or motivation behind your instructions … can give Claude more information about your goals".
- **Soften emphasis:** "Where you might have said 'CRITICAL: You MUST use this tool when...,' you can use more normal prompting such as 'Use this tool when...'". Claude Opus 4.5/4.6 and later are more responsive to the system prompt, so emphasis can overtrigger.
- **Migration advice:** "Claude 4.6 models are more proactive and might overtrigger on instructions that were needed for previous models", so prune anti-laziness prompting.
- **Long inputs:** "Put long-form data at the top … above your query, instructions, and examples."
- No numeric limit on instruction count or length.

### Effective context engineering
Source: https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents. The fetch tool returned short fragments only, so quotes are partial.

- "The right altitude is the Goldilocks zone between two common failure modes". The two failures are over-specified brittle logic and vague guidance.
- "You should be striving for the minimal set of information that fully outlines your expected behavior." The article adds that minimal does not mean short.
- It describes "context rot" as degradation as tokens in the window grow.
- Just-in-time retrieval via lightweight identifiers "enables progressive disclosure".

### Agent Skills engineering blog
Source: https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills

- "Progressive disclosure is the core design principle that makes Agent Skills flexible and scalable."
- "When the `SKILL.md` file becomes unwieldy, split its content into separate files and reference them."
- "If certain contexts are mutually exclusive or rarely used together, keeping the paths separate will reduce the token usage."
- The first guideline is "Start with evaluation". The later guideline is to find "what context Claude actually needs, instead of trying to anticipate it upfront."
- No token figures are given.

### Anthropic's public skills repo
Source: https://github.com/anthropics/skills (read through the GitHub API on 2026-12-21). Sizes are my own `wc` counts of each SKILL.md.

| Skill | Lines | Words |
|---|---|---|
| internal-comms | 32 | 211 |
| brand-guidelines | 73 | 329 |
| theme-factory | 59 | 486 |
| pdf | 314 | 1,006 |
| docx | 92 | 1,062 |
| slack-gif-creator | 254 | 1,103 |
| academy-guide | 147 | 1,209 |
| mcp-builder | 252 | 1,384 |
| frontend-design | 71 | 1,516 |
| canvas-design | 129 | 1,749 |
| discernment-nudge | 209 | 1,751 |
| doc-coauthoring | 375 | 2,466 |
| algorithmic-art | 404 | 2,763 |
| pptx | 271 | 4,327 |
| skill-creator | 485 | 5,205 |
| claude-api | 640 | 16,215 |

- **Median is about 1,400 words.** Fourteen of 16 are at or under 485 lines. `claude-api` exceeds 500 lines (640) and about 16,000 words, so the ceiling is not enforced even in Anthropic's own repo.
- **Structure for the big ones:** `claude-api` is a router (SKILL.md plus per-language folders and `shared/` files). `mcp-builder` has a `reference/` folder, and `pdf` has `FORMS.md` and `REFERENCE.md`.
- **Their skill-creator skill** (https://github.com/anthropics/skills/blob/main/skills/skill-creator/SKILL.md) says:
  - "Keep SKILL.md under 500 lines; if you're approaching this limit, add an additional layer of hierarchy along with clear pointers".
  - "Keep the prompt lean. Remove things that aren't pulling their weight."
  - "Explain the why."
  - "If you find yourself writing ALWAYS or NEVER in all caps … that's a yellow flag."
  - Its description optimiser splits queries 60% train / 40% held-out test and picks by test score. The repo ships no data on body-size effects.
- I did not measure whether the references are read on demand. The repo gives no usage data.

## 2. OpenAI

- **Codex AGENTS.md** (https://learn.chatgpt.com/docs/agent-configuration/agents-md, reached by redirect from developers.openai.com/codex/guides/agents-md):
  - Discovery stops once the combined size hits "the limit defined by `project_doc_max_bytes` (32 KiB by default)". That is a hard cap on total bytes, and the page says to "Raise the limit or split instructions across nested directories".
  - Files are concatenated root-down. "Files closer to your current directory override earlier guidance because they appear later in the combined prompt."
  - The page gives no general "keep it short" advice. Its only brevity advice, "Keep rules concise", is for code-review rules.
- **AGENTS.md site** (https://agents.md): the page sets no size limit. "The closest AGENTS.md to the edited file wins." It says the main OpenAI repo has 88 AGENTS.md files, so scoped nested files are the pattern.
- **GPT-4.1 guide** (https://developers.openai.com/cookbook/examples/gpt4-1_prompting_guide):
  - "trained to follow instructions more closely and more literally".
  - "If there are conflicting instructions, GPT-4.1 tends to follow the one closer to the end of the prompt."
  - "ideally place your instructions at both the beginning and end of the provided context".
  - "we advise building informative evals and iterating often".
- **GPT-5 guide** (https://developers.openai.com/cookbook/examples/gpt-5/gpt-5_prompting_guide):
  - "poorly-constructed prompts containing contradictory or vague instructions can be more damaging to GPT-5 than to other models". The model "expends reasoning tokens searching for a way to reconcile the contradictions."
  - Cursor found "Be THOROUGH…" emphasis "counterproductive with GPT-5" and softened it.
  - OpenAI recommends its prompt optimizer.
- OpenAI publishes no word or line target for instruction files, and no A/B of short against long.

## 3. Other tools

- **Cursor:**
  - **Primary source unclear.** cursor.com/docs/rules and docs.cursor.com/context/rules both returned 308 redirects, to docs.grok.com and to cursor.com/docs. The page I could read, https://docs.grok.com/build/agents-window/rules.md, says it is for "Grok Build's Agents Window". It says "Keep rules under 500 lines" and "Split large rules into multiple, composable rules".
  - **Cursor attribution.** A web search snippet attributed the same 500-line guidance to Cursor's docs, but I could not open a Cursor-hosted page that confirms it. UNVERIFIED as Cursor's own current wording.
  - **Rule types (same page).** Always Apply, Apply Intelligently (the agent decides from the description), Apply to Specific Files, and Apply Manually.
- **GitHub Copilot** (https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions):
  - The page states no size limit for repository, path-specific or AGENTS.md instructions.
  - The only length text is a line in a customizable onboarding prompt: "Instructions must be no longer than 2 pages."
  - UNVERIFIED: an oft-cited "first 4,000 characters" limit for code review. That page does not mention it.
- **Cline** (https://docs.cline.bot/customization/cline-rules):
  - "Rules consume context tokens. Avoid lengthy explanations or pasting entire style guides."
  - "Keep rules concise and link to external documentation".
  - "Keep each rule file focused on a single concern."
  - Every rule has an on/off toggle.
- **Roo Code:** not fetched. UNVERIFIED.
- **Aider** (https://aider.chat/docs/usage/conventions.html): no size guidance. Its sample conventions file is two short bullets. A conventions file is loaded read-only and "cached if prompt caching is enabled."

## 4. Research on instruction count and length

- **IFScale, "How Many Instructions Can LLMs Follow at Once?"** (https://arxiv.org/abs/2507.11538):
  - 500 keyword-inclusion instructions, 20 models, 7 providers.
  - The best frontier models reach 68% accuracy at 500 instructions.
  - The authors report three degradation patterns and "a bias toward earlier instructions".
  - Caveat: it is a synthetic keyword task, not a real agent task. The 68% figure and the earlier-instruction bias are from the abstract summary only. I did not read the full paper.
- **ManyIFEval / StyleMBPP, "When Instructions Multiply"** (https://arxiv.org/abs/2509.21051, Findings of EMNLP 2025):
  - "performance consistently degrades as the number of instructions increases" across ten LLMs, up to 10 instructions for text and 6 for code.
  - Instruction count predicts performance with about 10% error.
  - A third-party summary says DeepSeek-V3 scored 19% when it had to satisfy all 10 instructions. UNVERIFIED in the paper; I did not read the full text.
- **Lost in the Middle** (https://arxiv.org/abs/2307.03172): "performance is often highest when relevant information occurs at the beginning or end of the input context". This is for retrieval over long documents, not instruction files. Applying it to rules is my inference.
- **Context Rot** (https://www.trychroma.com/research/context-rot): 18 LLMs, performance "grows increasingly unreliable as input length grows", even on simple tasks, and "Even a single distractor reduces performance relative to the baseline."
- **Evaluating AGENTS.md** (https://arxiv.org/abs/2602.11988, ICLR 2026): this is the closest thing to evidence on instruction files for coding agents.
  - Context files "do not generally improve task success" and raise inference cost by over 20%.
  - Agents follow the instructions well, but repository overviews are "not helpful".
  - Authors' advice: use them for non-standard practices, leave out overviews, and evaluate changes before deploying.
  - Caveat: a web search said v1 reported a drop in success while the ICLR version says no improvement. Only the abstract was read. The figure of "138 issues, 12 Python repos" is from a secondary summary and is UNVERIFIED.

## 5. Evidence that shorter or progressively disclosed files do better

- **No direct A/B found.** I found no first-party or peer-reviewed comparison of the same skill at different lengths, or of split-reference against monolithic skills.
- **What exists is indirect:**
  - Anthropic's claim that files over 200 lines "reduce adherence" (https://code.claude.com/docs/en/memory). It is stated without data.
  - Instruction-count degradation in the papers above.
  - The AGENTS.md benchmark, which finds extra context costs more and does not help.
- **The reverse risk is real:**
  - Subdirectory CLAUDE.md and rules files over their limit load only their start. Claude must choose to read the rest (https://code.claude.com/docs/en/memory).
  - Nested references get partial reads (https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices).
  - Pushing a rule into a reference file only works if the main file makes Claude load it.

## Pitfalls

1. **Treating 500 lines as a target.** It is a ceiling. Skills over 1,500 words are already in the upper half of Anthropic's own repo.
2. **Prose rules the harness could enforce.** Anthropic says zero-exception rules belong in hooks, and temper already has code guards. Each duplicated rule costs words and adds a way for prose and code to contradict.
3. **Emphasis (MUST, ALWAYS, CAPS).** Anthropic, OpenAI/Cursor and the skill-creator skill all say it backfires on current models.
4. **Contradictions between a shared rules skill and a role skill.** Claude "may pick one arbitrarily", and GPT-5's guide says contradictions waste reasoning.
5. **Preloaded skills are not lazy.** In a subagent, the full text is injected at startup, so a "progressive" skill preloaded into a role pays its whole size. A `claude -p` session that loads rules and role skills via the Skill tool pays when it loads them, and the body then stays in context every turn.
6. **Imports don't shrink context.** Splitting into `@path` imports is organisation only.
7. **Reference files two levels deep, or unsignalled.** They get partially read or never read.
8. **Shrinking without evals.** The sources agree that changes need evaluating, and IFScale, ManyIFEval and the AGENTS.md paper don't tell you which of your rules matter.
9. **Documenting what the repo already shows.** Overviews and architecture notes didn't help in the AGENTS.md benchmark, and Anthropic's docs say Claude reads the repo itself.

## What this means for temper

1. **Keep each loaded body well under the limit and set a word budget below it.** Anthropic's ceiling is 500 lines for SKILL.md and under 200 lines for CLAUDE.md, with "reduce adherence" as the stated cost. Anthropic's own repo has a median near 1,400 words and its largest skill breaks the ceiling, so enforce your own number with a test. Suggested starting point (my judgment, not a published figure): about 600–800 words for the shared rules plus about 300–500 per role, so one role session loads roughly 1,000–1,300 words. Interactive commands at 2,000–3,000 words should be cut or split the same way. Sources: https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices, https://code.claude.com/docs/en/memory
2. **Delete any rule that code already enforces, and move zero-exception rules into guards.** "A hook is for a rule with zero exceptions", and hooks for mere preferences should be deleted. Do the same audit for prose that duplicates repo contents. Source: https://code.claude.com/docs/en/best-practices
3. **Use a short core plus one-level reference files for rare cases, with an explicit trigger line in the core.** Write "if X, read `rare-x.md`". Keep references one level deep, and give any reference over 100 lines a table of contents. Don't count on references for rules every run needs, because Claude may not read them. Sources: https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices, https://code.claude.com/docs/en/memory
4. **Strip emphasis and give the reason.** Replace MUST/ALWAYS/NEVER with plain wording plus one clause of why, and resolve contradictions between the shared and role files by giving each rule one home. Sources: https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices, https://developers.openai.com/cookbook/examples/gpt-5/gpt-5_prompting_guide, https://github.com/anthropics/skills/blob/main/skills/skill-creator/SKILL.md
5. **Cut orientation prose, keep only non-obvious constraints.** The AGENTS.md benchmark found repo overviews unhelpful, and Anthropic says only to write down what Claude can't find on its own. Sources: https://arxiv.org/abs/2602.11988, https://code.claude.com/docs/en/best-practices
6. **Prove each cut with evals before and after.** Run the existing role evals for each role on the current skill (baseline), then on the trimmed one, three or more scenarios per role. Add a rule back only when a failing scenario shows its absence. This is the only route to real evidence, since I found no published short-vs-long A/B. Sources: https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices, https://developers.openai.com/cookbook/examples/gpt4-1_prompting_guide
