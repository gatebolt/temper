# Minor findings, for the whole-branch review
1. (Task 1, review 1) The rule "a safe whole number of at least LOWEST_LIMIT" is written twice: `FITS.context` in `lib/vm/limits-command.ts` and the rule in `lib/watch/settings.ts`. One shared check in `memory-limit.ts` would keep them the same.
