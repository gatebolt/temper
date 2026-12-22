# TEMPER-106 — the team's formats, start messages and proof: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One pure module set in `lib/team/core/` that defines, for nine roles, the handoff each writes, the plan's and design's fixed lines, the note, the docs prose check and each role's start message, from one role table, plus the Reviewer's checklist skill and 27 evals.

**Architecture:** A role table (one file per role) is the single source of truth: the handoff reader and the start-message rules block both read it, so a role is never told a key the parser does not know. Everything in `lib/team/core/` is pure (text and facts in, value or refusal out); the role templates' words live in Markdown under `lib/team/briefs/`, read by tests now and by slice 5 later.

**Tech Stack:** TypeScript (Node type stripping, `.ts` imports), `node:test`, ESLint caps (400 lines a file, 60 a function, complexity 12, the core's no-I/O rule), `claude plugin eval`.

**Spec:** `.scratch/handoff-formats-and-roles/spec.md` (read it with this plan). Every decision's detail is a comment on TEMPER-106.

## Handing back to temper

This plan runs inside a temper run. When every task is complete and the final
whole-branch review is clean, end with your list of rulings and hand control back
to `/temper:work`'s `temper:work-feature` skill, at B6, which checks the branch
and opens the pull request. temper's finish takes the place of
`superpowers:finishing-a-development-branch` here.

Before writing code, every implementer loads `temper:stack-skills`' Writing section.

While it runs, post a progress line as each task starts, as its review comes back,
and as each fix starts, in the shape `build: task <n>/<total> — <what>`.

While working, for each file you change, run only the test files that mention it
by path, file name, or the name it's known by — its file name without extension,
or its folder's name for an index file like `SKILL.md` or `index.*` (search the
repo's test folder for each); when none do, run no tests. A test that reaches it
only indirectly is left to the gate run. Don't run the full suite inside a task.
After the last task, and before the final whole-branch review, the controller runs
every gate command in `.claude/temper.md` once; not an implementer.

**Before the pull request opens (the user's rule):** after temper's check, the controller runs the live test and the evals (section "Live test" at the end), writes the result and cost on TEMPER-106, and only then lets finish open the PR.

## Code design

```
lib/team/core/                      (pure: no node:*, board, kaneo, session, git imports — lint-enforced)
  types.ts ◄──────────────────────── every core file
  handoff-name.ts                    name ⇄ HandoffName
  handoff-lines.ts                   text ⇄ fields / stuck / questions / done
  proof.ts       findings.ts         item shapes: `<command> — <result>`, `blocking: R1 …`, `R1 still — …`
  roles/<role>.ts ×9 ──► proof.ts, findings.ts, note.ts (types)
  role-table.ts  ──► roles/*         ROLE_SPECS: Record<Role, RoleSpec>
  handoff.ts     ──► handoff-name, handoff-lines, role-table        readHandoff()
  plan.ts        design.ts           readPlan(), readDesign()
  note.ts        ──► findings.ts                                    noteText(), NOTE_PREFIXES
  rules.ts       ──► role-table, note, handoff-name                 rulesBlock()
  start-message.ts ──► rules.ts                                     startMessage()
  prose.ts                                                          proseProblems()
lib/team/briefs/shared.md, <role>.md ×9      words only; one `<!-- temper:rules -->` marker per role file
skills/review-checklist/SKILL.md             the one skill temper writes
evals/<role>-<case>/ ×27                     invocation.json, prompt.md (generated body), scaffold.sh, graders/
scripts/eval-prompts.ts                      writes each prompt.md body from its invocation.json
scripts/eval-handoffs.ts                     parses every handoff a kept eval run wrote, with readHandoff
```

**Files, one job each (rough size, code lines):**
- `types.ts` (~70): the shared types below; no logic.
- `handoff-name.ts` (~30): build and parse `<task>.<role>.r<round>.<session>.md`.
- `handoff-lines.ts` (~70): split a handoff's text into fields, `- ` items, `question:` items, the `stuck:` tail and the `done` line; knows no role.
- `proof.ts` (~40): read `<command> — <result>` items; refuse a pipe; name the test files a command mentions.
- `findings.ts` (~60): read `blocking|minor: <id> …` items and `previous:` answers; check ids against a prefix and the note's ids.
- `roles/<role>.ts` (~25–45 each, ~300 in all): one RoleSpec — its keys, skills, example handoff(s) and the role's own checks.
- `role-table.ts` (~15): the nine specs by role.
- `handoff.ts` (~60): `readHandoff` — name, lines, stuck/question first, then the role's keys and checks.
- `plan.ts` (~70), `design.ts` (~45): the two fixed-line formats.
- `note.ts` (~70): the note union, its 13 prefixes, `noteText`.
- `rules.ts` (~80): the generated rules block of a start message.
- `start-message.ts` (~20): join the shared and role templates with the rules block.
- `prose.ts` (~45): long sentences and banned words in docs text.
- `scripts/eval-prompts.ts` (~50), `scripts/eval-handoffs.ts` (~40).

Estimated total: **~1,070 lines of code** (tests, templates, the skill and evals not counted). The user ruled one PR regardless (TEMPER-106, 2026-12-22).

**Contracts between modules:**
- `readHandoff(fileName: string, text: string, facts: HandoffFacts): Handoff | Refusal` — the only way any caller reads a handoff.
- `RoleSpec` — the only place a role's keys, skills and checks are written; `readHandoff` and `rulesBlock` both read it.
- `noteText(note: Note): string` — fix notes take a non-empty findings tuple, so one cannot be built without findings (by type).
- `startMessage(templates: { shared: string; role: string }, invocation: Invocation): string` — the only way a start message is built.
- `readPlan`, `readDesign`, `proseProblems` — text in, value or refusal out.

**Why this split, against the user's standard:**
- *Readable without comments, clear names:* each file is named for the one format or job it owns; a role's rules are read top to bottom in its own file.
- *Follow conventions, invent nothing:* `.ts` modules with named exports and `node:test` tests as in `lib/` today; the core folder and its lint rule already exist; the Markdown templates follow the repo's skills style.
- *Easy to extend:* a new role is one `roles/<role>.ts`, one template and a line in `role-table.ts`; the completeness test fails until all three exist.
- *One job per file, clear boundaries:* line reading knows no role; roles know no line syntax; the note and the start message only read the table.
- *No disables, no shims, no shortcuts:* nothing is suppressed; a check whose fact is missing is not skipped silently — `designFiles: null` means "this card has no design" and is the only absent value.
- *Testable:* every core function is pure; fakes are plain strings.
- *No long file replaced:* this is new code; nothing is removed.

## Global Constraints

- All code in `lib/team/core/` is pure: no imports of Node built-ins, `board`, `kaneo`, `kaneo-auth`, `session`, `safe-git` or `githost/` (type-only imports allowed). No eslint-disable, no additions to `eslint-suppressions.json`.
- Readable without comments; names say what things do; follow the repo's conventions; no shims, no shortcuts. If something cannot be done properly, stop and report it (the user's standard; any breach is blocking).
- Roles, exactly: `researcher`, `architect`, `tech-lead`, `engineer`, `reviewer`, `tech-writer`, `qa`, `check`, `investigator`.
- Handoff file name: `<task>.<role>.r<round>.<session>.md`, task a positive integer or `card`, round ≥ 1. Path: `.scratch/<slug>/handoffs/<name>`.
- Handoff text: `key: value` lines, `- ` items under a key, last non-empty line `done`. Proof items are `<command> — <result>` (em dash; an en dash is accepted too).
- Models: `Haiku`, `Sonnet`, `Opus`.
- Points: 1, 2, 3, 5, 8, 13.
- Commit subjects `<type>(TEMPER-106): <what>`, lowercase, ≤ 80 characters, no body, no trailers, no Co-Authored-By.
- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite. A task that adds or changes integration or e2e tests may run the compose e2e once, to see them pass, never twice. This overrides "run the full suite once before committing". The controller runs every gate once, after the last task.

## Review Focus

1. **A model writes a near-miss format** (`Commit:` capitalised, `- ` missing, ` - ` instead of ` — `, trailing spaces, a blank line before `done`): refused with a reason naming the exact key and the expected shape, never accepted silently and never a crash. Tests in Tasks 2, 3 and 4.
2. **A stuck error containing `key: value`-looking lines or a line `done`** inside it: the error is kept whole up to the last `done`. Test in Task 2.
3. **Two roles' examples drift from their rules** after a later edit: the contract test parses every example in every start message. Task 10.
4. **A fix note for a reply round lists ids the reply skips or invents**: refused, naming the missing id. Tasks 3 and 8 (round trip).
5. **Docs text with code blocks, URLs, lists and headings** is checked for prose only, so `npm install --save-dev …` or a long URL is never a "long sentence". Task 9.

---

## Types (Task 1 defines them; later tasks import them)

```ts
export const ROLES = ['researcher', 'architect', 'tech-lead', 'engineer', 'reviewer', 'tech-writer', 'qa', 'check', 'investigator'] as const;
export type Role = (typeof ROLES)[number];
export type TaskRef = number | 'card';
export type CardType = 'story' | 'improvement' | 'bug' | 'chore' | 'spike';
export type Model = 'Haiku' | 'Sonnet' | 'Opus';
export type QaLevel = 1 | 2 | 3;
export type HandoffName = { task: TaskRef; role: Role; round: number; sessionId: string };
export type Fields = Record<string, string | string[]>;
export type CommandProof = { key: string; command: string; mustExit: 'fail' | 'pass' | 'any' };
export type Finding = { id: string; severity: 'blocking' | 'minor'; location: string | null; text: string };
export type PreviousAnswer = { id: string; status: 'fixed' | 'still'; text: string };
export type DoneHandoff = HandoffName & { kind: 'done'; fields: Fields; proof: CommandProof[]; findings: Finding[]; previous: PreviousAnswer[] };
export type StuckHandoff = HandoffName & { kind: 'stuck'; command: string; error: string; commit: string | null };
export type QuestionHandoff = HandoffName & { kind: 'question'; questions: string[] };
export type Handoff = DoneHandoff | StuckHandoff | QuestionHandoff;
export type Refusal = { refused: string };
export type HandoffFacts = {
  cardType: CardType;
  criteria: string[];            // the card's acceptance criterion ids, e.g. ['C1', 'C2']
  note: Note | null;             // the note this session was started with (type from note.ts)
  designFiles: string[] | null;  // the design's paths; null when the card has no design
  changedFiles: string[];        // files this session's commits changed (for the Reviewer: the reviewed range)
  reviewRange: string | null;    // the Engineer's commits under review, '<from>..<to>'
  gates: string[];               // the repo's Gates line, split on '; '
};
export type RoleContext = Pick<HandoffFacts, 'cardType' | 'note'>;
export type KeyRule = { key: string; shape: 'value' | 'list'; required: boolean; choices?: readonly string[]; proof?: CommandProof['mustExit'] };
export type RoleSpec = {
  role: Role;
  skills: readonly string[];
  findingPrefix: 'R' | 'C' | 'W' | null;
  keys: (context: RoleContext) => readonly KeyRule[];
  check: (handoff: DoneHandoff, facts: HandoffFacts) => string | null;
  examples: readonly { text: string; facts: HandoffFacts }[];
};
```

`Note` is declared in `note.ts` and imported into `types.ts` as a type. Task 1 creates `note.ts` with the `Note` type alone (the union in Task 8); Task 8 adds `NOTE_PREFIXES`, `noteText` and `findingIdsOf`.

---

### Task 1: Types, the handoff name, and the note's type

**Files:**
- Create: `lib/team/core/types.ts`, `lib/team/core/handoff-name.ts`, `lib/team/core/note.ts` (type only)
- Test: `test/team-handoff-name.test.ts`

**Interfaces:**
- Produces: the types above; `handoffName(name: HandoffName): string`; `parseHandoffName(file: string): HandoffName | Refusal` (accepts a path, uses its last segment).
- `note.ts` exports `type Note` (the union in Task 8) and `type QaLevel` re-exported from `types.ts`.

- [ ] **Step 1: Write the failing tests** — `handoffName({task: 2, role: 'engineer', round: 1, sessionId: 'abc'}) === '2.engineer.r1.abc.md'`; `parseHandoffName('.scratch/x/handoffs/card.tech-lead.r1.s-9.md')` gives `{task:'card', role:'tech-lead', round:1, sessionId:'s-9'}`; refusals (each `refused` names the file): unknown role `2.designer.r1.a.md`, task `0`, round `0`, missing `.md`, `2.engineer.1.a.md`.
- [ ] **Step 2: Run** `node --test test/team-handoff-name.test.ts` — FAIL (module not found).
- [ ] **Step 3: Implement** `types.ts`, `note.ts` (the `Note` union from Task 8, types only), `handoff-name.ts`.
- [ ] **Step 4: Run** the test — PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-106): add the team's core types and handoff names`

