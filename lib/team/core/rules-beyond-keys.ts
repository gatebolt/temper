import { notePathFor, scratchDir, screenshotsDir, sourceCopiesDir } from './card-files.ts';
import { DESIGN_FILE_LINE, DESIGN_FILES_HEADING } from './design.ts';
import { docsAnswersRule, NO_NEW_DOCS_CRITERION_RULE, PLAN_DOCS_RULE } from './docs-criteria.ts';
import { parseHandoffName } from './handoff-name.ts';
import { fencedText } from './markdown.ts';
import { findingIdsOf, isOnSplitCard, mayHaveOldTests } from './note.ts';
import { PLAN_TASK_LINES } from './plan.ts';
import { ROLE_SPECS } from './role-table.ts';
import { docsCriteriaIn, hasNoDesign, isCutOff, isWithoutTests, movedWorkToNewCard, NEW_CARD } from './retry-note.ts';
import { ANSWER, isAboutPlace, isAnswered, isQuestionAboutCard } from './roles/answer.ts';
import { COMMENTS } from './roles/comment-answers.ts';
import {
  NOTHING_TO_FIX,
  OUTSIDE_DESIGN,
  SENT_UP_LINE_START,
  TEST_FAILED,
  TEST_PASSED,
  WHY_NO_TEST,
} from './roles/engineer.ts';
import { noteLevel, screenshotPrefix } from './roles/qa.ts';
import { FEWEST_OPTIONS } from './roles/researcher.ts';
import { POINTS, SPLIT } from './roles/tech-lead.ts';
import { NO_DOCS } from './roles/tech-writer.ts';
import type { Invocation, KeyRule, Note, RetryNote, Role } from './types.ts';

const SHOWN_CRITERION = 'C2';
const ANSWERED_RULE =
  'Your note holds an answer for you. Go on with your own job, and use the answer. When you had files that were not committed, they are in the newest commit on the branch.';

const PLAN_LINES_RULE = `When you write a plan, give each task these lines:\n\n${fencedText(PLAN_TASK_LINES.join('\n'))}\n\n${PLAN_DOCS_RULE}`;
const ANSWER_EACH_COMMENT = `Answer each comment of the note once, under ${COMMENTS.key}. Your sentence is shown on the pull request, so write it for the reader.`;
const WHEN_UNCLEAR =
  "Say unclear when you can't tell what is meant: your sentence is then the question, and do not ask the user in any other way.";
const ANSWER_COMMENTS_RULE = [
  ANSWER_EACH_COMMENT,
  'Say change when any file must change, a doc such as the readme too, and say what the result is. The Engineer makes every change in this round, also one in a doc.',
  'Say no change when nothing must change, and give the reason.',
  WHEN_UNCLEAR,
  "When a change needs a file that the design doesn't name, ask the Architect before you answer. Leave the plan as it is.",
].join(' ');

const NEVER_MIND_RULE = [
  '"Never mind", in any words, drops what it is about: the question is closed, and the change is not made. Say no change then.',
  'When that change is on the branch already, say change, and that it is taken out again.',
  'When a newer comment settles an older one, decide under the newest, in a sentence that says all of it without the older one. Under the older one say no change, and that the newer comment settles it.',
].join(' ');

function earlierAnswersRule({ slug, role }: Pick<Invocation, 'slug' | 'role'>): string {
  const scratch = scratchDir(slug);
  return `A comment can answer a question that you asked in an earlier round, or refer to an earlier comment. So before you answer, list \`${scratch}handoffs/\`. Your earlier reports are named \`card.${role}.r<round>.<session>.md\`, and those about comments have a \`${COMMENTS.key}\` key. The file with the same name in \`${scratch}notes/\` has the comments that the report answers. P1 there is not the P1 of your note. A comment that you called unclear is in your note again, before the new ones. If they answer your question, decide now. If not, say unclear and ask again. ${NEVER_MIND_RULE}`;
}

const MAKE_CHANGES_RULE =
  "Make each change that the note lists, also one in a doc. When one needs a file that the design doesn't name, ask the Architect.";

function changesAskedForRule({ slug, docsOnly }: Pick<Invocation, 'slug' | 'docsOnly'>): string {
  const [reader, asPlanned] = docsOnly ? ['Tech writer', 'the card'] : ['Tech lead', 'the card or the design'];
  return `People can ask for changes on the pull request once the card is built. A report of the ${reader} in \`${scratchDir(slug)}handoffs/\` then has a \`${COMMENTS.key}\` key. Each line there that says "change" is part of the card. Where it differs from ${asPlanned}, it wins, and a newer report wins over an older one.`;
}

