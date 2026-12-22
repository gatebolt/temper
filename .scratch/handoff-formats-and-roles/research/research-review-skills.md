# Can we load an existing review skill instead of writing our own?

Researched 2026-12-21 by reading each file's text via `gh api`. Checklist points: **1** Done and efficient, **2** Readable, **3** One place, **4** Robust, **5** Hides secrets, **6** Isolates assumptions, **7** Open.

Base URLs used below:
- OFF = https://github.com/anthropics/claude-plugins-official/blob/main/plugins
- SP = https://github.com/obra/superpowers/blob/main/skills
- MP = https://github.com/mattpocock/skills/blob/main/skills/engineering
- WS = https://github.com/wshobson/agents/blob/main/plugins

Anthropic's plugins have moved out of `anthropics/claude-code`. Its plugins README says so: https://github.com/anthropics/claude-code/blob/main/plugins/README.md. Licences and push dates come from `gh api repos/<owner>/<repo>`.

## Candidates

### 1. pr-review-toolkit `code-reviewer` (Anthropic)
- **Source:** OFF/pr-review-toolkit/agents/code-reviewer.md. Apache-2.0 (OFF/pr-review-toolkit/LICENSE). Last commit to the plugin was 2026-10-26.
- **Covers:**
  - Point 3, partly: "code duplication".
  - Point 4: "missing critical error handling" and "Bug Detection … logic errors, null/undefined handling".
  - Point 1, partly: "performance problems".
  - Its main axis is CLAUDE.md compliance.
- **Misses:** 2, 5, 6, 7, and hardcoded values. It only reports issues with "confidence ≥ 80", so smaller design problems are filtered out.
- **Unattended?** Yes. It asks no questions and spawns no subagents. It defaults to `git diff`, which is unstaged changes, so it has to be pointed at a commit range.
- **Output:** "Critical: 90-100, Important: 80-89", with file:line and a fix for each issue.

### 2. pr-review-toolkit specialists (Anthropic, same plugin)
- **type-design-analyzer** (OFF/pr-review-toolkit/agents/type-design-analyzer.md) covers point 5 strongly: "Are internal implementation details properly hidden?" It also covers point 4: "Is it impossible to create invalid instances?" It only looks at types. Its output is four 1–10 ratings, not blocking/minor.
- **silent-failure-hunter** (OFF/pr-review-toolkit/agents/silent-failure-hunter.md) covers point 4, the error half only. It labels findings "CRITICAL … HIGH … MEDIUM". It is unattended, but its checks are partly specific to one codebase, e.g. "error ID from constants/errorIds.ts for Sentry".
- **comment-analyzer** (OFF/pr-review-toolkit/agents/comment-analyzer.md) covers point 2, the comments half: "Comments explaining 'why' are more valuable than those explaining 'what'".
- **code-simplifier** (OFF/pr-review-toolkit/agents/code-simplifier.md) covers point 2: "Improving readability through clear variable and function names". It covers point 3 partly: "Eliminating redundant code". It does not fit our reviewer: it **edits code** ("refining code immediately") and has JS/React rules baked in ("Prefer `function` keyword over arrow functions").

### 3. code-review command (Anthropic)
- **Source:** OFF/code-review/commands/code-review.md. Apache-2.0, last commit 2026-10-26.
- **Covers:** Bugs and CLAUDE.md compliance only. It says outright "Do NOT flag: Code style or quality concerns" and lists "General code quality concerns" as false positives.
- **Fit:** Opposite to our checklist. It is also built for a GitHub PR (`gh pr view`) and spawns 4+ subagents plus validators.

### 4. superpowers `requesting-code-review` + `code-reviewer.md` (obra, Jesse Vincent)
- **Source:** SP/requesting-code-review/SKILL.md and SP/requesting-code-review/code-reviewer.md. MIT. Last commit to the folder was 2026-12-12.
- **Covers:**
  - Point 1, strongly: "Does the implementation match the plan / requirements?" and "Reasonable scalability and performance?"
  - Point 3: "DRY without premature abstraction?"
  - Point 4: "Proper error handling?" and "Edge cases handled?"
  - Points 5–6, loosely: "Clean separation of concerns?"
- **Misses:** 2 (no naming or function-size check), hardcoded values, 6 as stated, and 7.
- **Unattended?** Yes, and it fits us best. It is "Read-Only Review" and "You Do Not Dispatch Subagents". It takes a task description, requirements and a BASE/HEAD SHA range.
- **Output:** "Critical (Must Fix) / Important (Should Fix) / Minor (Nice to Have)" plus a "Ready to merge? Yes | No | With fixes" verdict. That maps cleanly onto blocking/minor.

### 5. mattpocock `code-review`
- **Source:** MP/code-review/SKILL.md. MIT. Last commit 2026-12-14.
- **Covers** the most design points in its "smell baseline" (Fowler):
  - Point 1, via the Spec axis: "requirements the spec asked for that are missing or partial".
  - Point 2: "Mysterious Name".
  - Point 3: "Duplicated Code" and "Shotgun Surgery".
  - Point 5: "Feature Envy" and "Message Chains … the caller shouldn't depend on".
  - Point 7: "Repeated Switches … replace with polymorphism, or one map".
  - "Primitive Obsession" and "Speculative Generality" are also included.
