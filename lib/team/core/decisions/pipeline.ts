import { aboutText, taskText } from '../header.ts';
import type { DoneHandoff, TaskRef } from '../types.ts';
import {
  areDocsOutdated,
  comesAfter,
  finishedTasks,
  hasWorkedSince,
  unreviewedBuildOfDroppedTask,
  lastCompletedStep,
  lastOf,
  type PlacedHandoff,
  resultToFix,
} from './card-history.ts';
import { planEngineer, planReviewer, planSession, taskOf, type Work } from './session-plans.ts';
import {
  blockingFindings,
  cardFindingsNote,
  failedCriteria,
  failedDocs,
  NO_NOTE,
  ownFindingsNote,
  ownQaNote,
  ownReviewNote,
  qaFailedNote,
  reviewNote,
  rootCauseNote,
  techWriterNote,
} from './step-notes.ts';
import type { CardFacts, Counters, SessionPlan } from './types.ts';
import { COMMENT_AN_ANSWER } from './user-moves.ts';

// The first option is the one to recommend.
export type Obstacle = { reason: string; options: readonly [string, ...string[]] };
export type Step =
  | { kind: 'run'; plan: SessionPlan }
  | { kind: 'merge-base' }
  | { kind: 'land' }
  | { kind: 'ask-spike'; handoff: DoneHandoff }
  | ({ kind: 'impossible'; resume: SessionPlan | null } & Obstacle);
type Situation = { facts: CardFacts; counters: Counters; baseMerged: boolean };
type Stage = (situation: Situation) => Step | null;

export const DOCS_ONLY = 'docs-only';
export const NO_QA_FILE: Obstacle = {
  reason: 'The repo has no QA file, so QA cannot run.',
  options: [
    'add a QA file to the repo, then move the card to Ready',
    'name the card that will create the QA file, then move this card to Ready',
  ],
};
const NO_READABLE_PLAN: Obstacle = {
  reason: 'The Tech lead finished, but there is no plan that can be read.',
  options: ["correct the plan file on the card's branch, then move the card to Ready"],
};

const STAGES: readonly Stage[] = [
  researchSpike,
  findRootCause,
  designCard,
  planCard,
  reviewDroppedTask,
  buildTasks,
  reviewCardFix,
  fixDocsFindings,
  fixFailedQa,
  fixBlockingCheck,
  writeDocs,
  testProduct,
  checkCard,
];

export function nextStep(facts: CardFacts, counters: Counters, baseMerged = false): Step {
  for (const stage of STAGES) {
    const step = stage({ facts, counters, baseMerged });
    if (step !== null) return step;
  }
  return { kind: 'land' };
}

export function noOneChangesCode(problem: string): Obstacle {
  return {
    reason: `${problem}, but this Chore is ${DOCS_ONLY}, so no one changes its code.`,
    options: [
      `take the ${DOCS_ONLY} label off, so the whole team builds it, and move the card to Ready`,
      `${COMMENT_AN_ANSWER} to say what the Tech writer should do instead`,
    ],
  };
}

export function isDocsOnly({ type, labels }: CardFacts): boolean {
  return type === 'chore' && labels.includes(DOCS_ONLY);
}

function researchSpike({ facts }: Situation): Step | null {
  if (facts.type !== 'spike') return null;
  const research = lastCompletedStep(facts.handoffs, 'researcher');
  return research === undefined
    ? run(planSession(facts, 'researcher', NO_NOTE, 'A Spike starts with research.'))
    : { kind: 'ask-spike', handoff: research };
}

function findRootCause({ facts }: Situation): Step | null {
  if (facts.type !== 'bug' || lastCompletedStep(facts.handoffs, 'investigator') !== undefined) return null;
  return run(planSession(facts, 'investigator', rootCauseNote, 'A Bug starts with its root cause.'));
}

function designCard({ facts }: Situation): Step | null {
  if (isDocsOnly(facts) || lastCompletedStep(facts.handoffs, 'architect') !== undefined) return null;
  if (facts.type !== 'bug') return run(planSession(facts, 'architect', NO_NOTE, 'The card has no design yet.'));
  const structureChanges = lastCompletedStep(facts.handoffs, 'investigator')?.fields.structure === 'yes';
  return structureChanges
    ? run(planSession(facts, 'architect', NO_NOTE, 'The root cause says the structure changes.'))
    : null;
}

function planCard({ facts }: Situation): Step | null {
  if (isDocsOnly(facts)) return null;
  if (lastCompletedStep(facts.handoffs, 'tech-lead') === undefined)
    return run(planSession(facts, 'tech-lead', NO_NOTE, 'The card has no plan yet.'));
  return facts.plan === null ? impossible(NO_READABLE_PLAN) : null;
}

function reviewDroppedTask(situation: Situation): Step | null {
  if (isDocsOnly(situation.facts)) return null;
  const build = unreviewedBuildOfDroppedTask(situation.facts);
  return build === null ? null : reviewBuild(situation, build.handoff.task, build);
}

function buildTasks(situation: Situation): Step | null {
  const { facts } = situation;
  if (isDocsOnly(facts)) return null;
  const finished = finishedTasks(facts);
  const task = facts.plan?.find((planned) => !finished.includes(planned));
  if (task === undefined) return null;
  const build = lastOf(facts.handoffs, 'engineer', task.n);
  return build === null
    ? run(planEngineer(facts, task, NO_NOTE, `Task ${task.n} is next in the plan.`))
    : reviewBuild(situation, task, build);
}

function reviewCardFix(situation: Situation): Step | null {
  const fix = lastOf(situation.facts.handoffs, 'engineer', 'card');
  return fix === null ? null : reviewBuild(situation, 'card', fix);
}

