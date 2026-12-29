import { COLUMN } from '../../../workflow.ts';
import { sizeInWords } from '../context-size.ts';
import { asPlainText, fencedText } from '../markdown.ts';
import { askerInWords, atLineStart, partyInWords, roleAtWork, workerInWords } from '../parties.ts';
import { SPLIT } from '../roles/tech-lead.ts';
import { MOST_POINTS } from '../split.ts';
import { cutTo, cutToEnd, type NeedsYou } from '../ticket/needs-you.ts';
import type { DoneHandoff, FailedHow, FailedTry, Handoff, SettledResult } from '../types.ts';
import type { RoleStep, Step } from './next-step.ts';
import type { OpenQuestion } from './questions.ts';
import type { Tried } from './step-notes.ts';
import { WAY_ON, wayOnOptions, type Stop, type WayOn, type Wording } from './ways-on.ts';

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
const TREE_TYPES = new Map([
  ['epic', 'an Epic'],
  ['initiative', 'an Initiative'],
]);
const LATER_TYPES = new Map([
  ['bug', 'a Bug'],
  ['chore', 'a Chore'],
  ['improvement', 'an Improvement'],
  ['spike', 'a Spike'],
]);
const FULL_BEFORE_SPLIT =
  "A session's memory was full before on this task, or on the task it was split from. The Engineer has made no commit since this round began, or since its memory was last full in it.";
const GO_ON_WITH_LESS = 'Your answer can say how to do it with less, or that it goes on as it is.';
const MAKE_IT_SMALLER = 'Your answer can say how to make it smaller, or that it goes on as it is.';
const BUILD_IT_YOURSELF = 'build it yourself with /temper:work';
// The clone's hooks are off, as a role can write them.
const GIT_WITHOUT_HOOKS = 'git -c core.hooksPath=/dev/null';
const GIT_WITH_GH_LOGIN = `${GIT_WITHOUT_HOOKS} -c credential.helper='!gh auth git-credential'`;
const ROLES_CAN_WRITE_HOOKS = 'as a role can write git hooks there';
// On GitHub, HEAD is the main branch, whatever its name. From the merge base, so that what main has changed in
// .scratch/ since then does not conflict.
const SCRATCH_AS_ON_MAIN =
  'git fetch origin HEAD && git restore --source=$(git merge-base HEAD FETCH_HEAD) --staged --worktree :/.scratch';
// A new card gets a branch and a folder of its own, so what this one has is left alone.
const NEW_CARD = `make a new card with the same type and description, and move that one to ${COLUMN.ready}`;
const START_AGAIN = `start again: ${NEW_CARD}. This card's branch keeps its commits`;
const FOLLOWED_AGAIN = `move the card to ${COLUMN.ready}: temper follows the pull request again`;
const CLOSE_PULL_REQUEST = `close the pull request, and temper moves the card to ${COLUMN.backlog}`;

type WentWrong = { stop: Stop; happened: string };
type BoardCard = { type: string | null; isAlone: boolean; column: string };

export function stopAfter(step: RoleStep, result: SettledResult, errorText: string, branch: string): NeedsYou | null {
  const wrong = whatWentWrong(whoStopped(step), result, errorText);
  if (wrong === null) return null;
  const { stop, happened } = wrong;
  return goesOn(stop, happened, partyInWords(step.role), branch);
}

function goesOn(stop: Stop, happened: string, who: string, branch: string, wording?: Wording): NeedsYou {
  const wayOn = WAY_ON[stop];
  return { happened, wayOn, options: endingWith(finishYourself(branch), wayOnOptions(wayOn, who, wording)) };
}

function endingWith(last: string, options: string[]): NeedsYou['options'] {
  const [first, ...rest] = [...options, last];
  return [first, ...rest];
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
  const [first, ...others] = wayOnOptions(WAY_ON.question, asker, {
    withoutAnswer: 'decides itself, or asks again',
  });
  return {
    happened: whyUser === null ? asked : `${asked}\nThis was for ${partyInWords(to)}, but ${whyUser}.`,
    questions,
    wayOn: WAY_ON.question,
    options: [first, ...others],
  };
}