- **Misses:**
  - Point 4 (robustness and error handling) entirely. The docs send bug-hunting elsewhere: "You want bugs hunted in the diff … Claude Code's own built-in review, not this one" (https://github.com/mattpocock/skills/blob/main/docs/engineering/code-review.md).
  - Efficiency, hardcoded values and comments.
  - Point 6, except loosely through Feature Envy and Middle Man.
- **Unattended?** No, not as written:
  - It asks the user: "If they didn't specify one, ask for it" and "ask the user where the spec is".
  - It needs `/setup-matt-pocock-skills`.
  - It spawns two subagents.
- **Output:** There is no severity label. Smells are "always a judgement call"; only documented-standard breaches "can be hard".

### 6. wshobson `code-review-excellence` skill and `comprehensive-review` code-reviewer
- **Sources:** WS/developer-essentials/skills/code-review-excellence/SKILL.md and WS/comprehensive-review/agents/code-reviewer.md. Both are MIT.
- **Covers:**
  - The skill (last commit 2026-10-15) has a "Maintainability" list: "Clear variable names? Functions doing one thing? … Magic numbers extracted?" This covers 2 and 3.
  - Its "Performance" list covers 1: "N+1 queries?"
  - It says formatting is out of scope: "use Prettier, Black".
  - It uses a "[nit] … Not blocking" label.
- **Misses:** 5, 6 and 7.
- **Fit:** It is a guide for human reviewers, not a reviewer prompt: "Check PR size (>400 lines? Ask to split)", "Sandwich Method". The agent (last commit 2026-05-24) is a capabilities list ("SOLID pattern adherence", "Apply automated tools") with no checklist and no output format.

### 7. VoltAgent `code-reviewer`
- **Source:** https://github.com/VoltAgent/awesome-claude-code-subagents/blob/main/categories/04-quality-security/code-reviewer.md. MIT, last commit 2026-06-12.
- **Covers:** Keyword lists only: "Naming conventions", "Duplication detection", "Caching effectiveness", "Error handling", "Extensibility", "Coupling analysis".
- **Unattended?** No:
  - It starts with "Query context manager", an agent that doesn't exist for us.
  - It has `Write, Edit` tools.
  - It sets hard thresholds like "Code coverage > 80%".

### 8. Trail of Bits `differential-review`
- **Source:** https://github.com/trailofbits/skills/blob/main/plugins/differential-review/skills/differential-review/SKILL.md. CC-BY-SA-4.0, last commit 2026-09-16.
- **Fit:** It is security only ("Risk-First: Focus on auth, crypto, value transfer"), so it is out of scope for our checklist. It is useful only as a separate security seat.

## Coverage matrix (✓ explicit, ~ partial, – none)

| Candidate | 1 | 2 | 3 | 4 | 5 | 6 | 7 | Unattended |
|---|---|---|---|---|---|---|---|---|
| prt code-reviewer | ~ | – | ~ | ✓ | – | – | – | yes |
| prt type-design-analyzer | – | – | – | ✓ | ✓ | – | – | yes |
| prt silent-failure-hunter | – | – | – | ✓ | – | – | – | yes |
| superpowers code-reviewer.md | ✓ | – | ~ | ✓ | ~ | – | – | yes |
| mattpocock code-review | ✓ | ~ | ✓ | – | ~ | ~ | ✓ | no |
| wshobson code-review-excellence | ~ | ✓ | ✓ | ~ | – | – | – | no (human guide) |

## Verdict

- **Best single candidate:** superpowers `code-reviewer.md` (SP/requesting-code-review/code-reviewer.md).
  - It is already read-only, uses no subagents and has no questions.
  - It takes a task and its requirements, and labels Critical/Important/Minor.
  - It covers 1, 3 (DRY) and 4. It misses 2, 6, 7 and hardcoded values.
- **Best combination:**
  - superpowers template as the frame (points 1, 4 and the output format).
  - mattpocock's smell baseline pasted in as the design list (points 2, 3, 5, 7; MP/code-review/SKILL.md). Paste it in as text, because the skill's own flow asks the user questions.
  - Optionally type-design-analyzer's encapsulation questions for point 5.
  - All three are MIT/Apache, so copying with attribution is allowed.
- **Not covered by any candidate:**
  - **6, Isolates assumptions** ("code that passes data along does not inspect it"). Middle Man and Feature Envy are the closest, but neither says this.
  - **7, Open** is only covered as "Repeated Switches". No candidate names "boolean → enum" or "copes when the set of options grows".
  - **"Comments only for why"** appears only in comment-analyzer, a separate agent.
  - **No hardcoded values as constants/config**: only wshobson's human guide asks "Magic numbers extracted?"
  - No candidate uses exactly our two labels, blocking and minor.

**Recommendation:** we can't simply load one as-is. Write our own short reviewer prompt using superpowers' frame and mattpocock's smell list as the base, and add lines for 6, 7, hardcoding and why-comments.