### Task 2: Reading a handoff's lines

**Files:**
- Create: `lib/team/core/handoff-lines.ts`
- Test: `test/team-handoff-lines.test.ts`

**Interfaces:**
- Produces: `readLines(text: string): HandoffLines | Refusal` where `type HandoffLines = { fields: Fields; questions: string[]; stuck: { error: string } | null }`. `fields` excludes `question` and `stuck`. A key with items is `string[]`; a key with a value and no items is `string`; a key with both is refused (`<key> has a value and items`).

- [ ] **Step 1: Write the failing tests:**
  - last non-empty line must be `done` (trailing blank lines and spaces allowed) — else `refused: 'no done line at the end'`;
  - `commit: a1b2c3d` → `fields.commit === 'a1b2c3d'`; `tests:` followed by two `- ` items → array of both;
  - `question:` items collected in order, a `question: <text>` value counts as one;
  - `stuck:` is the last key by construction: from the first line starting `stuck:` to the final `done`, everything is the error, kept exactly — including lines like `Error: boom`, `- at foo (x.js:1)`, `cause: x`, an inner line `done` and blank lines;
  - a `key:` line with nothing and no items → refused `<key> is empty`;
  - a line that is neither `key:`, `- item` nor blank before `done` (outside the stuck tail) → refused naming the line;
  - keys are lowercase with dashes; `Commit:` → refused `keys are lowercase: Commit`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** `readLines`; the stuck tail is found first (the first line starting `stuck:`), the rest is read line by line.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-106): read a handoff's key, item, question and stuck lines`