const PUBLIC_SUMMARY_RULE =
  "Your summary can be shown on the pull request. Say there what is different now, in words that a reader who doesn't know the team understands: no finding ids and no names of the team's steps. For a change in a doc, say why the doc changes.";
const NOT_A_CRITERION_RULE =
  "A comment, such as P2, is never one of the card's criteria, so give it no line there. Try what it changed under the criterion that it touches. When it touches none, say in the summary what you tried and saw.";

function changesForAnswerRule(invocation: Invocation): string {
  return isAnswered(invocation.note) ? changesAskedForRule(invocation) : '';
}

function isAboutComments({ note }: Invocation): boolean {
  return note?.reason === 'changes-requested';
}

function answeringRule({ note }: Invocation, work: string, workKeys: string, kept: string): string {
  if (!isAnswered(note)) return '';
  return `Give ${ANSWER.key} alone when the ${work} stays the same. Write the ${work} only when your answer changes it, and then give ${workKeys} beside ${ANSWER.key}. ${kept}`;
}

function lookRule({ slug }: Pick<Invocation, 'slug'>): string {
  const scratch = scratchDir(slug);
  return `Your note names the step where temper lost its place. Look at the branch, at the design and the plan in \`${scratch}\` and at the reports in \`${scratch}handoffs/\`: \`git log\` still has a file that a later commit took out. Say in ${ANSWER.key} what of that step is finished and what is not, and name the files. When nothing there shows how far it came, say that you can't tell. Change nothing, and commit only your handoff.`;
}

function gotAnswerRule({ retryNotes }: Invocation): string {
  return retryNotes.some((note) => note.reason === 'answered' && !isCutOff(note)) ? ANSWERED_RULE : '';
}

const SPLIT_TASK_RULE = [
  'The task in your note was too big for one session. Split it into two or more, each small enough for one session.',
  'It keeps its number, and the new tasks come straight after it. No new task gets its old name. Later tasks keep their names and move up, and finished tasks stay as they are.',
  'Everything in the commits of your note belongs to the task that you split, so describe that task as finishing that work. In a fix round, all that the Reviewer found stays with it too.',
  'When it cannot be split, ask the user. If they say that it goes on as it is, leave the plan as it is and give split-into: 1.',
].join(' ');

const SPLIT_CARD_RULE = [
  'Over 5 points, split the card and plan its first piece in the same report. Put the pieces in the order to build them.',
  'Each piece has 5 points or less and works on its own. Each unfinished criterion of the card is in exactly one piece, and no piece has one that the card lacks. Put a docs-only criterion in a piece that also has code.',
  'A criterion is finished once every task that covers it is, and goes in no piece. One given to the Tech writer is not finished, so it goes in a piece. A task that has been started belongs to the first piece with all its criteria.',
  'The plan then has the finished tasks as they are, and new tasks for the first piece only. A later piece gets no line for the Tech writer yet either. When the card cannot be split like this, ask the user.',
  'When they answer that it goes on as it is, plan the whole card and give 5.',
].join(' ');
const PIECES_RULE =
  'The card is split already, and is not split again. All criteria of a new task belong to one piece, and a piece that is not planned yet gets no task and no line for the Tech writer until your note asks you to plan it.';
const PLAN_PIECE_RULE =
  'Plan the piece in your note now. Keep the finished tasks as they are, and put the new ones after them.';
const POINTS_OF_PIECE_RULE =
  'Points are those of the piece that is built now. Over 5, give them without a plan: temper then asks the user. When they answer that it goes on as it is, plan it and give 5.';

function canSplitCard(invocation: Invocation): boolean {
  return hasKey(invocation, SPLIT) && !isQuestionAboutCard(invocation.note);
}

function splitCardRule(invocation: Invocation): string {
  if (isAboutComments(invocation)) return '';
  if (!isOnSplitCard(invocation)) return canSplitCard(invocation) ? SPLIT_CARD_RULE : '';
  return [
    PIECES_RULE,
    ...(invocation.note?.reason === 'plan-piece' ? [PLAN_PIECE_RULE] : []),
    ...(hasKey(invocation, POINTS) ? [POINTS_OF_PIECE_RULE] : []),
  ].join(' ');
}

