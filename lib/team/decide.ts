// The Flow lead's decisions: card facts, counters and one event in; the actions to take and the new
// counters out. Pure and total: anything without a rule blocks the card with the reason, never a
// silent wait. Inputs are never mutated.
import { containerSessionEnded, look, quiet, sessionEnded } from './decide-session.ts';
import {
  actOnNext,
  ANSWER,
  ask,
  block,
  bugOnce,
  fromStep,
  leadAgain,
  nextRound,
  PARK,
  qaStart,
  RETRY,
  routeTrouble,
  start,
  stay,
  track,
  WAIT,
} from './decide-steps.ts';
import { resetOnAnswer } from './escalate.ts';
import { engineerTier } from './models.ts';
import { CARD_TASK, nextStep } from './pipeline.ts';
import { qaDue } from './qa-levels.ts';
import type { Action, BlockQuestion, CardFacts, Counters, Decision, Event, TeamSettings } from './types.ts';
import { LABEL } from '../workflow.ts';

type Of<K extends Event['kind']> = Extract<Event, { kind: K }>;
type Handler<K extends Event['kind']> = (f: CardFacts, c: Counters, e: Of<K>, s: TeamSettings) => Decision;

const QA_FILE = '.claude/skills/qa/SKILL.md';

// The changes asked for on the PR that no round or Bug has taken up yet.
const unhandledReviews = (facts: CardFacts, counters: Counters) =>
  (facts.prChangesRequested ?? []).filter((x) => !counters.handledReviews.includes(x.id));

const noRule = (facts: CardFacts, counters: Counters, what: string) =>
  stay(counters, block(ask(`decide has no rule for ${what} in ${facts.column}`, [RETRY, ANSWER, PARK], RETRY)));

function claimed(facts: CardFacts, counters: Counters): Decision {
  if (!facts.qaFileOnMain && !facts.qaFileFrom) {
    const q = ask(
      `path A: the QA file ${QA_FILE} is missing on main, so no card can be checked`,
      ['add it with /temper:setup', 'name the card that creates it'],
      'add it with /temper:setup',
    );
    return stay(counters, block(q));
  }
  if (facts.dependsOnBlocked) return stay(counters, WAIT);
  return actOnNext(facts, counters);
}

// Changes requested on the pull request become a card-level engineer round. A review's ids are
// handled only once its round starts, so a start the cost limit blocks keeps them for later. The
// round takes ready-to-land off, so the card-level review, QA and check run again before Ops.
function tick(facts: CardFacts, counters: Counters): Decision {
  const asked = unhandledReviews(facts, counters);
  if (!asked.length) return stay(counters, WAIT);
  const round = nextRound(facts, 'card', 'engineer');
  const tier = engineerTier(CARD_TASK, round);
  const s = { role: 'engineer' as const, task: 'card' as const, round, tier, reason: 'changes requested on the PR' };
  const actions = start(facts, { ...s, note: asked.map((x) => x.text).join('\n') });
  if (!actions.some((a) => a.kind === 'start')) return stay(counters, ...actions);
  const handledReviews = [...counters.handledReviews, ...new Set(asked.map((x) => x.id))];
  return unlanded(facts, stay({ ...counters, handledReviews }, ...actions));
}

// The answer resets the caps and goes to the top role: the tech lead if it saw the problem.
function answered(facts: CardFacts, counters: Counters, e: Of<'answer'>): Decision {
  const c = resetOnAnswer(counters);
  const step = nextStep(facts);
  // An answered spike is finished: it lands, and the cards that wait on it go on.
  if (step.kind === 'spike-answer')
    return stay(c, { kind: 'comment', text: `Spike answered: ${e.text}` }, { kind: 'ready-to-land' });
  if (counters.trail.includes('tech-lead') || step.kind === 'size-question')
    return stay(c, ...leadAgain(facts, e.text, 'the user answered'));
  return stay(c, ...fromStep(facts, step, e.text));
}

// QA L2 and L3 test what will merge: every start of theirs merges the project branch's tip into the worktree first.
function landed(facts: CardFacts, counters: Counters, e: Of<'landed'>): Decision {
  const level = qaDue(e);
  if (level === null) return stay(counters, WAIT);
  return stay(
    counters,
    ...qaStart(facts, level, `QA level ${level} on the landed ${level === 3 ? 'initiative' : 'epic'}`),
  );
}

// A card sent back to a fix round is no longer ready to land.
const unlanded = (facts: CardFacts, d: Decision): Decision =>
  facts.labels.includes(LABEL.readyToLand)
    ? { ...d, actions: [{ kind: 'unlabel', name: LABEL.readyToLand }, ...d.actions] }
    : d;

// Trouble on the card is Path B: an engineer fix round with the note, then up.
const cardTrouble = (facts: CardFacts, counters: Counters, note: string) =>
  routeTrouble(facts, counters, { path: 'B', task: 'card', from: 'engineer' }, note);

