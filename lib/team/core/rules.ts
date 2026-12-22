import { handoffKeyRules } from './done-handoff.ts';
import { ANSWER_SHAPES, FINDING_SHAPES, NO_FINDINGS } from './findings.ts';
import { handoffName } from './handoff-name.ts';
import { shapeOf } from './key-shape.ts';
import { findingIdsOf, NOTE_PREFIXES } from './note.ts';
import { ROLE_SPECS } from './role-table.ts';
import type { Invocation, KeyRule, RoleSpec, TaskRef } from './types.ts';

const PROOF_ITEM = '<command> — <result>';
const LOCATION_ITEM = '"<file>:<line> — <what>"';
const MUST_EXIT: Record<NonNullable<KeyRule['proof']>, string> = {
  fail: 'must fail',
  pass: 'must pass',
  any: 'may pass or fail',
};
const PREVIOUS = 'previous';
const FENCE = '```';

export function rulesBlock(invocation: Invocation): string {
  const spec = ROLE_SPECS[invocation.role];
  const rules = handoffKeyRules(spec, invocation);
  const sections = [
    sessionSection(invocation),
    noteSection(invocation),
    keysSection(invocation, rules),
    findingsSection(spec, invocation),
    otherEndingsSection(),
    skillsSection(spec),
    examplesSection(spec, rules),
  ];
  return sections.filter((section) => section !== '').join('\n\n');
}

function sessionSection({ role, ticket, task, round, base }: Invocation): string {
  return [
    '## The rules for this session',
    '',
    `You are the ${role} on card ${ticket}, ${workOn(task)}, round ${round}. The card's branch lands on \`${base}\`.`,
  ].join('\n');
}

function workOn(task: TaskRef): string {
  return task === 'card' ? 'the whole card' : `task ${task}`;
}

function noteSection({ note, notePath }: Invocation): string {
  if (note === null) return '';
  const firstLine = `Its first line starts \`${NOTE_PREFIXES[note.reason]}\`.`;
  return notePath === null ? firstLine : `Read the note at \`${notePath}\` before anything else. ${firstLine}`;
}

function keysSection(invocation: Invocation, rules: readonly KeyRule[]): string {
  return [
    `Write your handoff at \`${handoffPath(invocation)}\`, with these keys:`,
    '',
    ...rules.map(keyLine),
    '',
    'The last line is `done`, alone.',
  ].join('\n');
}

function handoffPath({ slug, task, role, round, sessionId }: Invocation): string {
  return `.scratch/${slug}/handoffs/${handoffName({ task, role, round, sessionId })}`;
}

function keyLine(rule: KeyRule): string {
  const parts = [`- ${rule.key}, ${rule.required ? 'required' : 'optional'}: ${keyShape(rule)}`];
  if (rule.choices !== undefined) parts.push(`, one of ${rule.choices.join(', ')}`);
  if (rule.proof !== undefined) parts.push(proofRule(rule, rule.proof));
  return parts.join('');
}

function keyShape(rule: KeyRule): string {
  return rule.proof === undefined ? shapeOf(rule) : shapeOf(rule, PROOF_ITEM);
}

function proofRule({ shape, allowsLocations }: KeyRule, mustExit: NonNullable<KeyRule['proof']>): string {
  const exit = `${shape === 'value' ? '; the command' : '; each command'} ${MUST_EXIT[mustExit]}`;
  return allowsLocations === true ? `${exit}; an item may be ${LOCATION_ITEM}` : exit;
}

function findingsSection({ findingPrefix }: RoleSpec, { note }: Invocation): string {
  if (findingPrefix === null) return '';
  const lines = [
    `Each finding is ${FINDING_SHAPES}, ids ${findingPrefix}1, ${findingPrefix}2 and on. With none, write "findings: ${NO_FINDINGS}".`,
  ];
  const noteIds = findingIdsOf(note);
  if (noteIds.length > 0) {
    lines.push(`The note lists ${noteIds.join(', ')}: answer each one under ${PREVIOUS}, as ${ANSWER_SHAPES}.`);
  }
  return lines.join(' ');
}

function otherEndingsSection(): string {
  return [
    `When you cannot finish, the handoff has only these keys: "command: <the command that failed>", "commit: <sha>" if you saved work, and last "stuck: <the raw error>".`,
    'The error may run over many lines, up to the done line.',
    `A handoff that asks has only ${shapeOf({ key: 'question', shape: 'list', required: true })}, one question each, with its options and your recommendation.`,
  ].join(' ');
}

function skillsSection({ skills }: RoleSpec): string {
  if (skills.length === 0) return '';
  return `Load these skills before you start: ${skills.map((skill) => `\`${skill}\``).join(', ')}.`;
}

// An example written for other keys would teach a key this session may not write.
function examplesSection(spec: RoleSpec, rules: readonly KeyRule[]): string {
  const keys = keyNames(rules);
  return spec.examples
    .filter(({ facts }) => keyNames(handoffKeyRules(spec, facts)) === keys)
    .map(({ text }) => `A finished handoff looks like this:\n\n${FENCE}text\n${text.trimEnd()}\n${FENCE}`)
    .join('\n\n');
}

function keyNames(rules: readonly KeyRule[]): string {
  return rules.map(({ key }) => key).join(' ');
}