function criteriaRule(retryNotes: readonly RetryNote[]): string {
  const cardSplit = retryNotes.find((note) => note.reason === 'card-split');
  if (cardSplit === undefined) return '';
  const counted = `The card was split, and these are all its criteria: ${cardSplit.criteria.join(', ')}. They count, whatever the card lists now.`;
  const haveTickets = cardSplit.pieces.some(({ ticket }) => ticket !== null);
  return haveTickets
    ? `${counted} When the text of one is gone from the card, read it on the ticket of its piece.`
    : counted;
}

function isAboutFullTask(note: Note | null): boolean {
  return note?.reason === 'memory-full';
}

function planKept({ note }: Invocation): string {
  const kept = 'Keep a finished task as it is. Keep the number of a task that has been started';
  return isQuestionAboutCard(note) ? `${kept}.` : `${kept}, and add a new task at the end.`;
}

function noNewTaskRule(invocation: Invocation): string {
  if (!isQuestionAboutCard(invocation.note)) return '';
  const noTask = `The question is about the whole card, so do not add a task to the plan: the role that asked would then never get your answer. ${NO_NEW_DOCS_CRITERION_RULE}`;
  if (!hasKey(invocation, SPLIT)) return noTask;
  return `${noTask} Do not split the card for it either: when you change the plan, give 5 points at most, and leave ${SPLIT.key} out.`;
}

function paragraphs(...rules: string[]): string {
  return rules.filter((rule) => rule !== '').join('\n\n');
}

type Review = Extract<Invocation, { role: 'reviewer' }>;

const REVIEW_OF_CHORE_RULE =
  'This card is a Chore: its behaviour stays the same. So its tasks and fixes have no failing test and no reason for that, and neither is a finding, whatever your brief says about failing tests. The listed tests passed before the first change and after the last.';

const REVIEW_WITHOUT_TESTS_RULE =
  'The plan gives this task `- Tests: none`, so judge the reason under no-failing-test in the handoff. When the task changes behaviour that a test could show, the missing test is a blocking finding. Otherwise it needs no failing test, whatever your brief says.';

function reviewerRules(review: Review): string {
  const { reviewRange, engineerHandoff, base } = review;
  return paragraphs(
    `The commits to review are \`${reviewRange}\`. Give that range as the diff, exactly. The Engineer's handoff is at \`${engineerHandoff}\`.`,
    review.cardType === 'chore' ? REVIEW_OF_CHORE_RULE : '',
    isWithoutTests(review.retryNotes) ? REVIEW_WITHOUT_TESTS_RULE : '',
    reviewOfFixRules(review),
    movedWorkRule(review),
    review.task === 'card' ? changesAskedForRule(review) : '',
    `When the range holds a merge of \`origin/${base}\`, what came in with it is not the Engineer's work. Judge how its conflicts were solved, and give no finding in a file that only \`${base}\` changed.`,
  );
}

function reviewOfFixRules({ task, slug, engineerHandoff, cardType }: Review): string {
  const engineer = parseHandoffName(engineerHandoff);
  if ('refused' in engineer) throw new Error(engineer.refused);
  if (task !== 'card' && engineer.round === 1) return '';
  const isChore = cardType === 'chore';
  const toLookFor = isChore ? 'must be put right' : 'needs a failing test or a reason';
  return paragraphs(
    `The note that the Engineer worked from is at \`${notePathFor({ slug, ...engineer })}\`. Each thing it lists ${toLookFor}.`,
    task === 'card' ? 'This fix is for the whole card. Where your brief says the task, take what that note lists.' : '',
    isChore
      ? ''
      : 'The commit before the range may already have tests. Copy in the test files as the range leaves them, and see the tests of this fix fail. A fix that has only reasons has none to see fail.',
  );
}

function wholeCardFixRule({ task }: Invocation): string {
  if (task !== 'card') return '';
  return 'This round is about the whole card. Where your brief says your task, take what your note lists, whichever task of the plan it is in.';
}

function mergeRule(base: string): string {
  return `Run \`git merge origin/${base}\`, solve the conflict and commit the merge. The local \`${base}\` may be old, so do not merge that one.`;
}