// The base conflicts with the card's branch, before QA or on its PR: the Engineer's `Conflict:` round merges it in.
const conflict = (facts: CardFacts, counters: Counters) =>
  unlanded(facts, cardTrouble(facts, counters, `Conflict: merging ${facts.base} into the branch conflicts`));

// A land the gates or git refused: the fix round gets the reason.
const landFailed = (facts: CardFacts, counters: Counters, e: Of<'land-failed'>) =>
  cardTrouble(facts, counters, `the land failed: ${e.reason}`);

// A red CI on the card's own PR, with the failed log; the card lands again once it is fixed.
const ciRed = (facts: CardFacts, counters: Counters, e: Of<'ci-red'>) =>
  unlanded(facts, cardTrouble(facts, counters, `the PR's CI is red:\n${e.log}`));

const HANDLERS: { [K in Event['kind']]: Handler<K> } = {
  claimed,
  tick,
  'session-ended': sessionEnded,
  quiet: (f, c, e, s) => quiet(f, c, e.minutes, s),
  look: (_f, c, e, s) => look(c, e.verdict, s),
  flag: (f, c, _e, s) => quiet(f, c, s.quietMinutes, s),
  answer: answered,
  resumed: (f, c) => actOnNext(f, c),
  landed,
  'landing-conflict': conflict,
  'land-failed': landFailed,
  'ci-red': ciRed,
  'main-conflict': (f, c) => noRule(f, c, 'a main conflict on a card that is no Initiative'),
  'project-ci-red': (f, c) => noRule(f, c, 'a project PR on a card that is no Initiative'),
};

// Changes asked for on the project PR: one Bug card per review, as for any failure after landing.
function projectChanges(facts: CardFacts, counters: Counters): Decision {
  const asked = unhandledReviews(facts, counters);
  if (!asked.length) return stay(counters, WAIT);
  const text = `changes requested on the project PR\n\n${asked.map((x) => x.text).join('\n\n')}`;
  const d = bugOnce(facts, counters, text);
  // Handled only once a Bug carries them: one asked while that Bug is open waits for it to close.
  if (!d.actions.some((a) => a.kind === 'bug-card')) return d;
  return { ...d, counters: { ...d.counters, handledReviews: [...counters.handledReviews, ...asked.map((x) => x.id)] } };
}

// After cards have landed, a failure on the project branch is a new Bug card that blocks the Initiative.
function afterLanding(facts: CardFacts, counters: Counters, event: Event): Decision | null {
  if (event.kind === 'main-conflict')
    return bugOnce(
      facts,
      counters,
      `merge main into the project branch\n\nconflicting files: ${event.files.join(', ')}`,
    );
  if (event.kind === 'project-ci-red') return bugOnce(facts, counters, `the project PR's CI is red\n\n${event.log}`);
  if (event.kind === 'tick' && facts.type === 'initiative') return projectChanges(facts, counters);
  return null;
}

// An Epic or Initiative never goes through the pipeline: only its landings and their QA apply.
// An answer on one reruns its QA at the level that failed.
function container(facts: CardFacts, counters: Counters, event: Event): Decision {
  if (event.kind === 'landed') return landed(facts, counters, event);
  const after = afterLanding(facts, counters, event);
  if (after) return after;
  if (event.kind === 'session-ended') return containerSessionEnded(facts, counters, event);
  if (event.kind === 'landing-conflict') {
    const text = `merging the project branch into the ${facts.type}'s worktree conflicts, so its QA can't start`;
    return stay(counters, block(ask(text, [ANSWER, RETRY], ANSWER)));
  }
  if (event.kind !== 'answer') return stay(counters, WAIT);
  // The QA that failed, or the Tech lead it went to, carries its level.
  const level = counters.current?.level;
  if (!level) return noRule(facts, counters, 'answer');
  return stay(
    resetOnAnswer(counters),
    ...qaStart(facts, level, `QA level ${level} again after the user's answer`, event.text),
  );
}

// Every open question goes in one block, where the first block stood.
function oneBlock(actions: Action[]): Action[] {
  const questions: BlockQuestion[] = actions.flatMap((a) => (a.kind === 'block' ? a.questions : []));
  if (questions.length === 0) return actions;
  const first = actions.findIndex((a) => a.kind === 'block');
  return actions.flatMap((a, i) => (a.kind !== 'block' ? [a] : i === first ? [block(...questions)] : []));
}

export function decide(facts: CardFacts, counters: Counters, event: Event, settings: TeamSettings): Decision {
  let d: Decision;
  if (facts.type === 'epic' || facts.type === 'initiative') d = container(facts, counters, event);
  else {
    const handler = HANDLERS[event.kind] as Handler<Event['kind']> | undefined;
    d = handler ? handler(facts, counters, event, settings) : noRule(facts, counters, String(event.kind));
  }
  const tracked = track(facts, d);
  return { ...tracked, actions: oneBlock(tracked.actions) };
}
