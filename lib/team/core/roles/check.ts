import { proofUnder } from '../proof.ts';
import type { DoneHandoff, HandoffFacts, KeyRule, RoleContext, RoleSpec } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';
import { askWhen, blockingIn, otherCommitProblem, VERDICT, verdictProblem } from './field-checks.ts';

// A Check that finds a red gate reports it, so a blocking verdict may carry a gate that fails.
export const GATES: KeyRule = {
  key: 'gates',
  shape: 'list',
  required: true,
  proof: 'pass',
  proofWhen: { key: VERDICT.key, values: ['blocking'], proof: 'any' },
};

const KEYS_WITHOUT_GATES: readonly KeyRule[] = [VERDICT, askWhen(VERDICT.key, 'blocking')];

function keysFor({ gates }: RoleContext): readonly KeyRule[] {
  return gates.length === 0 ? KEYS_WITHOUT_GATES : [...KEYS_WITHOUT_GATES, GATES];
}

function firstUnmatched(commands: readonly string[], counterparts: readonly string[]): string | undefined {
  const unclaimed = [...counterparts];
  return commands.find((command) => {
    const at = unclaimed.indexOf(command);
    if (at === -1) return true;
    unclaimed.splice(at, 1);
    return false;
  });
}

function gatesProblem({ proof }: DoneHandoff, { gates }: HandoffFacts): string | null {
  const run = proofUnder(GATES.key, proof).map(({ command }) => command);
  const missing = firstUnmatched(gates, run);
  if (missing !== undefined) return `gates: ${missing} is missing: give every gate once`;
  const extra = firstUnmatched(run, gates);
  return extra === undefined ? null : `gates: ${extra} is extra: give only the gates, each once`;
}

function checkProblem(handoff: DoneHandoff, facts: HandoffFacts): string | null {
  return (
    otherCommitProblem(handoff, facts) ??
    gatesProblem(handoff, facts) ??
    verdictProblem(handoff.fields, blockingIn(handoff.findings))
  );
}

const checkFacts: HandoffFacts = { ...STORY_FACTS, changedFiles: [] };

const cleanHandoff = [
  'from: check',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: Ran every gate, all passed, and left one minor finding about hover text.',
  'verdict: clean',
  'gates:',
  '- pnpm typecheck — no errors',
  '- pnpm lint — clean',
  '- pnpm test — 42 pass',
  'findings:',
  '- minor: C1 the export button has no hover text',
  'done',
  '',
].join('\n');

const noGatesHandoff = [
  'from: check',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: Read the whole branch; the parts fit and every criterion is met. The repo has no gates.',
  'verdict: clean',
  'findings: none',
  'done',
  '',
].join('\n');

const fixRoundHandoff = [
  'from: check',
  'to: watcher',
  'about: the whole card, round 2',
  'summary: Ran every gate again; the repeated quoting is gone and nothing else is wrong.',
  'verdict: clean',
  'gates:',
  '- pnpm typecheck — no errors',
  '- pnpm lint — clean',
  '- pnpm test — 44 pass',
  'previous:',
  '- C1 fixed',
  'findings: none',
  'done',
  '',
].join('\n');

const fixRoundFacts: HandoffFacts = {
  ...checkFacts,
  note: {
    from: 'check',
    to: 'check',
    about: { role: null, task: 'card', round: 2 },
    reason: 'check-blocking',
    findings: [
      { id: 'C1', severity: 'blocking', location: 'lib/export/rows.ts:8', text: 'rows.ts repeats the quoting' },
    ],
  },
};

export const check: RoleSpec = {
  role: 'check',
  skills: ['temper:check'],
  findingPrefix: 'C',
  keys: keysFor,
  validate: checkProblem,
  examples: [
    { text: cleanHandoff, facts: checkFacts, task: 'card', round: 1 },
    { text: fixRoundHandoff, facts: fixRoundFacts, task: 'card', round: 2 },
    { text: noGatesHandoff, facts: { ...checkFacts, gates: [] }, task: 'card', round: 1 },
  ],
};
