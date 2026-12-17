#!/usr/bin/env node
// Prints a card's review plan: the fixed point its diff is taken from, the panel tier (full | light) and whether
// it gets a quality seat and whether the diff is docs only. Exits 2 on a usage error or when the plan can't be made.
import { parseFlags } from '../cli.ts';
import { reviewPlan } from '../review-plan.ts';

const USAGE = 'usage: temper-review-plan [--cwd <dir>] [--reviewed <sha>] [--whole-branch-reviewed] [--main <branch>] [--json]';
const fail: (message: string) => never = (message) => { process.stderr.write(`temper-review-plan: ${message}\n`); process.exit(2); };

if (process.argv.includes('--help')) { process.stdout.write(`${USAGE}\n`); process.exit(0); }
let flags: ReturnType<typeof parseFlags>;
try {
  flags = parseFlags(process.argv.slice(2), { booleans: ['whole-branch-reviewed', 'json'] });
} catch (err) {
  fail(`${(err as Error).message}\n${USAGE}`);
}
let plan: ReturnType<typeof reviewPlan>;
try {
  plan = reviewPlan({
    cwd: (flags.cwd as string | undefined) ?? process.cwd(), reviewed: (flags.reviewed as string | undefined) ?? null,
    wholeBranchReviewed: Boolean(flags['whole-branch-reviewed']), main: (flags.main as string | undefined) ?? null,
  });
} catch (err) {
  fail(((err as { stderr?: Buffer }).stderr || (err as Error).message).toString().trim());
}
if (flags.json) process.stdout.write(`${JSON.stringify(plan)}\n`);
else {
  process.stdout.write(`fixed point: ${plan.fixedPoint} (${plan.fixedReason})\npanel: ${plan.panel} (${plan.panelReason})\n`
    + `quality: ${plan.quality ? 'yes' : 'no'} (${plan.qualityReason})\n`
    + `docs only: ${plan.docsOnly ? 'yes' : 'no'} (${plan.docsOnlyReason})\n`);
}
