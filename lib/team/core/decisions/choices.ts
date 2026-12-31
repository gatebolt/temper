import { COLUMN, LABEL } from '../../../workflow.ts';
import { asPlainText } from '../markdown.ts';
import { ANSWER_STEP, choiceLetter, cutTo, type Choice, type Choices } from '../ticket/needs-you.ts';
import type { BuiltAs } from './history.ts';

type Steps = readonly [string, ...string[]];
// The types that docs-only does not go with.
export type ClashingType = Exclude<BuiltAs['type'], 'chore' | 'project' | 'e2e' | 'comment'>;

const READY = `Move the card to ${COLUMN.ready}`;
const THIS_CARD_READY = `Move this card to ${COLUMN.ready}`;
// The clone's hooks are off, as a role can write them.
export const GIT_WITHOUT_HOOKS = 'git -c core.hooksPath=/dev/null';
export const ROLES_CAN_WRITE_HOOKS = 'as a role can write git hooks there';
const GIT_WITH_GH_LOGIN = `${GIT_WITHOUT_HOOKS} -c credential.helper='!gh auth git-credential'`;
// On GitHub, HEAD is the main branch, whatever its name.
const MAIN_ON_GITHUB = 'HEAD';
// From the merge base, so that what the base has changed in .scratch/ since then does not conflict.
const scratchAsOn = (base: string): string =>
  `git fetch origin ${base} && git restore --source=$(git merge-base HEAD FETCH_HEAD) --staged --worktree :/.scratch`;
export const FINISH_YOURSELF = 'Finish it yourself';
const REMOVE_DOCS_ONLY = `Remove the label \`${LABEL.docsOnly}\``;
const TEAM_BUILDS_IT = 'the whole team builds it.';
const STARTS_ON_CARD = 'temper starts on the card.';
const BUILDS_NOTHING = 'temper builds nothing on this card.';
const FOLLOWED_AGAIN = 'temper follows the pull request again.';
const GOES_ON_WITH_PROJECT = 'temper goes on with the project.';
const RUNS_ALL_TESTS_AGAIN = 'temper runs all tests of this card again.';
const READS_ANSWER = 'the Tech lead reads your answer, and the team builds it once it is clear.';
const LONGEST_MEANING = 300;
const SAY_WHAT_CHANGES: Choice = { want: 'Say what should change', steps: [ANSWER_STEP], then: READS_ANSWER };
const CHANGE_NOTHING: Choice = {
  want: 'Change nothing',
  steps: [`Move this card to ${COLUMN.done}`],
  then: GOES_ON_WITH_PROJECT,
};
const PUT_CAUSE_RIGHT = ['Put the cause right, if there is something to put right'];

export const FOR_LATER: Choice = {
  want: 'Leave it for later',
  steps: [`Move this card to ${COLUMN.backlog}`],
  then: `temper does nothing with this card until you move it to ${COLUMN.ready}.`,
};
// A new card gets a branch and a folder of its own, so what this one has is left alone.
export const START_AGAIN: Choice = {
  want: 'Start again with a new card',
  steps: [
    `Make a new card with the same type and description, and with the label \`${LABEL.docsOnly}\` if this card has it`,
    `Move the new card to ${COLUMN.ready}`,
  ],
  then: "temper builds the new card from the start. This card's branch keeps its commits.",
};
export const FROM_NEW_CARD: Choice = {
  want: 'Build it from a new card',
  steps: START_AGAIN.steps,
  then: 'temper builds the new card, which gets a folder of its own.',
};
export const BUILD_IT_YOURSELF: Choice = {
  want: 'Build it yourself',
  steps: ['Run /temper:work in your own clone'],
  then: BUILDS_NOTHING,
};
export const CLOSE_PULL_REQUEST: Choice = {
  want: 'Stop this change',
  steps: ['Close the pull request on GitHub'],
  then: `temper moves the card to ${COLUMN.backlog}.`,
};

export const CODE_NEEDED_CHOICES: Choices = [
  {
    want: 'Let the whole team build it',
    steps: [REMOVE_DOCS_ONLY, ANSWER_STEP],
    then: 'the whole team builds the card with your answer, starting with the Architect.',
  },
  {
    want: 'Keep it docs-only, and say what the text should say',
    steps: [ANSWER_STEP],
    then: 'the Tech writer goes on with your answer.',
  },
  FOR_LATER,
];

