# Research: skills for a Tech writer role

Question: is there an open-source skill or agent we can load, unattended, to (A) update a repo's docs to match a finished change and (B) write in plain language?

Checked 2026-12-22 by reading each file on GitHub. Word counts are of the file itself.

## Short answer

- **(A) Best fit:** VoltAgent's `docs-drift-editor`. It edits only the pages it is given, keeps the page's tone, never adds headings, and skips any page where the edit would touch more than 40% of it. It does not find the pages itself.
- **(B) Best fit:** OpenHands' `plain-english-content`, based on the GOV.UK style guide. It is short, MIT, and needs no setup. garrytan's `govuk-style` covers the same rules and adds a check script.
- **Best combination:** our own Tech writer prompt built from the `docs-drift-editor` rules, the `plain-english-content` rules, and the "edit" mode rules from `avoid-ai-writing`, with Vale as the measurable check.
- **Gap:** no skill does the whole job. Nothing finds which docs a diff makes stale, and nothing covers changelogs and examples together.

## (A) Docs-updating candidates

**docs-drift-editor** (VoltAgent) — https://github.com/VoltAgent/awesome-claude-code-subagents/blob/main/categories/06-developer-experience/docs-drift-editor.md
- MIT (https://github.com/VoltAgent/awesome-claude-code-subagents). Last change 2026-07-10, by Daniil. About 690 words.
- Covers (A) closely: "Your job is to update specific Markdown pages so they reflect the code changes described in a diff — nothing more." "Edit only the files explicitly listed as drifted." "Never add, remove, or reorder headings." "Match the existing tone of the page." "Never invent a CLI install command, URL, or version number." "Never use `Write` to replace a whole file."
- Measurable guard: "If the planned edit would touch more than ~40% of the file, stop" and leave a TODO marker.
- Unattended: yes. It asks no questions and returns only a JSON report of edited and skipped pages. Its tools are Read, Edit, Grep, Glob and Bash.
- Limits: "it does not discover drift itself", so a planner must pass the list of pages. It says nothing about plain language (B). It has no source behind its rules.

**docs-architect, tutorial-engineer, reference-builder, api-documenter** (wshobson) — https://github.com/wshobson/agents/tree/main/plugins/documentation-generation/agents
- MIT (https://github.com/wshobson/agents). docs-architect last changed 2026-05-24.
- Wrong job. docs-architect "Creates comprehensive technical documentation from existing codebases ... long-form technical manuals and ebooks." These write new docs. They do not update docs to match a diff, and "comprehensive" is the very style the user wants to avoid.
- `changelog-automation` (same plugin, `skills/changelog-automation/SKILL.md`, about 490 words) sets up tooling for Conventional Commits changelogs, not a writing role.

**technical-writer, documentation-engineer, readme-generator** (VoltAgent) — https://github.com/VoltAgent/awesome-claude-code-subagents/blob/main/categories/08-business-product/technical-writer.md
- MIT, last changed 2026-02-10. About 890 words.
- Generic checklists with no rules you can test: "Technical accuracy 100% verified", "SEO optimized effectively". Its first step is "Query context manager for documentation needs", which does not exist in our setup. It does list "Readability score > 60", but with no tool to measure it. Not usable as is.

**perfect-docs** (Matt Pocock) — https://github.com/mattpocock/skills/blob/main/skills/in-progress/perfect-docs/SKILL.md
- MIT. Last change 2026-11-30. About 770 words plus topic files. It sits in the `in-progress` folder, so it is unreleased.
- It describes the target for a whole library docs site (quick starts, Learn, Guides, Reference), with CI checks for examples and links. Too big for one change.
- Its `style.md` is a good, short rule for (B): "short sentences, one idea each, stated as fact", and a review that flags "a sentence that hedges, or holds two ideas" (https://github.com/mattpocock/skills/blob/main/skills/in-progress/perfect-docs/style.md).

**doc-coauthoring** (Anthropic) — https://github.com/anthropics/skills/blob/main/skills/doc-coauthoring/SKILL.md
- Apache 2.0 (per the repo README). Last change 2025-12-04. About 2,470 words.
- Not unattended: Stage 1 starts with "Ask if they want to try this workflow" and five questions for the user. It is for specs and proposals, not for updating docs after a change.

## (B) Plain-language candidates

**plain-english-content** (OpenHands) — https://github.com/OpenHands/extensions/blob/main/skills/plain-english-content/SKILL.md
- MIT. Last change 2026-06-29. About 1,000 words.
- Grounded in GOV.UK: "Apply the GOV.UK style guide approach". Its source is a public gist (https://gist.github.com/fofr/505e225f9bf5e839d30c12ba6bfa0be2).
- Matches the brief: "Keep one idea per sentence", "Front-load everything", "sentences short: about 15 to 20 words, and rarely more than 25", and a word list ("use, not utilise or leverage").
- Unattended: yes. It asks nothing and has no setup.

**govuk-style** (Garry Tan) — https://github.com/garrytan/gskills/blob/main/skills/govuk-style/SKILL.md
- MIT. Last change 2026-12-13. About 1,230 words. 26 stars.
- Same GOV.UK rules, plus a check script, `scripts/plain-check.mjs`. The script "reports sentences over 25 words, likely passive voice, words from the plain-words list", and it "never edits files". It has tests (https://github.com/garrytan/gskills/tree/main/test/skills/govuk-style).
- Small project with one maintainer. We could copy the idea rather than depend on it.

**plain-language** (Mike Gifford) — https://github.com/mgifford/accessibility-skills/blob/main/skills/plain-language/SKILL.md
- AGPL-3.0 (https://github.com/mgifford/accessibility-skills), which makes it hard to reuse. About 2,190 words. It cites plainlanguage.gov, digital.gov and 18F. It is aimed at web accessibility, not repo docs.

**writing-clearly-and-concisely** (Jesse Vincent, obra) — https://github.com/obra/the-elements-of-style/blob/main/skills/writing-clearly-and-concisely/SKILL.md
- It exists, in obra's own `the-elements-of-style` repo, not in superpowers. The repo has no licence file. The README says the text is "Public Domain". Last change 2026-08-12.
- The skill is about 325 words and lists Strunk's 18 rules ("Omit needless words", "Use active voice"). It loads a 71 KB copy of the 1918 book: "`elements-of-style.md` consumes ~12,000 tokens."
- Unattended: yes, though it may send a draft to a subagent. Strunk is about grammar and style. It does not tell the writer to lead with the reader's task, so it covers only part of (B).

**avoid-ai-writing** (Conor Bronsdon; copy in wshobson) — https://github.com/wshobson/agents/blob/main/plugins/avoid-ai-writing/skills/avoid-ai-writing/SKILL.md, upstream https://github.com/conorbronsdon/avoid-ai-writing
- MIT. wshobson copy last changed 2026-10-04. About 1,200 words plus reference files.
- Best of the anti-filler skills for docs. It has an "edit" mode that only changes prose: "refuse source code, configuration" and "leave untouched anything that already reads human". It has a `docs` context profile. Its word lists come in three tiers.
- It forbids adding a voice the text never had: "Invented specifics ... A fabricated specific is worse than the vague phrasing it replaced."
- Mostly unattended, but in edit mode "On a large file, confirm which section to clean first."
- Measurable: upstream ships an MIT detector CLI and a GitHub Action gate (`bin/avoid-ai-writing-gate.js`, `action.yml`).
- VoltAgent's `ai-writing-auditor` is a shorter copy of the same lists (https://github.com/VoltAgent/awesome-claude-code-subagents/blob/main/categories/04-quality-security/ai-writing-auditor.md).

**humanizer** (blader) — https://github.com/blader/humanizer/blob/main/SKILL.md
- MIT, 83k stars, last change 2026-12-19. Long: about 3,550 words. Based on "Wikipedia's Signs of AI writing". It removes AI tells but does not teach plain language.

**stop-slop** (Hardik Pandya) — https://github.com/hardikpandya/stop-slop
- MIT, last change 2026-03-17, about 360 words. Some rules hurt docs: "all adverbs" cut, "No passive constructions", and a rule against sentences that start with a Wh- word.

## Tools for a measurable check

- **Vale** — https://github.com/errata-ai/vale, MIT, active (2026-12-19). A prose linter that runs in CI. Ready-made rule packs for the Google (https://github.com/errata-ai/Google) and Microsoft (https://github.com/errata-ai/Microsoft) style guides are MIT. proselint (https://github.com/errata-ai/proselint) is BSD-3-Clause.
- **write-good** — https://github.com/btford/write-good, MIT, last change 2025-03. Older; Vale also has it as a rule pack (https://github.com/errata-ai/write-good).
- **textstat** — https://github.com/textstat/textstat, MIT, 2026-10. Python readability scores (Flesch and others).
- **alex** — https://github.com/get-alex/alex, MIT, last change 2024-11. Flags unkind wording only.
- None of the skills above uses Vale. garrytan's script and the avoid-ai-writing CLI are their own checkers.

## Verdict

1. **(A):** `docs-drift-editor`. It is the only candidate built for "update docs to match this diff, touch nothing else". We must find the stale pages ourselves first, or let our Tech writer do that step.
2. **(B):** `plain-english-content`. It is short, MIT, based on GOV.UK, and asks nothing. `govuk-style` adds a check script if we want one.
3. **Combination:** write one Tech writer prompt in temper. Take the scope and safety rules from `docs-drift-editor`. Take the plain-language rules from `plain-english-content`. Take the "do not invent" and "leave good prose alone" rules from `avoid-ai-writing`. Check the result with Vale and the Google pack: long sentences, passive voice and banned words.
4. **Gaps:**
   - No skill finds which docs a diff made stale.
   - None updates changelogs or code examples as part of the same pass.
   - None runs a docs example to prove it still works. Only `perfect-docs` asks for that, as a CI check.
   - The strongest (A) and (B) skills live in different repos, so we would copy their rules, with credit, rather than load them as they are.
