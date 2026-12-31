import { COLUMN } from '../../../workflow.ts';
import { sizeInWords } from '../context-size.ts';
import { asPlainText, fencedText } from '../markdown.ts';
import { askerInWords, atLineStart, partyInWords, roleAtWork, workerInWords } from '../parties.ts';
import { asCell, DOCS_ROW, failuresIn, nameOfTest, type Run, type TestResult } from '../project/run-table.ts';
import { SPLIT } from '../roles/tech-lead.ts';
import { MOST_POINTS } from '../split.ts';
import { CANNOT_TELL } from '../ticket/built-so-far.ts';
import { cutTo, cutToEnd, type NeedsYou } from '../ticket/needs-you.ts';
import type { DoneHandoff, FailedHow, FailedTry, Handoff, SettledResult } from '../types.ts';
import {
  afterSteps,
  answerChoices,
  BUILD_IT_YOURSELF,
  buildFromReady,
  CLOSE_PULL_REQUEST,
  CODE_NEEDED_CHOICES,
  failedTestsChoices,
  FINISH_YOURSELF,
  finishFrom,
  finishYourself,
  fixOnBranch,
  FOLLOW_AGAIN,
  FOR_LATER,
  FROM_NEW_CARD,
  GIT_WITHOUT_HOOKS,
  goOnWithProject,
  keepBothChoices,
  keepBothSteps,
  putRightOn,
  putTestsRight,
  readyChoices,
  rootCauseChoices,
  ROLES_CAN_WRITE_HOOKS,
  START_AGAIN,
  withBothKept,
} from './choices.ts';
import type { OpenQuestion } from './questions.ts';
import type { RoleStep } from './role-step.ts';
import type { AskUser, Tried } from './step-notes.ts';
import { WAY_ON, type Stop, type WayOn } from './ways-on.ts';

// Two of these fit in what NEEDS YOU says has happened.
const LONGEST_REASON = 3_000;
// The reason of a refused report says by itself what was wrong.
const HOW_IT_FAILED: Record<FailedHow, string> = {
  refused: '',
  crashed: 'it crashed: ',
  stuck: 'it was stuck: ',
  'not-started': 'it could not be started: ',
};
// All tries together. A loop tries five things, and one more each time the user moves the card to Ready.
const LONGEST_TRIES = 6_250;
const USUAL_TRIES = 5;
const LONGEST_QUESTION = 6_000;
const FULL_BEFORE_SPLIT =
  "A session's memory was full before on this task, or on the task it was split from. The Engineer has made no commit since this round began, or since its memory was last full in it.";
const GO_ON_WITH_LESS = 'Your answer can say how to do it with less, or that it goes on as it is.';
const MAKE_IT_SMALLER = 'Your answer can say how to make it smaller, or that it goes on as it is.';

type WentWrong = { stop: Stop; happened: string };

export function stopAfter(step: RoleStep, result: SettledResult, errorText: string, branch: string): NeedsYou | null {
  const wrong = whatWentWrong(whoStopped(step), result, errorText);
  if (wrong === null) return null;
  const { stop, happened } = wrong;
  return goesOn(stop, happened, partyInWords(step.role), branch);
}

// `first`: what the user does before the card goes on from Ready.
function goesOn(stop: Stop, happened: string, who: string, branch: string, first?: readonly string[]): NeedsYou {
  const wayOn = WAY_ON[stop];
  const choices = wayOn === 'answer' ? answerChoices(who) : readyChoices(who, first);
  return { happened, wayOn, choices: [...choices, finishYourself(branch), START_AGAIN] };
}

// The last try decides what brings the card on: an answer can help a role whose report was refused.
export function failedTwice(step: RoleStep, tries: readonly FailedTry[], branch: string): NeedsYou {
  const reasons = tries.map(
    ({ how, why }, index) => `try ${index + 1}: ${HOW_IT_FAILED[how]}${cutTo(LONGEST_REASON, why)}`,
  );
  const happened = withDetails(
    `${whoStopped(step)} had two tries, and neither gave a report that temper can accept`,
    reasons,
  );
  const stop = tries.at(-1)?.how === 'refused' ? 'refusedAtLast' : 'brokeOffAtLast';
  return goesOn(stop, happened, partyInWords(step.role), branch);
}