export const SPIKE_CHOICES: Choices = [
  {
    want: 'Get the answer now',
    steps: ['Ask Claude in a normal session', `Move this card to ${COLUMN.done}`],
    then: BUILDS_NOTHING,
  },
  { ...waitUntil('TEMPER-154 is done'), want: 'Wait until temper can research it' },
];

export function failedTestsChoices(projectBranch: string): Choices {
  return [
    {
      want: 'Say what to do',
      steps: [ANSWER_STEP],
      then: `${RUNS_ALL_TESTS_AGAIN} A test that still fails gets a new Bug card with your answer on it.`,
    },
    {
      want: 'Change the test, as the product is right',
      steps: [
        "Put the test right under `## Journeys` on this card. One with another card's number before it stands on that card",
        THIS_CARD_READY,
      ],
      then: RUNS_ALL_TESTS_AGAIN,
    },
    {
      want: 'Fix it on the project branch',
      steps: [`Fix it on ${projectBranch}, and push it`, THIS_CARD_READY],
      then: RUNS_ALL_TESTS_AGAIN,
    },
    {
      want: 'Go on although it failed',
      steps: [`Move this card to ${COLUMN.done}`],
      then: GOES_ON_WITH_PROJECT,
    },
    FOR_LATER,
  ];
}

export function putTestsRight(card: string): Choice {
  return {
    want: 'Put it right',
    steps: [`On ${card}, put right what the lines above name`, THIS_CARD_READY],
    then: 'temper runs its tests.',
  };
}

const WITHOUT_DOCS_ONLY: Record<ClashingType, Pick<Choice, 'want' | 'then'>> = {
  bug: { want: 'Fix the code', then: 'the team finds the cause and fixes it.' },
  story: { want: 'Build something new', then: TEAM_BUILDS_IT },
  improvement: { want: 'Change the product', then: TEAM_BUILDS_IT },
};

export function clashChoices(type: ClashingType): Choices {
  return [
    { ...WITHOUT_DOCS_ONLY[type], steps: [REMOVE_DOCS_ONLY, READY] },
    {
      want: 'Change only text',
      steps: [`Replace the label \`type:${type}\` with \`type:chore\``, READY],
      then: 'the Tech writer changes the text.',
    },
  ];
}

export function putRightOn(base: string): Choice {
  const want = `Put it right on ${base}`;
  return {
    want,
    steps: [want, READY],
    then: `temper merges ${base} into the branch and follows the pull request again.`,
  };
}
export const FOLLOW_AGAIN: Choice = {
  want: 'Go on with the pull request',
  steps: ['Put that right', READY],
  then: FOLLOWED_AGAIN,
};

export function goOnWithProject(first: string): Choice {
  return { want: 'Go on with the project', steps: [first, READY], then: GOES_ON_WITH_PROJECT };
}

export function answerChoices(who: string, withoutAnswer = 'tries again'): [Choice, ...Choice[]] {
  return [
    { want: 'Answer', steps: [ANSWER_STEP], then: `${who} goes on with your answer.` },
    { want: 'Go on without an answer', steps: [READY], then: `${who} ${withoutAnswer}.` },
    FOR_LATER,
  ];
}

const CLOSE_CARD: Choice = {
  want: "Close the card, as it isn't a bug after all",
  steps: [`Move this card to ${COLUMN.done}`, 'Close its draft pull request on GitHub, if there is one'],
  then: BUILDS_NOTHING,
};

function closeCardOfTest(cardWithTest: string): Choice {
  return {
    ...afterSteps([`If the test is wrong, put it right on ${cardWithTest}`], CLOSE_CARD),
    want: 'Close the card, as the test is wrong or it is no bug after all',
    then: 'temper builds nothing on this card, and runs the tests again.',
  };
}

// `cardWithTest`: null for a bug that no test led to.
export function rootCauseChoices(asker: string, cardWithTest: string | null): [Choice, ...Choice[]] {
  return [
    { want: 'Help it find the bug', steps: [ANSWER_STEP], then: `${asker} tries again with your answer.` },
    cardWithTest === null ? CLOSE_CARD : closeCardOfTest(cardWithTest),
    FOR_LATER,
  ];
}

// `meanings`: what a comment can mean, in the order of the letters that the user answers with.
export function commentChoices(meanings: readonly string[]): Choices {
  const [first, ...others] = meanings.map(meaningChoice);
  if (first === undefined) return [SAY_WHAT_CHANGES, CHANGE_NOTHING];
  return [first, ...others, SAY_WHAT_CHANGES, CHANGE_NOTHING];
}