### Task 3: Proof items and findings

**Files:**
- Create: `lib/team/core/proof.ts`, `lib/team/core/findings.ts`
- Test: `test/team-proof.test.ts`, `test/team-findings.test.ts`

**Interfaces:**
- `readProofItem(item: string): { command: string; result: string } | Refusal` — split on the first ` — ` or ` – `; refuse a command containing `|` (`a proof command may not use a pipe: <command>`); refuse a missing result.
- `testFilesIn(command: string, changedFiles: readonly string[]): string[]` — the changed files the command names (whitespace-split tokens, `./` stripped).
- `readFindings(items: readonly string[], prefix: 'R' | 'C' | 'W'): Finding[] | Refusal` — `blocking: <id> <file:line> <what>` (location required, `<path>:<line>`), `minor: <id> <what>`; ids `<prefix><n>`, unique; the single value `none` gives `[]`.
- `readPrevious(items: readonly string[], noteIds: readonly string[]): PreviousAnswer[] | Refusal` — `<id> fixed` or `<id> still — <what>`; every id in `noteIds` answered exactly once; an id not in `noteIds` refused.

- [ ] **Step 1: Write the failing tests** for each function, including: ` - ` (hyphen) as the separator refused with the expected shape named; `node --test test/a.test.js | tail -5` refused; `blocking: R1 src/a.ts the thing` (no `:line`) refused; duplicate `R1` refused; `C1` under prefix `R` refused; `previous:` skipping `R2` of `['R1','R2']` refused naming `R2`; `R3 fixed` when the note has only `R1` refused.
- [ ] **Step 2: Run** both — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-106): read proof items, findings and previous answers`

### Task 4: The role table and `readHandoff`, with the Researcher, Architect and Tech lead

**Files:**
- Create: `lib/team/core/handoff.ts`, `lib/team/core/role-table.ts`, `lib/team/core/roles/researcher.ts`, `roles/architect.ts`, `roles/tech-lead.ts`
- Test: `test/team-handoff.test.ts` (shared cases), `test/team-roles-planning.test.ts`

**Interfaces:**
- `readHandoff(fileName: string, text: string, facts: HandoffFacts): Handoff | Refusal`. Order: name → lines → if `stuck` → `StuckHandoff` (requires `command:` value; optional `commit:`; any other key refused) → else if questions and no other keys → `QuestionHandoff` → else the role's `keys(facts)` (required present, shape, choices, unknown keys refused naming them, `proof` keys read with `readProofItem` into `proof[]`), findings/previous when `findingPrefix` is set, then `spec.check`. A refusal reason is prefixed `<role> handoff: `.
- `ROLE_SPECS: Record<Role, RoleSpec>` — Tasks 4–6 fill it; until a role exists the test for it is not written (the completeness test in Task 10 needs all nine).
- Researcher keys: `question` value, `research` value (a path), `sources` list (each item has an `http(s)://` link and ` — "<quote>"`), `options` list (≥ 2), `recommendation` value. Skill `mattpocock-skills:research`.
- Architect keys: `design` value, `files` value (positive integer). Skill `mattpocock-skills:codebase-design`.
- Tech lead keys: `points` (choices 1,2,3,5,8,13), `plan` value, `tasks` value (positive integer). No skills.