function reviewBuild({ facts, counters }: Situation, work: Work, build: PlacedHandoff): Step | null {
  const task = taskOf(work);
  const review = lastOf(facts.handoffs, 'reviewer', task);
  if (review === null || comesAfter(build, review)) {
    const start = counters.taskStarts.find((started) => started.task === task);
    if (start === undefined) return impossible(noStartCommit(task));
    const reviewed = { build: build.handoff, startCommit: start.commit };
    const reason = `The Engineer finished ${roundText(build)}.`;
    return run(planReviewer(facts, work, reviewed, ownReviewNote(review?.handoff), reason));
  }
  const findings = blockingFindings(review.handoff);
  if (findings === null) return null;
  const note = reviewNote(review.handoff, 'engineer', findings);
  return run(planEngineer(facts, work, note, `The review of ${roundText(review)} is blocking.`));
}

function fixDocsFindings({ facts }: Situation): Step | null {
  const docs = resultToFix(facts, 'tech-writer', 'engineer');
  const findings = docs && blockingFindings(docs.handoff);
  if (docs === null || findings === null) return null;
  if (!isDocsOnly(facts)) {
    const note = cardFindingsNote('tech-writer', 'engineer', findings);
    return run(planEngineer(facts, 'card', note, 'The Tech writer found a problem in the code.'));
  }
  const resume = planTechWriter(facts, 'The user sent the card back to the Tech writer.');
  return impossible(noOneChangesCode('The Tech writer found a problem in the code'), resume);
}

function fixFailedQa({ facts }: Situation): Step | null {
  if (skipsQa(facts)) return null;
  const product = resultToFix(facts, 'qa', 'engineer');
  const criteria = product && failedCriteria(product.handoff);
  if (criteria !== null)
    return run(planEngineer(facts, 'card', qaFailedNote('engineer', criteria), 'The product failed QA.'));
  const docs = resultToFix(facts, 'qa', 'tech-writer');
  return docs !== null && failedDocs(docs.handoff) !== null ? startTechWriter(facts, 'The docs failed QA.') : null;
}

function fixBlockingCheck({ facts }: Situation): Step | null {
  const fixer = isDocsOnly(facts) ? 'tech-writer' : 'engineer';
  const check = resultToFix(facts, 'check', fixer);
  const findings = check && blockingFindings(check.handoff);
  if (findings === null) return null;
  const note = cardFindingsNote('check', fixer, findings);
  const reason = 'The Check is blocking.';
  return run(
    fixer === 'engineer' ? planEngineer(facts, 'card', note, reason) : planSession(facts, fixer, note, reason),
  );
}

function writeDocs({ facts }: Situation): Step | null {
  const docs = lastOf(facts.handoffs, 'tech-writer', 'card');
  if (docs === null) {
    const reason = isDocsOnly(facts) ? 'This Chore changes only docs.' : 'Every task is built and reviewed.';
    return startTechWriter(facts, reason);
  }
  return areDocsOutdated(facts, docs) ? startTechWriter(facts, 'The code changed after the docs were written.') : null;
}

function startTechWriter(facts: CardFacts, reason: string): Step {
  return run(planTechWriter(facts, reason));
}

function planTechWriter(facts: CardFacts, reason: string): SessionPlan {
  return planSession(facts, 'tech-writer', techWriterNote(facts), reason);
}

function testProduct(situation: Situation): Step | null {
  const { facts } = situation;
  if (skipsQa(facts)) return null;
  const qa = lastOf(facts.handoffs, 'qa', 'card');
  if (qa === null) return startQa(situation, 'The product has not been tested yet.');
  return hasWorkedSince(facts.handoffs, qa, ['engineer', 'tech-writer'])
    ? startQa(situation, 'The branch changed after the last QA.')
    : null;
}

export function lacksQaFile(facts: CardFacts): boolean {
  return !skipsQa(facts) && facts.qaFile === 'missing';
}

function skipsQa(facts: CardFacts): boolean {
  return facts.type === 'spike' || isDocsOnly(facts) || typeof facts.qaFile === 'object';
}

function startQa({ facts, baseMerged }: Situation, reason: string): Step {
  if (lacksQaFile(facts)) return impossible(NO_QA_FILE);
  if (!baseMerged) return { kind: 'merge-base' };
  const lastQa = lastOf(facts.handoffs, 'qa', 'card');
  return run(planSession(facts, 'qa', ownQaNote(lastQa?.handoff), reason));
}

function checkCard({ facts }: Situation): Step | null {
  const check = lastOf(facts.handoffs, 'check', 'card');
  if (check !== null && !hasWorkedSince(facts.handoffs, check, ['engineer', 'tech-writer', 'qa'])) return null;
  const reason = check === null ? 'The branch has not been checked yet.' : 'The branch changed after the last Check.';
  return run(planSession(facts, 'check', ownFindingsNote('check', check?.handoff), reason));
}

function roundText({ handoff: { task, round } }: PlacedHandoff): string {
  return aboutText({ role: null, task, round });
}

function run(plan: SessionPlan): Step {
  return { kind: 'run', plan };
}

function impossible(obstacle: Obstacle, resume: SessionPlan | null = null): Step {
  return { kind: 'impossible', resume, ...obstacle };
}

function noStartCommit(task: TaskRef): Obstacle {
  const work = taskText(task);
  return {
    reason: `There is no start commit for ${work}, so its changes cannot be reviewed.`,
    options: [
      `undo the Engineer's commits for ${work} and delete the Engineer's handoffs for it on the card's branch, then move the card to Ready`,
    ],
  };
}