function meaningChoice(meaning: string, index: number): Choice {
  return {
    want: asPlainText(cutTo(LONGEST_MEANING, meaning)),
    steps: [`Comment \`Answer: ${choiceLetter(index)}\` on this card`],
    then: READS_ANSWER,
  };
}

export function readyChoices(who: string, first: readonly string[] = PUT_CAUSE_RIGHT): [Choice, ...Choice[]] {
  const goOn: Choice = { want: 'Go on with the card', steps: [READY], then: `${who} goes on where it stopped.` };
  return [afterSteps(first, goOn), FOR_LATER];
}

export function buildFromReady(first: readonly string[]): Choice {
  return afterSteps(first, { want: 'Build it with temper', steps: [READY], then: STARTS_ON_CARD });
}

export function waitUntil(whatIsDone: string): Choice {
  return {
    want: 'Wait until temper can build it',
    steps: [`Leave the card in ${COLUMN.blocked} until ${whatIsDone}`, READY],
    then: STARTS_ON_CARD,
  };
}

export function fixOnBranch(branch: string): Choice {
  return {
    want: 'Fix it yourself',
    steps: [`Fix it on the branch ${branch} and push it`, READY],
    then: FOLLOWED_AGAIN,
  };
}

export function finishYourself(branch: string): Choice {
  return {
    want: FINISH_YOURSELF,
    steps: [`Finish the work on the branch ${branch} in your own clone. temper's README says how`],
    then: 'temper builds nothing more on this card.',
  };
}

// `projectBranch` is null for a card that lands on main.
export function finishFrom(branch: string, projectBranch: string | null): Choice {
  const intoProject = projectBranch === null ? '' : ` into ${projectBranch}`;
  return {
    want: FINISH_YOURSELF,
    steps: [
      `Take the branch ${branch} in your own clone, not on the watcher's machine, ${ROLES_CAN_WRITE_HOOKS}`,
      `If \`.scratch/\` on the branch still has temper's notes, put it back as it is on ${projectBranch ?? 'main'}: run \`${scratchAsOn(projectBranch ?? MAIN_ON_GITHUB)}\`, then commit and push`,
      'Finish the work, commit it and push it',
      `If the pull request is a draft, mark it ready. If there is no open pull request, open one${intoProject}`,
      `Merge it, and leave the card in ${COLUMN.blocked}. If you opened the pull request yourself, move the card to ${COLUMN.done} instead`,
    ],
    then: `temper moves the card to ${COLUMN.done} when you merge a pull request that it knows.`,
  };
}

export function keepBothSteps(branch: string, worktree: string | null): Steps {
  const onTheMachine = "On the watcher's machine, as the watcher's user,";
  return [
    worktree === null
      ? `${onTheMachine} make a worktree of ${branch} in temper's clone, and go there`
      : `${onTheMachine} go to the card's worktree \`${worktree}\``,
    `Run \`${GIT_WITH_GH_LOGIN} pull --no-rebase origin ${branch}\``,
    `If the pull conflicts, commit the merge with \`${GIT_WITHOUT_HOOKS} commit\``,
    `Run \`${GIT_WITH_GH_LOGIN} push origin ${branch}\``,
  ];
}

export function keepBothChoices(branch: string, worktree: string | null, first: readonly string[]): Choices {
  const goOn: Choice = {
    want: "Keep everybody's commits, and go on",
    steps: [READY],
    then: 'temper goes on where it stopped.',
  };
  const keepBoth = keepBothSteps(branch, worktree);
  const keepBothToo = stepsOfFirstChoice(first.length + 1, first.length + keepBoth.length);
  return [
    afterSteps([...first, ...keepBoth], goOn),
    FOR_LATER,
    afterSteps([keepBothToo], finishYourself(branch)),
    afterSteps([keepBothToo], START_AGAIN),
  ];
}

export function withBothKept([first, ...others]: Choices, branch: string, worktree: string | null): Choices {
  const keepBoth = keepBothSteps(branch, worktree);
  const keepBothToo = stepsOfFirstChoice(1, keepBoth.length);
  return [afterSteps(keepBoth, first), ...others.map((choice) => afterSteps([keepBothToo], choice))];
}

const stepsOfFirstChoice = (from: number, to: number): string => `Do steps ${from} to ${to} of A`;

export function afterSteps(first: readonly string[], choice: Choice): Choice {
  const [firstStep, ...others] = [...first, ...choice.steps];
  return { ...choice, steps: [firstStep, ...others] };
}