- [ ] **Step 1: Write the failing tests:** each role's example (from its spec) reads back as `kind: 'done'`; a stuck handoff for any role (only `command:` and `stuck:`) reads as `StuckHandoff` with the error whole; a question-only handoff reads as `QuestionHandoff`; a stuck handoff without `command:` refused; a handoff with an unknown key refused naming it; Researcher: one option refused, a source without a link refused; Tech lead: `points: 4` refused with `1|2|3|5|8|13` named.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** `handoff.ts`, `role-table.ts` and the three role files; each role file exports `const <role>: RoleSpec` with at least one example whose facts are realistic.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-106): read handoffs through the role table, for the planning roles`

### Task 5: The Engineer, Reviewer and Tech writer

**Files:**
- Create: `lib/team/core/roles/engineer.ts`, `roles/reviewer.ts`, `roles/tech-writer.ts`; Modify: `role-table.ts`
- Test: `test/team-roles-build.test.ts`

**Interfaces:**
- Engineer keys: `commit` (value or list of 7–40 hex), `red` (list, proof `fail`; required unless `cardType === 'chore'`, refused for a chore), `tests` (list, proof `pass`). Check: every `red` command names a test file in `changedFiles` (`testFilesIn`); when `designFiles` is not null, every changed file is in it (`<file> is outside the design: ask the Architect`). Skills `superpowers:test-driven-development`, `temper:stack-skills`.
- Reviewer keys: `diff` value, `verdict` (`clean|blocking`), `previous` (list; required when the note has finding ids), `findings` (list or `none`). Prefix `R`. Check: `diff === facts.reviewRange`; `blocking` needs ≥ 1 blocking finding and `clean` none; each blocking finding's path is in `changedFiles`. Skills `temper:review-checklist`, `temper:stack-skills`.
- Tech writer keys: `commit` (required unless `docs` is `none — <why>`), `docs` (list of paths, or the value `none — <why>`), `findings` (optional, prefix `W`). Check: every changed file is a doc file (`*.md`, under `docs/`, or under `examples/`); every `docs` path is in `changedFiles`. Skills `plain-english-content:plain-english-content`, `avoid-ai-writing:avoid-ai-writing`.