export function memoryFullAgain(step: RoleStep, tokens: number | null, branch: string): NeedsYou {
  const size = sizeInWords(tokens);
  const filled =
    step.role === 'engineer' && step.isFromSplit
      ? `filled its memory, at ${size}. ${FULL_BEFORE_SPLIT}`
      : `filled its memory again, at ${size}. Since the time before it has made no new commit and changed no file.`;
  const happened = `${whoStopped(step)} ${filled}\n${GO_ON_WITH_LESS}`;
  return goesOn('memoryFull', happened, partyInWords(step.role), branch);
}

// Both are changed to fit the card here, so they must be redacted already. `piece` is null for the whole card.
export function questionForUser({ handoff, whyUser }: OpenQuestion, piece: string | null): NeedsYou {
  const { role, task, to, questions } = handoff;
  const asker = partyInWords(role);
  const about = piece === null ? '' : `, at work on ${asPlainText(piece)},`;
  const asked = withDetails(`${atLineStart(workerInWords({ role, task }))}${about} asks you`, [
    cutTo(LONGEST_QUESTION, questions.join('\n')),
  ]);
  return {
    happened: whyUser === null ? asked : `${asked}\nThis was for ${partyInWords(to)}, but ${whyUser}.`,
    questions,
    wayOn: WAY_ON.question,
    // An Investigator may ask the user only while it looks for the root cause.
    choices: role === 'investigator' ? rootCauseChoices(asker) : answerChoices(asker, 'decides itself, or asks again'),
  };
}

// `tried` is cut to size here, so it must be redacted already.
export function whatWasTried({ what, tried, needsCode }: AskUser, branch: string): NeedsYou {
  const longest = Math.floor(LONGEST_TRIES / Math.max(tried.length, USUAL_TRIES));
  const happened = withDetails(what, [tried.map((one) => tryInShort(one, longest)).join('\n\n')]);
  if (needsCode) return { happened, wayOn: WAY_ON.fixFailedAfterDecision, choices: CODE_NEEDED_CHOICES };
  return goesOn('fixFailedAfterDecision', happened, 'the team', branch);
}

function tryInShort({ text, log }: Tried, longest: number): string {
  if (log === null) return cutTo(longest, text);
  const what = cutTo(Math.floor(longest / 2), text);
  return `${what}\n${cutToEnd(longest - what.length, log)}`;
}

export function stopped(happened: string, branch: string, first?: readonly string[]): NeedsYou {
  return goesOn('toPutRight', happened, 'temper', branch, first);
}

// For a card whose place temper has not kept, or will not keep.
export function leftToUser(happened: string, branch: string, projectBranch: string | null): NeedsYou {
  const choices = [finishFrom(branch, projectBranch), START_AGAIN] as const;
  return { happened, wayOn: WAY_ON.placeLost, built: CANNOT_TELL, choices };
}

export function stoppedUntilBaseIsRight(happened: string, branch: string, base: string): NeedsYou {
  return goesOn('redOnBase', happened, 'temper', branch, [`Put the gate right on ${base}`]);
}

export function stoppedUntilBranchIsBack(happened: string, branch: string): NeedsYou {
  const restoreIt = `Restore the branch ${branch} on GitHub, with the button on its pull request`;
  return goesOn('branchGone', happened, 'temper', branch, [restoreIt]);
}

export function notAllOnGithub(tip: string, branch: string): NeedsYou {
  const happened = `temper could not land the card: the team's last commit ${tip} is not in the branch ${branch} on GitHub.`;
  return stopped(happened, branch, ['Push that commit, if you still have it']);
}

export function notStarted(happened: string): NeedsYou {
  return {
    happened,
    wayOn: WAY_ON.notStarted,
    choices: [buildFromReady(['Put that right']), BUILD_IT_YOURSELF],
  };
}

// For a run without a pull request, of which only its own computer had the branch.
export function runStartsAgain(): NeedsYou {
  return {
    happened:
      'temper no longer has its unfinished work on this card, which was only on the computer it ran on. ' +
      'It starts again from the beginning, and reads your answers on this card.',
    wayOn: WAY_ON.notStarted,
    choices: [buildFromReady([])],
  };
}