const CONFLICT_WITHOUT_TEST_RULE = `Solving a conflict alone needs no failing test, and a test that fails on conflict markers is not one: give a ${WHY_NO_TEST.key} line for the whole round. If you also change behaviour, run its failing test before you merge, as a solved conflict counts as changed code.`;

function conflictRule({ note, base, cardType }: Invocation): string {
  if (note?.reason !== 'conflict') return '';
  return [
    mergeRule(base),
    `You may put right a file that was changed both on this card and on \`${base}\`, although the design doesn't name it: solve the conflict there, and do not ask the Architect.`,
    ...(cardType === 'chore' ? [] : [CONFLICT_WITHOUT_TEST_RULE]),
  ].join(' ');
}

function movedWorkRule({ retryNotes }: Pick<Invocation, 'retryNotes'>): string {
  if (!movedWorkToNewCard(retryNotes)) return '';
  return 'The decision in your note moved work to a new card, so that work is no longer part of this card. Answer its finding as fixed, and do not list it again.';
}

function decisionRule(invocation: Invocation): string {
  const { note } = invocation;
  if (note?.reason !== 'decision-needed') return '';
  const newCard = note.mayMakeCard
    ? ` When it is separate work, give ${NEW_CARD} instead: temper makes the card and links it. Then say in your answer what is left to do here.`
    : '';
  const aboutFile = hasNoDesign(invocation)
    ? 'Say in your answer whether this card may change it, and what may change in it.'
    : 'When this card needs it, add it to the design, also when it is a readme or another doc. Say in your answer what may change in it.';
  return `A line of the note that starts with \`${SENT_UP_LINE_START}\` names a file that the Engineer needs for the fix. ${aboutFile}${newCard} When you cannot decide, ask the user.`;
}

function hasKey(invocation: Invocation, { key }: KeyRule): boolean {
  return ROLE_SPECS[invocation.role].keys(invocation).some((rule) => rule.key === key);
}

const WHAT_IS_OUTSIDE =
  'This card has no design, so a file counts as outside it when no task of the plan names it and no decision or answer in your note allows it.';

function outsideDesignRule(invocation: Invocation): string {
  if (!hasKey(invocation, OUTSIDE_DESIGN)) return '';
  const whenNeeded = hasNoDesign(invocation)
    ? `${WHAT_IS_OUTSIDE} When the fix needs such a file`
    : 'When the fix needs a file that the design does not name';
  return `${whenNeeded}, do not ask a question, even when the fix also needs a choice that only the user can make: the Architect asks them if it must. Put back what you changed in this round, with a new commit if you committed it, commit only your handoff, and give ${OUTSIDE_DESIGN.key} alone, with one line for each file. The Architect then decides, and a new round goes on from there.`;
}

const OLD_WORK_ON_CHORE_RULE = `This card is a Chore, so its work needs no failing test and no reason for that, whatever your brief says. ${TEST_FAILED.key} and ${WHY_NO_TEST.key} are no keys on this card, also when the example or your note shows them.`;
const PASSED_BEFORE_RULE =
  'List only commands that also passed before your first edit to any file, tests included. A test file you add cannot be one: list an existing test, or a command such as type checking.';

function noTestsRule({ note }: Invocation): string {
  return `The plan gives your task \`- Tests: none\`, so it needs no failing test, whatever your brief says. Give a ${WHY_NO_TEST.key} line for ${toExplain(note)}. Under ${TEST_PASSED.key}, list a command that shows the repo still works, such as type checking. When a test could show what the task changes, ask the Tech lead for a test file before you write the code.`;
}

function toExplain(note: Note | null): string {
  return findingIdsOf(note).length > 0 ? 'every finding' : 'the whole round';
}

function testOrderRules(invocation: Invocation): string {
  const { note, task, retryNotes } = invocation;
  if (isWithoutTests(retryNotes)) return noTestsRule(invocation);
  if (!hasKey(invocation, TEST_FAILED)) {
    return mayHaveOldTests(invocation) ? `${OLD_WORK_ON_CHORE_RULE} ${PASSED_BEFORE_RULE}` : PASSED_BEFORE_RULE;
  }
  const whose = task === 'card' ? "any task's" : "your task's";
  const named = `Each ${TEST_FAILED.key} command names a file listed under ${whose} \`- Tests:\` in the plan`;
  const listedAgain = `List each command, written the same, under ${TEST_PASSED.key} too.`;
  if (!mayHaveOldTests(invocation))
    return `${named}, and that file has changed before the command runs. ${listedAgain}`;
  const unless = hasKey(invocation, NOTHING_TO_FIX) ? `, unless you give ${NOTHING_TO_FIX.key}` : '';
  return `${named}, and that file has changed before the command runs, or the test already failed before your first edit to code. ${listedAgain} With no such command, give a ${WHY_NO_TEST.key} line for ${toExplain(note)}${unless}.`;
}

