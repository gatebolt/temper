import type { DoneHandoff, HandoffFacts, KeyRule, RoleSpec } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';
import { askWhen, BLOCKING_VERDICT, blockingIn, VERDICT, verdictProblem } from './field-checks.ts';

// A Check that finds a red gate reports it, so a blocking verdict may carry a gate that fails.
const GATES: KeyRule = {
  key: 'gates',
  shape: 'list',
  required: true,
  proof: 'pass',
  proofWhen: { key: VERDICT.key, values: [BLOCKING_VERDICT], proof: 'any' },
};

const KEYS: readonly KeyRule[] = [VERDICT, askWhen(VERDICT.key, BLOCKING_VERDICT), GATES];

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
  const run = proof.filter(({ key }) => key === GATES.key).map(({ command }) => command);
  const missing = firstUnmatched(gates, run);
  if (missing !== undefined) return `gates: ${missing} is missing: give every gate once`;
  const extra = firstUnmatched(run, gates);
  return extra === undefined ? null : `gates: ${extra} is extra: give only the gates, each once`;
}

function checkProblem(handoff: DoneHandoff, facts: HandoffFacts): string | null {
  return gatesProblem(handoff, facts) ?? verdictProblem(handoff.fields, blockingIn(handoff.findings));
}

const cleanHandoff = [
  'from: check',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: Every gate passes and the branch is clean, with one minor finding about hover text.',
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

const fixRoundHandoff = [
  'from: check',
  'to: watcher',
  'about: the whole card, round 2',
  'summary: The repeated quoting is gone and every gate passes, so the branch is clean.',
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
  ...STORY_FACTS,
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
  keys: () => KEYS,
  validate: checkProblem,
  examples: [
    { task: 'card', round: 1, text: cleanHandoff, facts: STORY_FACTS },
    { task: 'card', round: 2, text: fixRoundHandoff, facts: fixRoundFacts },
  ],
};
