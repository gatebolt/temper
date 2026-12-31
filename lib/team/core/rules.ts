import { cardFilesSection, handoffPathFor } from './card-files.ts';
import { choicesText, requiredWhenText, shapeOf, whenText } from './conditional-keys.ts';
import { handoffKeyRules, keyShapes } from './done-handoff.ts';
import { ANSWER_SHAPES, FINDING_SHAPES, FINDINGS_KEY, NO_FINDINGS, PREVIOUS_KEY } from './findings.ts';
import { STUCK_COMMAND_SHAPE, STUCK_COMMIT_SHAPE } from './handoff.ts';
import { QUESTION, STUCK, SUMMARY, SUMMARY_LINE } from './handoff-lines.ts';
import { fencedText } from './markdown.ts';
import { mayAsk } from './may-ask.ts';
import { idsToAnswer, noteFileText } from './note.ts';
import { OWN_RESULT_RULE } from './own-result.ts';
import { expectedAbout, headerLines, replyTo, startingLine, STUCK_READER, taskText } from './parties.ts';
import { LOCATION_ITEM_SHAPE, PROOF_ITEM_SHAPE } from './proof.ts';
import { ROLE_SPECS } from './role-table.ts';
import { isAboutPlace } from './roles/answer.ts';
import { rulesBeyondKeys } from './rules-beyond-keys.ts';
import { ROLE_NAMES, type HandoffFacts, type Invocation, type KeyRule, type Party, type RoleSpec } from './types.ts';

type Example = RoleSpec['examples'][number];

const ONE_FAILING_COMMAND_RULE = 'A command that must fail is one command, with no `&&` except after its leading `cd`.';
const MUST_EXIT: Record<NonNullable<KeyRule['proof']>, string> = {
  fail: 'must fail',
  pass: 'must pass',
  any: 'may pass or fail',
};

export function rulesBlock(invocation: Invocation): string {
  const spec = ROLE_SPECS[invocation.role];
  const rules = handoffKeyRules(spec, invocation);
  const sections = [
    sessionSection(invocation),
    noteSection(invocation),
    needsNoCardFiles(invocation) ? '' : cardFilesSection(invocation),
    keysSection(invocation, rules),
    findingsSection(spec, invocation, rules),
    rulesBeyondKeys(invocation),
    otherEndingsSection(invocation),
    skillsSection(spec),
    exampleSection(bestExample(spec, invocation, rules)),
  ];
  return sections.filter((section) => section !== '').join('\n\n');
}

const needsNoCardFiles = ({ note, cardType }: Invocation): boolean => isAboutPlace(note) || cardType === 'comment';

function sessionSection({ role, ticket, task, round, base }: Invocation): string {
  return [
    '## The rules for this session',
    '',
    `You are the ${ROLE_NAMES[role]} on card ${ticket}, ${taskText(task)}, round ${round}. The card's branch lands on \`${base}\`.`,
  ].join('\n');
}

function noteSection({ note, retryNotes, notePath }: Invocation): string {
  const text = noteFileText(note, retryNotes);
  if (text === null) return '';
  const [firstLine] = text.split('\n', 1);
  return `Read the note at \`${notePath}\` before anything else. Its first line is \`${firstLine}\`.`;
}

function keysSection(invocation: Invocation, rules: readonly KeyRule[]): string {
  return [
    `Write your handoff at \`${handoffPathFor(invocation)}\`. It starts with these lines:`,
    '',
    startingLines(invocation, replyTo(invocation.role, invocation)),
    '',
    `Copy each line exactly, except \`${SUMMARY}:\`, which you write yourself. Then give these keys:`,
    '',
    ...rules.map(keyLine),
    '',
    `After \`${SUMMARY}:\`, the handoff holds only these keys and their \`- \` items, nothing else. Say anything else in \`${SUMMARY}:\` itself.`,
    'The last line is `done`, alone.',
    ...(rules.some(({ proof }) => proof !== undefined) ? ['', OWN_RESULT_RULE] : []),
    ...(rules.some(({ proof }) => proof === 'fail') ? ['', ONE_FAILING_COMMAND_RULE] : []),
  ].join('\n');
}

function startingLines({ role, task, round, note }: Invocation, to: Party): string {
  const about = expectedAbout({ task, round }, note);
  return fencedText([...headerLines({ from: role, to, about }), SUMMARY_LINE].join('\n'));
}