// `tried` is cut to size here, so it must be redacted already.
export function whatWasTried({ what, tried }: Extract<Step, { kind: 'ask-user' }>, branch: string): NeedsYou {
  const longest = Math.floor(LONGEST_TRIES / Math.max(tried.length, USUAL_TRIES));
  const happened = withDetails(what, [tried.map((one) => tryInShort(one, longest)).join('\n\n')]);
  return goesOn('fixFailedAfterDecision', happened, 'the team', branch);
}

function tryInShort({ text, log }: Tried, longest: number): string {
  if (log === null) return cutTo(longest, text);
  const what = cutTo(Math.floor(longest / 2), text);
  return `${what}\n${cutToEnd(longest - what.length, log)}`;
}

export function stopped(happened: string, branch: string, wording?: Wording): NeedsYou {
  return goesOn('toPutRight', happened, 'temper', branch, wording);
}

// For a card whose place temper has not kept, or will not keep.
export function leftToUser(happened: string, branch: string): NeedsYou {
  return { happened, wayOn: WAY_ON.placeLost, options: [finishFrom(`the branch ${branch}`), START_AGAIN] };
}

export function stoppedUntilMainIsRight(happened: string, branch: string): NeedsYou {
  return goesOn('redOnMain', happened, 'temper', branch, { beforeReady: 'put the gate right on main first' });
}

export function stoppedUntilBranchIsBack(happened: string, branch: string): NeedsYou {
  const beforeReady = `restore the branch ${branch} on GitHub first, with the button on its pull request`;
  return goesOn('branchGone', happened, 'temper', branch, { beforeReady });
}

export function notAllOnGithub(tip: string, branch: string): NeedsYou {
  const happened = `temper could not land the card: the team's last commit ${tip} is not in the branch ${branch} on GitHub.`;
  return stopped(happened, branch, { beforeReady: 'push that commit, if you still have it' });
}

export function notStarted(happened: string): NeedsYou {
  return {
    happened,
    wayOn: WAY_ON.notStarted,
    options: [`put that right, then move the card to ${COLUMN.ready}`, BUILD_IT_YOURSELF],
  };
}

export function worktreeFolderTaken(folder: string): NeedsYou {
  return {
    happened: `temper did not make the card's worktree, as \`${folder}\` is already there. It may hold work, so leave it.`,
    wayOn: WAY_ON.folderTaken,
    options: [`${NEW_CARD}: it gets a folder of its own`, BUILD_IT_YOURSELF],
  };
}

export function pullRequestStopped(happened: string, branch: string): NeedsYou {
  return {
    happened,
    wayOn: WAY_ON.pullRequest,
    options: [`fix it on the branch ${branch} and push it, then ${FOLLOWED_AGAIN}`, CLOSE_PULL_REQUEST],
  };
}

export function pullRequestStoppedUntilMainIsRight(happened: string): NeedsYou {
  return {
    happened,
    wayOn: WAY_ON.pullRequest,
    options: [
      `put it right on main first, then move the card to ${COLUMN.ready}: temper merges main into the branch and follows the pull request again`,
      CLOSE_PULL_REQUEST,
    ],
  };
}

export function othersPushed(happened: string, branch: string, worktree: string | null, toPutRight?: string): NeedsYou {
  const keepBoth = keepEverybodysCommits(branch, worktree);
  const beforeReady = toPutRight === undefined ? keepBoth : `${toPutRight}. Then ${keepBoth}`;
  const finish = `keep both in the same way, then ${finishYourself(branch)}`;
  return {
    happened,
    wayOn: WAY_ON.othersPushed,
    options: endingWith(finish, wayOnOptions(WAY_ON.othersPushed, 'temper', { beforeReady })),
  };
}