const NAMED_LINES_RULE =
  "After your session, temper opens each file that you name with a line. When one isn't there, your look doesn't count. So name a file that will still be there, by its path in the worktree or its full path, and never one in `$TMPDIR`, which is deleted when you end.";

const REPRODUCE_RULE =
  'The Engineer runs your reproduce command after your session has ended. So it names no file that you added and none in `$TMPDIR`, which is deleted when you end. When no test in the repo shows the bug, give a short assertion that runs in one line. Leave no file of yours in the worktree.';
const ASK_ABOUT_BUG_RULE =
  "Ask the user in two cases: you can't make the bug happen, or the docs or the tests show that the behaviour is intended. Give one item for each thing you tried, with what it showed. Then ask one question as the last item, and say what would help.";

const ANSWER_WITHOUT_DESIGN_RULE =
  'This card has no design, and needs none for your answer. Answer in words, and name each file that may change.';

function designRules(invocation: Invocation): string {
  return paragraphs(
    `In the design, list the files under one \`${DESIGN_FILES_HEADING}\` heading, one list item for each file and no other items: "- ${DESIGN_FILE_LINE}".`,
    answeringRule(
      invocation,
      'design',
      'design and files, both together,',
      `A file this card added is still new. A file that is on \`origin/${invocation.base}\`, also one merged in since, is a change. Keep every file of a finished task.`,
    ),
  );
}

const BUILDS_ALONE_RULE =
  'This card is a docs-only chore, and you alone build it. The card itself asks for the change, so meet each of its criteria, and change as much of a page as that takes: the limit of 40% does not hold here. There is no design, Architect, Engineer or QA. Where your brief names one of them, ask the user, or leave it out.';
const CODE_NEEDS_USER_RULE =
  'Only docs may change. When a criterion, or what your note lists, needs a change in code, give one blocking finding for it: temper then asks the user. Give no blocking finding for anything else.';
const NO_DOC_CHANGED_RULE = `While this card has changed no doc, "docs: ${NO_DOCS.shape}" is accepted only beside a blocking finding. When you find nothing to change, ask the user, and say what you looked at. Once a doc has changed, it is right for a round that needs no change, such as red CI that no doc caused, and then there is no commit.`;
const WRITER_ANSWERS_COMMENTS_RULE = [
  ANSWER_EACH_COMMENT,
  'Say change when a doc must change: make that change now, and say what the result is.',
  'Say no change when nothing must change or when it is on the branch already, and give the reason.',
  'A change that an earlier session of this round has committed counts as made now, so say change for it.',
  WHEN_UNCLEAR,
  `When a comment needs a change in code, change nothing, leave ${COMMENTS.key} out, and give one blocking finding for each such comment: temper asks the user, and you then get all the comments again.`,
  'When your note also has an answer of the user, it is about the findings in your last report.',
].join(' ');
const CHECK_OF_DOCS_ONLY_RULE =
  'This card is a docs-only chore: the Tech writer built it alone. It has no design, plan, Engineer, Reviewer or QA, so leave out what your brief and your check skill say about them, and never block because one is missing. Judge the gates, whether each criterion is met, whether the text is true for the code as it is, and whether anything but docs changed. The Tech writer fixes what you block, and nobody decides, so name nobody.';

function docsOnlyWriterRules(invocation: Invocation): string {
  return paragraphs(
    BUILDS_ALONE_RULE,
    CODE_NEEDS_USER_RULE,
    NO_DOC_CHANGED_RULE,
    ...(isAboutComments(invocation)
      ? [WRITER_ANSWERS_COMMENTS_RULE, earlierAnswersRule(invocation)]
      : [docsConflictRule(invocation), changesAskedForRule(invocation)]),
  );
}

function docsConflictRule({ note, base }: Invocation): string {
  if (note?.reason !== 'conflict') return '';
  return `${mergeRule(base)} When a file that is not a doc conflicts, take the merge back with \`git merge --abort\`, and give a blocking finding that names the file.`;
}