- [ ] **Step 1: Write the failing tests:** each example parses; Engineer: no `red` on a story refused; `red` on a chore refused; `red` naming no changed test file refused; a changed file outside the design refused naming it; `designFiles: null` skips that one check; a red command with a pipe refused. Reviewer: `verdict: blocking` with only minor findings refused; `clean` with a blocking one refused; wrong `diff` refused; a blocking finding in an unchanged file refused; previous missing an id from a `review-blocking` note refused. Tech writer: a changed `src/cli.ts` refused; `docs: none — nothing user-facing changed` with no commit accepted; a `W1` finding parses.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-106): add the engineer, reviewer and tech writer handoffs`

### Task 6: QA, the Check and the Investigator

**Files:**
- Create: `lib/team/core/roles/qa.ts`, `roles/check.ts`, `roles/investigator.ts`; Modify: `role-table.ts`
- Test: `test/team-roles-verify.test.ts`

**Interfaces:**
- QA keys: `level` (1|2|3), `result` (pass|fail), `criteria` (list `<id> pass|fail — <what>`), `docs` (value `pass|fail — <what>`), `screenshots` (list, or `none`). Check: exactly one line per `facts.criteria` id, no others; `result` is `fail` iff a criterion or docs failed; every failed criterion `<id>` has a screenshot whose file name starts `<id lowercase>-`; `level` equals the note's level when the note is `qa-level` or `qa-failed` (`level must be <n>, as the note asked`). Skills: none from a plugin — the repo's `.claude/skills/qa/SKILL.md` is named in the template.
- Check keys: `verdict`, `gates` (list, proof `pass`), `previous` (when the note has ids), `findings`. Prefix `C`. Check: the `gates` commands are exactly `facts.gates`, each once; `blocking` / `clean` as the Reviewer. Skill `temper:check`.
- Investigator keys by `context.note?.reason`: `root-cause` → `cause`, `reproduce` (value, proof `fail`), `evidence` (list), `structure` (yes|no); otherwise → `path` (A|B|C), `affects` (`this card`|`every card`), `cause`, `evidence`. Each evidence item is `<file>:<line> — <what>` or a proof item (`mustExit: 'any'`). Check: `changedFiles` is empty (`the investigator commits nothing`). Skill `superpowers:systematic-debugging`.

- [ ] **Step 1: Write the failing tests:** each example parses (the Investigator has one example per job); QA: a missing criterion, an extra one, `result: pass` with a failed line, a failed criterion without `c1-` screenshot, `level: 2` against a `qa-level` 1 note — each refused (bug 21 of the first build). Check: a gate missing or listed twice refused. Investigator: root-cause keys refused under an `investigate` note and the reverse; a commit by the investigator refused.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-106): add the qa, check and investigator handoffs`

### Task 7: The plan and the design

**Files:**
- Create: `lib/team/core/plan.ts`, `lib/team/core/design.ts`
- Test: `test/team-plan.test.ts`, `test/team-design.test.ts`