// Its branch was never on GitHub, and a new card would lack the tickets below this one.
const NOT_FOR_ONE_ROLE_RUN: readonly string[] = [
  FINISH_YOURSELF,
  START_AGAIN.want,
  FROM_NEW_CARD.want,
  BUILD_IT_YOURSELF.want,
];

// For a run without a pull request.
export function withoutBranchChoices(needs: NeedsYou): NeedsYou {
  const [first, ...others] = needs.choices.filter(({ want }) => !NOT_FOR_ONE_ROLE_RUN.includes(want));
  return { ...needs, choices: first === undefined ? [buildFromReady(['Put that right'])] : [first, ...others] };
}

export function worktreeFolderTaken(folder: string): NeedsYou {
  return {
    happened: `temper did not make the card's worktree, as \`${folder}\` is already there. It may hold work, so leave it.`,
    wayOn: WAY_ON.folderTaken,
    choices: [FROM_NEW_CARD, BUILD_IT_YOURSELF],
  };
}

export function pullRequestStopped(happened: string, branch: string): NeedsYou {
  return {
    happened,
    wayOn: WAY_ON.pullRequest,
    choices: [fixOnBranch(branch), CLOSE_PULL_REQUEST],
  };
}

export function pullRequestStoppedUntilBaseIsRight(happened: string, base: string): NeedsYou {
  return {
    happened,
    wayOn: WAY_ON.pullRequest,
    choices: [putRightOn(base), CLOSE_PULL_REQUEST],
  };
}

export function othersPushed(happened: string, branch: string, worktree: string | null, toPutRight?: string): NeedsYou {
  const first = toPutRight === undefined ? [] : [atLineStart(toPutRight)];
  return { happened, wayOn: WAY_ON.othersPushed, choices: keepBothChoices(branch, worktree, first) };
}

// For a stop that the user can answer, when others have pushed as well.
export function keepBothFirst(needs: NeedsYou, branch: string, worktree: string | null): NeedsYou {
  return { ...needs, choices: withBothKept(needs.choices, branch, worktree) };
}

// The files come last, as a long text is cut at its end.
export function filesNotCommitted(files: readonly string[], worktree: string, wayOn: WayOn): string {
  const names = files.join(', ');
  if (wayOn === 'none') return `These files in \`${worktree}\` are not committed: ${names}.`;
  return `${cleanUpFirst('these files', worktree, wayOn)} The files: ${names}.`;
}

export function filesNotRead(why: string, worktree: string, wayOn: WayOn): string {
  if (wayOn === 'none') return `temper could not read which files in \`${worktree}\` are changed: ${why}.`;
  return `${cleanUpFirst('any changed files', worktree, wayOn)} temper could not read which files are changed: ${why}.`;
}

const BRINGS_IT_ON: Record<Exclude<WayOn, 'none'>, string> = {
  answer: `answer or move the card to ${COLUMN.ready}`,
  ready: `move the card to ${COLUMN.ready}`,
  'sub-ticket': 'move a sub-ticket',
};

function cleanUpFirst(files: string, worktree: string, wayOn: Exclude<WayOn, 'none'>): string {
  return (
    `Before you ${BRINGS_IT_ON[wayOn]}, commit ${files} in \`${worktree}\` or move them out of there, ` +
    `as temper goes on only from a clean worktree. Commit with \`${GIT_WITHOUT_HOOKS} commit\`, ` +
    `${ROLES_CAN_WRITE_HOOKS}.`
  );
}

export function othersPushedAndLeftToUser(
  happened: string,
  branch: string,
  worktree: string | null,
  projectBranch: string | null,
): NeedsYou {
  return {
    happened,
    wayOn: WAY_ON.placeLost,
    choices: [afterSteps(keepBothSteps(branch, worktree), finishFrom(branch, projectBranch))],
  };
}

export function halfBuiltNotFollowed(happened: string, branch: string): NeedsYou {
  return { ...stopped(happened, branch), also: ["temper's clone may hold newer commits than GitHub."] };
}