const RULES_BEYOND_KEYS: Partial<Record<Exclude<Role, 'reviewer'>, (invocation: Invocation) => string>> = {
  researcher: ({ slug }) =>
    paragraphs(
      `Save each copy at \`${sourceCopiesDir(slug)}<file-name>\`. Its line is where the quote starts. For a file in this repo, the copy's line and the file's line are the same.`,
      `Give at least ${FEWEST_OPTIONS} options.`,
    ),
  architect: (invocation) => {
    if (isAboutPlace(invocation.note)) return lookRule(invocation);
    return paragraphs(
      isAnswered(invocation.note) && hasNoDesign(invocation) ? ANSWER_WITHOUT_DESIGN_RULE : designRules(invocation),
      decisionRule(invocation),
      changesForAnswerRule(invocation),
    );
  },
  'tech-lead': (invocation) =>
    paragraphs(
      isAboutComments(invocation) ? paragraphs(ANSWER_COMMENTS_RULE, earlierAnswersRule(invocation)) : PLAN_LINES_RULE,
      isAboutFullTask(invocation.note)
        ? SPLIT_TASK_RULE
        : answeringRule(invocation, 'plan', 'points and the keys its value calls for', planKept(invocation)),
      noNewTaskRule(invocation),
      splitCardRule(invocation),
      criteriaRule(invocation.retryNotes),
      changesForAnswerRule(invocation),
    ),
  engineer: (invocation) =>
    paragraphs(
      wholeCardFixRule(invocation),
      invocation.task === 'card' ? paragraphs(changesAskedForRule(invocation), PUBLIC_SUMMARY_RULE) : '',
      isAboutComments(invocation) ? MAKE_CHANGES_RULE : '',
      conflictRule(invocation),
      outsideDesignRule(invocation),
      testOrderRules(invocation),
      'A new file that is there at the last pass must be committed.',
    ),
  investigator: ({ note }) => {
    if (note?.reason === 'root-cause') return paragraphs(REPRODUCE_RULE, ASK_ABOUT_BUG_RULE);
    return note?.reason === 'quiet-session' ? NAMED_LINES_RULE : '';
  },
  'tech-writer': (invocation) => {
    if (invocation.docsOnly) return docsOnlyWriterRules(invocation);
    return paragraphs(
      criteriaRule(invocation.retryNotes),
      docsAnswersRule(docsCriteriaIn(invocation.retryNotes)),
      changesAskedForRule(invocation),
      movedWorkRule(invocation),
      `With nothing to change: "docs: ${NO_DOCS.shape}", and no commit.`,
    );
  },
  qa: ({ note, retryNotes, slug, docsOnly }) => {
    const level = noteLevel(note);
    const shots = `Save each screenshot at \`${screenshotsDir(slug)}<file-name>\`, whatever folder the repo's own QA skill names. A failed criterion needs a screenshot whose file name starts with its id and a dash, such as \`${screenshotPrefix(SHOWN_CRITERION)}\`.`;
    const levelAndShots = level === null ? shots : `Give "level: ${level}", the level the note asks for. ${shots}`;
    return paragraphs(
      criteriaRule(retryNotes),
      changesAskedForRule({ slug, docsOnly }),
      NOT_A_CRITERION_RULE,
      levelAndShots,
    );
  },
  check: ({ gates, base, retryNotes, slug, docsOnly }) =>
    paragraphs(
      docsOnly ? CHECK_OF_DOCS_ONLY_RULE : '',
      criteriaRule(retryNotes),
      changesAskedForRule({ slug, docsOnly }),
      movedWorkRule({ retryNotes }),
      `The branch's full diff against the base is \`git diff origin/${base}...HEAD\`. The local \`${base}\` may be old.`,
      gates.length === 0
        ? 'This repo has no gates. Run none, and give no gates key.'
        : `The gates are ${gates.map((gate) => `\`${gate}\``).join(', ')}. Run each once and list every one under gates, once, even a failing one: a failing gate stays in gates, and a finding explains it.`,
    ),
};

export function rulesBeyondKeys(invocation: Invocation): string {
  return paragraphs(gotAnswerRule(invocation), roleRules(invocation));
}

function roleRules(invocation: Invocation): string {
  if (invocation.role === 'reviewer') return reviewerRules(invocation);
  return RULES_BEYOND_KEYS[invocation.role]?.(invocation) ?? '';
}