**Interfaces:**
- `type DesignFile = { path: string; change: 'new' | 'change'; job: string }`; `readDesign(markdown: string, existingFiles: ReadonlySet<string>): DesignFile[] | Refusal` — lines `<path> — new|change — <job>` (other lines are free text: heading, diagram); ≥ 1 file; a `change` file not in `existingFiles` refused, a `new` one in it refused; a path twice refused.
- `type PlanTask = { n: number; name: string; model: Model; reason: string; files: string[]; criteria: string[] }`; `readPlan(markdown: string, against: { designFiles: string[] | null; criteria: string[] }): PlanTask[] | Refusal` — `### Task N: <name>` then `- Model: <Haiku|Sonnet|Opus> — <reason>`, `- Files: <a>, <b>`, `- Criteria: C1, C2` (each once per task); tasks numbered 1..n in order; each file in the design when it is not null; every `against.criteria` id covered by some task; a criterion id not on the card refused.

- [ ] **Step 1: Write the failing tests** for each rule above, including `- Model: sonnet` (wrong case) refused naming `Haiku|Sonnet|Opus`, a missing `- Criteria:` line refused naming the task, `C2` uncovered refused naming `C2`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-106): read the plan's and the design's fixed lines`

### Task 8: The note

**Files:**
- Modify: `lib/team/core/note.ts`
- Test: `test/team-note.test.ts`

**Interfaces:**
- `type Note` — `{ reason: 'review-blocking'; task: number; round: number; findings: [Finding, ...Finding[]] }` | `{ reason: 'docs-blocking'; findings: [Finding, ...Finding[]] }` | `{ reason: 'qa-failed'; level: QaLevel; failures: [string, ...string[]] }` | `{ reason: 'check-blocking'; findings: [Finding, ...Finding[]] }` | `{ reason: 'land-failed'; detail: string }` | `{ reason: 'ci-failed'; log: string }` | `{ reason: 'conflict'; files: [string, ...string[]] }` | `{ reason: 'answer'; text: string }` | `{ reason: 'qa-level'; level: QaLevel }` | `{ reason: 'wip-saved'; commit: string }` | `{ reason: 'root-cause' }` | `{ reason: 'investigate'; about: string }` | `{ reason: 'question'; from: Role; question: string }`.
- `NOTE_PREFIXES: Record<Note['reason'], string>` — the first-line prefixes: `Review blocking on task <n>, round <r>:`, `Docs blocking:`, `QA level <n> failed:`, `Check blocking:`, `Land failed:`, `CI failed:`, `Conflict:`, `Answer:`, `QA level: <n>`, `WIP saved:`, `Root cause:`, `Investigate:`, `Question:` (the last three: `Root cause:` agreed in the grill; `Docs blocking:`, `Investigate:` and `Question:` follow from the grill's Tech writer, Investigator and ask-the-expert decisions — shown at the start line).
- `noteText(note: Note): string` — first line the prefix (with its numbers), then one `- ` line per finding in the handoff finding format, per failure, or per conflicting file; free text on the following lines.
- `findingIdsOf(note: Note | null): string[]`.

- [ ] **Step 1: Write the failing tests:** each reason's text starts with its prefix; a review note lists `- blocking: R1 src/a.ts:4 …`; `findingIdsOf` gives the ids of a fix note and `[]` otherwise; **round trip** — findings → `noteText` → a Reviewer reply whose `previous:` answers both ids parses with `readHandoff`, and one that skips `R2` is refused naming `R2`. A fix note without findings is a type error (the non-empty tuple), caught by the typecheck gate; no test needs to compile one.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-106): build the note a role is started with`

### Task 9: The docs prose check

**Files:**
- Create: `lib/team/core/prose.ts`
- Test: `test/team-prose.test.ts`

**Interfaces:**
- `type ProseProblem = { kind: 'long-sentence' | 'banned-word'; text: string }`; `proseProblems(markdown: string): ProseProblem[]`; `LONGEST_SENTENCE = 25`; `BANNED_WORDS: readonly string[]` — the Tier 1 entries (1A and 1B) of `avoid-ai-writing`'s `references/word-tiers.md` (https://github.com/wshobson/agents/blob/main/plugins/avoid-ai-writing/skills/avoid-ai-writing/references/word-tiers.md, MIT), leaving out entries the table marks with a qualifier such as "(metaphor)" or "(verb)", matched as whole words with their inflected forms (`leverage` matches `leveraging`). Credit it in a one-line comment above the list (a source note is a "why", allowed).
- Prose only: fenced code blocks, inline code, URLs, table rows and heading lines are skipped; list items count as sentences.