// For a stop that the user can answer, when others have pushed as well.
export function keepBothFirst(needs: NeedsYou, branch: string, worktree: string | null): NeedsYou {
  const first = `first, whatever you then choose, ${keepEverybodysCommits(branch, worktree)}`;
  return { ...needs, options: [first, ...needs.options] };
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

export function othersPushedAndLeftToUser(happened: string, branch: string, worktree: string | null): NeedsYou {
  return {
    happened,
    wayOn: WAY_ON.placeLost,
    options: [`${keepEverybodysCommits(branch, worktree)}, then ${finishFrom(`the branch ${branch}`)}`],
  };
}

export function halfBuiltNotFollowed(happened: string, branch: string): NeedsYou {
  return { ...stopped(happened, branch), also: ["temper's clone may hold newer commits than GitHub."] };
}

export function pullRequestNotFollowed(happened: string): NeedsYou {
  return { happened, wayOn: WAY_ON.pullRequest, options: [`put that right, then ${FOLLOWED_AGAIN}`] };
}

// `whyNot`: why temper could not go on with a card that the team built. Null when there is nothing to add.
export function notGivenToTeam(happened: string, whyNot: string | null): string {
  return whyNot === null ? happened : `${happened}\ntemper could not give it to the team: ${whyNot}`;
}

export function whyNotBuildable(card: BoardCard): NeedsYou | null {
  return typeProblem(card) ?? columnProblem(card.column);
}

function typeProblem({ type, isAlone }: BoardCard): NeedsYou | null {
  const treeType = TREE_TYPES.get(type ?? '');
  if (treeType !== undefined) return notYet(treeType, 'TEMPER-110');
  if (!isAlone) return notYet('part of an Epic or an Initiative', 'TEMPER-110');
  if (type === 'story') return null;
  const laterType = LATER_TYPES.get(type ?? '');
  return laterType === undefined ? withoutKnownType(type) : notYet(laterType, 'TEMPER-129');
}

export function withoutKnownType(type: string | null): NeedsYou {
  return {
    happened: type === null ? 'This card has no type label.' : `temper does not know the type label type:${type}.`,
    wayOn: WAY_ON.notBuildable,
    options: [
      `give the card the label type:story, if it is a Story, then move it to ${COLUMN.ready}`,
      BUILD_IT_YOURSELF,
    ],
  };
}

function columnProblem(column: string): NeedsYou | null {
  if (column === COLUMN.ready) return null;
  return {
    happened: `This card is in ${column}, and temper builds only cards in ${COLUMN.ready}.`,
    wayOn: WAY_ON.notBuildable,
    options: [`move the card to ${COLUMN.ready}`, BUILD_IT_YOURSELF],
  };
}

function keepEverybodysCommits(branch: string, worktree: string | null): string {
  const folder =
    worktree === null
      ? `a worktree of ${branch} that you make in temper's clone`
      : `the card's worktree \`${worktree}\``;
  return (
    `keep both: on the watcher's machine, as the watcher's user, in ${folder}, ` +
    `run \`${GIT_WITH_GH_LOGIN} pull --no-rebase origin ${branch}\`, ` +
    `then \`${GIT_WITH_GH_LOGIN} push origin ${branch}\` ` +
    `(if the pull conflicts, first commit the merge with \`${GIT_WITHOUT_HOOKS} commit\`)`
  );
}

function finishYourself(branch: string): string {
  return `finish it yourself from the branch ${branch} in your own clone, or ${NEW_CARD}. temper's README says how.`;
}

function finishFrom(branch: string): string {
  return [
    `finish it yourself from ${branch}, in your own clone and not on the watcher's machine, ${ROLES_CAN_WRITE_HOOKS}`,
    `If \`.scratch/\` on the branch still has temper's notes, put it back as it is on main: run \`${SCRATCH_AS_ON_MAIN}\`, then commit and push`,
    `If the pull request is a draft, mark it ready. Then merge it`,
    `Leave the card in ${COLUMN.blocked}: it moves to ${COLUMN.done} when you merge`,
    `If there is no open pull request, open one, and move the card to ${COLUMN.done} once it is merged`,
  ].join('. ');
}

function onTempersBoard(ticket: string): string {
  return `${ticket} is done (a card on temper's own board)`;
}

function notYet(what: string, ticket: string): NeedsYou {
  return {
    happened: `This card is ${what}, and temper cannot build that until ${onTempersBoard(ticket)}.`,
    wayOn: WAY_ON.notBuildable,
    options: [
      BUILD_IT_YOURSELF,
      `leave it in ${COLUMN.blocked} until ${ticket} is done, then move it to ${COLUMN.ready}`,
    ],
  };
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