export function pullRequestNotFollowed(happened: string): NeedsYou {
  return {
    happened,
    wayOn: WAY_ON.pullRequest,
    choices: [FOLLOW_AGAIN],
  };
}

export function projectCannotGoOn(happened: string, toPutRight: string): NeedsYou {
  return {
    happened,
    wayOn: WAY_ON.pullRequest,
    choices: [goOnWithProject(toPutRight), FOR_LATER],
  };
}

// For a run of a QA card, which must be redacted already, as its texts are cut to size here.
export function testsFailed(run: Run, projectBranch: string): NeedsYou {
  const failures = failuresIn(run);
  const countTests = (rows: readonly TestResult[]): number => rows.filter(({ id }) => id !== DOCS_ROW).length;
  const failedTests = countTests(failures);
  const what = [
    ...(failedTests > 0 ? [`${failedTests} of ${countTests(run.tests)} tests did not pass`] : []),
    ...(failures.length > failedTests ? ['the docs are wrong'] : []),
  ].join(', and ');
  return {
    happened: withDetails(`Run ${run.n} failed: ${what}`, failures.map(failureInWords)),
    wayOn: WAY_ON.toPutRight,
    choices: failedTestsChoices(projectBranch),
  };
}

function failureInWords(test: TestResult): string {
  const name = asCell(nameOfTest(test));
  if (test.failedAt === null) return `${name}: ${asCell(test.saw)}`;
  return `${name}: failed at ${test.failedAt}. Expected: ${asCell(test.expected)}. Saw: ${asCell(test.saw)}`;
}

// `card`: the finished link of the card that has these tests.
export function testsUnreadable(card: string, why: string): NeedsYou {
  return {
    happened: withDetails(`temper cannot read the tests on ${card}`, [why]),
    wayOn: WAY_ON.toPutRight,
    choices: [putTestsRight(card)],
  };
}

// `whyNot`: why temper could not go on with a card that the team built. Null when there is nothing to add.
export function notGivenToTeam(happened: string, whyNot: string | null): string {
  return whyNot === null ? happened : `${happened}\ntemper could not give it to the team: ${whyNot}`;
}

function whoStopped(step: RoleStep): string {
  const who = roleAtWork(step);
  return step.note?.reason === 'question' ? `${who}, who was answering ${askerInWords(step.note)},` : who;
}

function whatWentWrong(who: string, result: SettledResult, errorText: string): WentWrong | null {
  switch (result.kind) {
    case 'accepted':
      return problemReported(who, result.handoff);
    case 'broken-tool':
      return {
        stop: 'brokenTool',
        happened: withDetails(`${who} ended, but temper could not check its report`, [result.reason]),
      };
    case 'died':
      return { stop: 'died', happened: howItDied(who, errorText) };
  }
}

function howItDied(who: string, errorText: string): string {
  return errorText === ''
    ? `${who} stopped before it was done, and gave no error.`
    : withDetails(`${who} stopped before it was done`, [errorText]);
}

function problemReported(who: string, handoff: Handoff): WentWrong | null {
  switch (handoff.kind) {
    case 'question':
      return null;
    case 'stuck':
      return {
        stop: 'stuck',
        happened: withDetails(`${who} got stuck. This is the command that failed, and its error`, [
          `command: ${handoff.command}`,
          'error:',
          handoff.error,
        ]),
      };
    case 'done':
      return tooManyPoints(who, handoff);
  }
}

function tooManyPoints(who: string, { role, fields, summary }: DoneHandoff): WentWrong | null {
  if (role !== 'tech-lead' || fields.points === undefined || Number(fields.points) <= MOST_POINTS) return null;
  if (fields[SPLIT.key] !== undefined) return null;
  const sized = `sized the piece that is built now at ${String(fields.points)} points, and temper builds ${MOST_POINTS} at most`;
  const why = withDetails(`${who} ${sized}. The card is split already, and temper splits a card once`, [summary]);
  return { stop: 'tooManyPoints', happened: `${why}\n${MAKE_IT_SMALLER}` };
}

export function withDetails(what: string, details: readonly string[]): string {
  return `${what}:\n${fencedText(details.join('\n'))}`;
}