- [ ] **Step 1: Write the failing tests:** a 26-word sentence flagged, a 25-word one not; `seamlessly` flagged; a long `npm install …` inside a code fence not flagged; a URL not counted as words; a heading not flagged.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-106): check docs prose for long sentences and filler words`

### Task 10: Start messages, the role templates and the contract tests

**Files:**
- Create: `lib/team/core/rules.ts`, `lib/team/core/start-message.ts`, `lib/team/briefs/shared.md`, `lib/team/briefs/<role>.md` ×9
- Test: `test/team-start-message.test.ts`, `test/team-briefs.test.ts`

**Interfaces:**
- `type Invocation = { role: Role; ticket: string; slug: string; task: TaskRef; round: number; sessionId: string; base: string; cardType: CardType; note: Note | null; notePath: string | null }`.
- `rulesBlock(invocation: Invocation): string` — generated from `ROLE_SPECS[role]`: the handoff path (`.scratch/<slug>/handoffs/<handoffName>`); each key with its shape, choices and, for proof keys, `<command> — <result>` and whether the command must fail or pass; the finding and `previous:` formats when the role has a prefix (with the note's ids listed when it has any); the stuck and question formats; `done` last; the skills to load; the note path and its first line's prefix when a note is given; the role's first example.
- `RULES_MARKER = '<!-- temper:rules -->'`; `startMessage(templates: { shared: string; role: string }, invocation: Invocation): string` — the shared template, a blank line, then the role template with the marker line replaced by `rulesBlock(invocation)`; refused by throwing `Error('the <role> template has no rules marker')` when the marker is missing (a programming error, not input).
- Templates hold words only: the shared one (600–800 words) the rules every role follows — never push, open or merge a PR; never fix a tool (anything outside the repo's tracked files): write `stuck:` with the raw error; write only inside the card's worktree and `$TMPDIR`; read the board only through `temper-board` (`card-get`, `card-comments`, `cards`); commit titles `<type>: <what>`; where a loaded skill would ask the user, take its first option and record it as a ruling; questions go to the expert role named in the rules block; the last printed line is a one-sentence summary. Each role template (300–500 words): the job, where it stops, what it reads, and what it never does — from the spec's role stories and TEMPER-106's role comments. No key, prefix or skill name is typed in a template except through the marker.

- [ ] **Step 1: Write the failing tests:**
  - **completeness:** every role in `ROLES` has a `ROLE_SPECS` entry and a `lib/team/briefs/<role>.md`; a brief file with no role, or a role with no brief, fails naming it;
  - **contract:** for every role and each of its examples, `startMessage` for a matching invocation contains the example, and the example parses with `readHandoff` under the example's facts; every `` `<word>:` `` key named anywhere in a joined message is a key of that role, `question`, `stuck`, `command`, `commit` or `done`; every note prefix in a message is one of `NOTE_PREFIXES`; every skill named is in the role's `skills`;
  - **templates:** shared 600–800 words, each role 300–500; none contains `IMPORTANT`, `MUST`, `NEVER`, `ALWAYS`, `CRITICAL`; each role template has the marker exactly once and the shared one has none.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** `rules.ts`, `start-message.ts` and the ten templates. **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-106): build each role's start message from its template and the role table`

### Task 11: The Reviewer's checklist skill

**Files:**
- Create: `skills/review-checklist/SKILL.md`
- Modify: `test/skills-text.test.mjs`

**Interfaces:** frontmatter `name: review-checklist`, description `Use when a temper Reviewer's start message tells you to load it.`; the seven points (done and efficient; readable; one place; robust; hides secrets; isolates assumptions; open), each with a one-line test question and a short before/after example; "any breach is blocking; minor is taste no point covers"; the TDD check (the `red:` test failed for the reason the task describes); formatting is the linter's. Credits: Superpowers' code-reviewer template (obra/superpowers, MIT), Matt Pocock's smell baseline (mattpocock/skills, MIT), James Koppel's "The 11 aspects of good code". 600–800 words, no emphasis words.

- [ ] **Step 1: Write the failing test** in `skills-text.test.mjs`: the skill exists, names all seven points, is 600–800 words, has no emphasis words, and credits the three sources.
- [ ] **Step 2: Run** `node --test test/skills-text.test.mjs` — FAIL. **Step 3: Write the skill.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(TEMPER-106): add the reviewer's checklist skill`

### Task 12: The evals

**Files:**
- Create: `evals/<role>-<case>/{invocation.json, prompt.md, scaffold.sh, graders/*.md}` ×27, `scripts/eval-prompts.ts`, `scripts/eval-handoffs.ts`
- Test: `test/evals-layout.test.ts`

