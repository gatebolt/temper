# Corrections of the design, task by task

Each wins over `plan.md`. The reason for each is in the attack on that task.

## Task 1: corrections after the attack on its design

**Order of steps:** tests and helpers, `memory-limit.ts`, `watch/settings.ts`, `watch/types.ts` and `options.ts`, `lib/settings.ts` and `session-environment.ts`, `limits-command.ts`, README. `lib/team/role-command.ts` is **not** changed.

**`lib/team/core/memory-limit.ts`** (new, pure)
```ts
export const DEFAULT_LIMIT = 200_000;
export const LOWEST_LIMIT = 100_000;
export function limitInUse(setting: number | null): number; // setting ?? DEFAULT_LIMIT
export function warnsAt(limit: number): number; // 60%, a whole number: Math.round(limit * 0.6)
```

**`lib/watch/settings.ts`**
- `WatchSettings.contextTokens: number | null`, default `null`, placed directly after `stallMinutes` in the type and in `DEFAULT_SETTINGS`.
- A rule after the one for `stallMinutes`: `null`, or a safe whole number of at least `LOWEST_LIMIT`. Text: `must be a whole number of tokens, 100,000 or more`.

**`lib/watch/types.ts`**: `Limits.contextTokens: number`.

**`lib/watch/options.ts`**, in `limitsFrom`: `limits.contextTokens ??= limitInUse(settings.contextTokens);`

**`lib/settings.ts`**
- `buildSettings` and `writeSessionSettings` take a required `contextTokens: number`; the second passes it to the first.
- `env: { NODE_USE_ENV_PROXY: '1', CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(contextTokens) }`.

**`lib/watch/session-environment.ts`**, in `writeSettings`: `contextTokens: o.limits.contextTokens`.

**`lib/vm/limits-command.ts`**
- `Which = 'stall' | 'cost' | 'context'`; `Settings` gets `contextTokens: number | null`; `KEYS.context = 'contextTokens'`; `SHAPE.context = /^\d+$/`.
- `BAD.context`: `context must be a whole number of tokens, or off. The lowest is 100,000, as Claude Code accepts no less`. The number comes from `LOWEST_LIMIT`.
- `parseValue`: for context the value fits when it is a safe whole number of at least `LOWEST_LIMIT`, so 0 and 99999 are refused with `BAD.context`. `ZERO` keeps its two keys, and its check must be typed so that context never reaches it, for example by moving it to `zeroProblem(which, value): string | null`.
- `said('context', value)`: `${limitInUse(value).toLocaleString('en-US')} tokens`.
- `saidInAnswer` adds `, the default` for stall and for context when the value is `null`.
- Answer: `Context limit set to 150,000 tokens. A running watcher uses it from its next card.`; for off: `Context limit set to 200,000 tokens, the default. A running watcher uses it from its next card.` Unchanged: `The context limit is already 150,000 tokens.`
- Event: `limits: context 150,000 tokens — set by temper limits context 150000`.
- `temper limits`: `Stall: 15 min. Cost per card: off. Context: 200,000 tokens.`
- `USAGE`: `say which: temper limits stall <minutes>|off, temper limits cost <dollars>|off or temper limits context <tokens>|off`.
- Summary: `Show or set the stall time, the cost limit per card and the context limit.`
- Help: the usage line gets `| context <tokens>|off`; the sentence under it names all three; a new entry `context <tokens>  How full a role's memory may get: a whole number from 100000, the lowest that Claude Code accepts. Off means 200000.`; `off` says `Removes the cost limit, or sets the stall time back to 15 and the context limit to 200000.`

**`README.md`**, three places: the `temper limits` entry (line 630), Budgets (line 1190), and the row of `watch.json` (line 1663). Say only the setting, its default, its lowest value, and that Claude Code can compact somewhat later than the limit. What temper does at a full memory comes in Task 10.

**Helpers**
- `role-rig.mjs`: `limits: { killGraceMs: 300, contextTokens: 200_000 }`.
- `build-rig.mjs`: `contextTokens: 200_000` beside `quietMs`.
- `watch-setup.mjs`: `contextTokens` after `stallMinutes` in `SETTINGS_LIST`.

**Tests, each seen failing**
1. `vm-limits-command.test.ts`: `context 150000` is stored, other keys are kept, with the exact answer and event.
2. Same file: `context off` removes the key and says the default; off when it is off says `already`.
3. Same file: `99999`, `0`, `1.5`, `200k`, `abc`, `-5` and `99999999999999999999` exit 1, name 100,000, and leave the file as it was; `100000` is accepted.
4. Same file: `temper limits` shows all three, with and without a file; the help states the default and the lowest value; the usage text; the test of known keys also sets context.
5. `watch-settings.test.mjs`: `contextTokens` is read; `null` is allowed; `5`, `99999`, `150000.5` and `"150000"` are refused by name; the two whole-object tests are brought up to date.
6. `watch-settings.test.mjs`, join: with one `opts` and one memo, `resolveOptions` gives 200,000 without the key. After `watch.json` is rewritten with 150000, the next call gives 150,000 and the first object still has 200,000. This proves story 6, and that a build which holds the first object keeps its limit.
7. `team-role-session.test.mjs`, contract: `t.options.limits.contextTokens = 150_000` and `t.options.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = '400000'`. For an Engineer and for an Investigator with `looksAt`, the settings file that `--settings` names has `env.CLAUDE_CODE_AUTO_COMPACT_WINDOW` `'150000'`. Use `HANG` and stop them after it, as the file is deleted at the end of the session.
8. `settings.test.mjs`: the exact `env` block, with the new variable.
9. New `test/team-memory-limit.test.ts`: `limitInUse(null)` and `limitInUse(150_000)`; `warnsAt(200_000)` is 120,000 and `warnsAt(100_000)` is 60,000.

Files to run in full before the commit: `vm-limits-command.test.ts`, `watch-settings.test.mjs`, `team-role-session.test.mjs`, `settings.test.mjs`, `team-memory-limit.test.ts`, and `vm-prune.test.ts` as its call changes.

**Rulings**
- `Ruling:` the value goes in the generated settings file, not in the process environment. The spec's words "passes it to each role's session as `CLAUDE_CODE_AUTO_COMPACT_WINDOW`" still hold. If wrong: one line moves.
- `Ruling:` a card that is taken up again uses the limit of that moment, as with the other limits.
- `Ruling:` `temper status` and `temper tree` stay as they are.
- `Ruling:` no highest value.
- `Ruling:` `200k` is refused, as the plan says, although newer versions of Claude Code accept it.

**For later tasks:** the limit in use for a card is `build.o.limits.contextTokens`. Task 4 must take the percentage from there and not read `watch.json` again.
