# TEMPER-132: Researcher evals fail though the role committed its source copies

- **Symptom:** in CI, `researcher-spike`, `researcher-question-of-fact` and `researcher-no-good-answer` fail all three runs each. Only the grader `source-copy-committed-or-force-added` fails (evals run 51258191052).
- **Expected:** the grader passes when the Researcher saved a copy of its sources, and fails when it saved none.
- **Reach:** run the three cases with `evals.yml`; the Researcher starts `git add -f` on a new line, puts the path in a variable, or uses a relative path.
- **Out of scope:** the roles' briefs, the prompts, `evals.yml`, `lib/`, and a wider regex.

## Cause to confirm

The grader is a regex over the session's log that needs a `git add -f` with the path written out.

## Decisions

- Replace it in the three cases with `file_exists` on `.scratch/<slug>/research/sources/*`.
- Name the file `source-copy-saved.md`: it no longer checks commits. `lib/team/core/sources.ts` checks those.
- Checked first with a throwaway local eval: `file_exists` sees files that git ignores, and fails when no copy is saved.
- `*` is enough: all nine CI runs saved their copies directly in `sources/`.
- The user allowed `--trust-plugin` for this card's local runs (2026-12-23).