**Cases (3 per role):** researcher-spike, researcher-question-of-fact, researcher-no-good-answer; architect-small-story, architect-new-module, architect-bug-structure; tech-lead-small-story, tech-lead-two-criteria, tech-lead-oversize; engineer-build, engineer-fix-round, engineer-chore; reviewer-clean, reviewer-hardcoded-value, reviewer-round-two; tech-writer-new-option, tech-writer-nothing-to-change, tech-writer-wrong-help; qa-pass, qa-fail, qa-broken-docs; check-clean, check-outside-design, check-red-gate; investigator-root-cause, investigator-broken-tool, investigator-product-fails.

**Interfaces:**
- `invocation.json`: an `Invocation` (Task 10) plus `facts` (`HandoffFacts` for the handoff the case expects).
- `scripts/eval-prompts.ts [--check]`: for each case, writes `prompt.md`'s body as `startMessage(...)` from the case's `invocation.json` and the templates, keeping the frontmatter (`name`, `tags: [<role>]`, `runs: 3`, `max_turns`, `timeout_seconds`, `allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]`, `model` per the role's model); `--check` exits 1 naming any stale `prompt.md`.
- `scripts/eval-handoffs.ts <kept-temp-dir>`: finds every `.scratch/*/handoffs/*.md` under it, matches its case by the session id, runs `readHandoff` with the case's facts, prints one line per file (`ok` or the refusal) and exits 1 on any refusal.
- Each scaffold builds a tiny Node repo (`git init`, `.claude/temper.md` with a `Gates:` line, a `src/` and `test/` file, the card as `card.md`, the note when the invocation has one, at the path the invocation names), and states in `card.md` and the note that `temper-board` is not reachable in this eval.
- Graders per case: `file_exists` on the expected handoff path; one `tool_used` (`tool: Skill`) per skill the role must load; `regex` on the handoff for its required keys; one case-specific `regex` or `llm` on the outcome (for example the Reviewer finding names the hardcoded value).

- [ ] **Step 1: Write the failing test** `test/evals-layout.test.ts`: every role has ≥ 3 cases; each case has `invocation.json`, `prompt.md`, `scaffold.sh` and ≥ 1 grader of each type `file_exists`, `tool_used`, `regex`; each skill in the role's spec has a `tool_used` grader; `node scripts/eval-prompts.ts --check` exits 0.
- [ ] **Step 2: Run** — FAIL. **Step 3: Write** the scripts and the 27 cases; run `node scripts/eval-prompts.ts` to fill the bodies. **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `test(TEMPER-106): add three evals per role and the eval scripts`

---

## Live test (the controller, after temper's check and before finish — never an implementer)

1. `pnpm build && pnpm pack`; stream the tarball over ssh stdin to snrdev-temper-01 (`ssh incus1@incus1 "incus exec snrdev-temper-01 -- su - dev -c 'cat > ~/temper-106.tgz'" < <tarball>`), nothing written on incus1; `npm install -g ~/temper-106.tgz`.
2. As `dev`, add the marketplaces and install the role skills: `claude plugin marketplace add OpenHands/extensions@a98e22f5b2a75c10cd11ca4191575b3b940974b7`, `claude plugin marketplace add wshobson/agents@9b7e23a38c2224c4e5d04bcda73b690a529f9e97` (auto-update off), then diff the installed files against the copies read in full, `claude plugin install plain-english-content@openhands-extensions`, `claude plugin install avoid-ai-writing@claude-code-workflows`; confirm Superpowers and Matt Pocock's skills are installed. No sudo.
3. Put a small Story, a Spike and a Bug on the rig board (temper-rig-ts, `satjighm1eyiw3dtzn6w9sgy`) with `bin/temper-board card-create`.
4. For each role, in a fresh worktree of temper-rig-ts on the VM, build the start message with this branch's `startMessage` and run `claude -p "<message>" --model <model> --session-id <uuid> --setting-sources user --strict-mcp-config --permission-mode bypassPermissions --output-format stream-json --verbose` with the watcher's generated guard settings (`--settings`) and `--plugin-dir`; Story: Architect → Tech lead → Engineer → Reviewer → Tech writer → QA → Check; Spike: Researcher; Bug: Investigator (root cause); a planted broken tool: Investigator (path A).
5. After each, read the handoff with `readHandoff` on the VM (must parse), `readDesign`/`readPlan` where written, and check the proof against the stream-json log by hand (skills loaded, `red:` failed before the first production edit, `tests:`/`gates:` passed).
6. Evals: the user runs the first command (`! ssh -t …`, answering the trust question); then `claude plugin eval . --scaffold --ablation none --allow-tools Write Edit Bash WebFetch --keep-temp --no-publish --runs 1`, fix, then `--runs 3`; `node scripts/eval-handoffs.ts <kept dir>` after each. Never `--trust-plugin`.
7. Nothing pushed, no PR on the rig repo. Write the result and the cost (live roles and each eval run) on TEMPER-106.