function keyLine(rule: KeyRule): string {
  const meaning = rule.meaning === undefined ? '' : ` (${rule.meaning})`;
  const parts = [`- ${rule.key}${meaning}, ${requirementText(rule.required)}: ${keyShape(rule)}`];
  if (rule.choices !== undefined) parts.push(`, ${choicesText(rule.choices)}`);
  if (rule.proof !== undefined) parts.push(proofRule(rule, rule.proof));
  if (rule.proofWhen !== undefined) parts.push(proofWhenRule(rule.proofWhen));
  return parts.join('');
}

function requirementText(required: KeyRule['required']): string {
  if (typeof required === 'boolean') return required ? 'required' : 'optional';
  if ('unlessGiven' in required) return `required ${requiredWhenText(required)}`;
  return `required ${whenText(required)} and left out otherwise`;
}

function keyShape(rule: KeyRule): string {
  return rule.proof === undefined ? shapeOf(rule) : shapeOf(rule, PROOF_ITEM_SHAPE);
}

function proofRule({ shape, allowsLocations }: KeyRule, mustExit: NonNullable<KeyRule['proof']>): string {
  const exit = `${shape === 'value' ? '; the command' : '; each command'} ${MUST_EXIT[mustExit]}`;
  return allowsLocations === true ? `${exit}; an item may be "${LOCATION_ITEM_SHAPE}"` : exit;
}

function proofWhenRule(proofWhen: NonNullable<KeyRule['proofWhen']>): string {
  return `, or ${MUST_EXIT[proofWhen.proof]} ${whenText(proofWhen)}`;
}

function findingsSection({ findingPrefix }: RoleSpec, { note }: Invocation, rules: readonly KeyRule[]): string {
  if (findingPrefix === null) return '';
  const optional = rules.some(({ key, required }) => key === FINDINGS_KEY && !required);
  const lines = [
    `Each finding is ${FINDING_SHAPES}, ids ${findingPrefix}1, ${findingPrefix}2 and on.`,
    `With none, write "${FINDINGS_KEY}: ${NO_FINDINGS}"${optional ? ', or leave it out' : ''}.`,
  ];
  const noteIds = idsToAnswer(note, findingPrefix);
  if (noteIds.length > 0) {
    lines.push(
      `The note lists ${noteIds.join(', ')}: answer each one under ${PREVIOUS_KEY}, as ${ANSWER_SHAPES}.`,
      `List one that is still open under ${FINDINGS_KEY} too.`,
    );
  }
  return lines.join(' ');
}

function otherEndingsSection(invocation: Invocation): string {
  return [
    'When you cannot finish, start the handoff with these lines, copied and summarised the same way:',
    startingLines(invocation, STUCK_READER),
    [
      `Then it has only these keys: ${STUCK_COMMAND_SHAPE}, ${STUCK_COMMIT_SHAPE} if you saved work, and last "${STUCK}: <the raw error>".`,
      'The error may run over many lines, up to the done line.',
    ].join(' '),
    questionRule(invocation),
  ].join('\n\n');
}

function questionRule(invocation: Invocation): string {
  const toLines = mayAsk(invocation.role, invocation)
    .map((party) => `\`${startingLine('to', party)}\``)
    .join(', ');
  const question = shapeOf({ key: QUESTION, shape: 'list', required: true });
  return [
    `A handoff that asks starts the same way, with its \`to:\` line naming the one person you ask: ${toLines}.`,
    `Then it has only ${question}, one question each, on one line with its options and your recommendation.`,
  ].join(' ');
}

function skillsSection({ skills }: RoleSpec): string {
  if (skills.length === 0) return '';
  return `Load these skills before you start: ${skills.map((skill) => `\`${skill}\``).join(', ')}.`;
}

// Keys and their formats come first: an example written for others would teach what this session may not write.
// All cards share the examples, so each one's keys are worked out as for this card, docs-only or not.
function bestExample(spec: RoleSpec, invocation: Invocation, rules: readonly KeyRule[]): Example {
  const { cardType, docsOnly } = invocation;
  const shapes = keyShapes(rules);
  const score = ({ facts }: Example): number =>
    (keyShapes(handoffKeyRules(spec, { ...facts, docsOnly })) === shapes ? 4 : 0) +
    (noteReason(facts) === noteReason(invocation) ? 2 : 0) +
    (facts.cardType === cardType && facts.docsOnly === docsOnly ? 1 : 0);
  return spec.examples.reduce((best, example) => (score(example) > score(best) ? example : best));
}

function noteReason({ note }: Pick<HandoffFacts, 'note'>): string | null {
  return note?.reason ?? null;
}

function exampleSection({ text }: Example): string {
  const lead = "The example below is another session's, so keep your own starting lines.";
  return `${lead} A finished handoff looks like this:\n\n${fencedText(text.trimEnd())}`;
}
