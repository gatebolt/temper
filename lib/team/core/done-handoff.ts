import { choicesText, isMet, isRequired, missingProblem, shapeOf, whenText } from './conditional-keys.ts';
import { FINDINGS_KEY, NO_FINDINGS, PREVIOUS_KEY, readFindings, readPrevious, unlistedProblem } from './findings.ts';
import { itemsOf } from './handoff-lines.ts';
import { idsToAnswer } from './note.ts';
import { isLocationItem, LOCATION_ITEM_SHAPE, readProofItem, startsLikeLocation, type BadProofItem } from './proof.ts';
import type {
  CommandProof,
  DoneHandoff,
  Fields,
  Finding,
  HandoffFacts,
  HandoffStart,
  KeyRule,
  PreviousAnswer,
  Refusal,
  RoleContext,
  RoleSpec,
} from './types.ts';

type BadItemUnderKey = BadProofItem & { key: string };

export function readDoneHandoff(
  spec: RoleSpec,
  start: HandoffStart,
  written: Fields,
  facts: HandoffFacts,
): DoneHandoff | Refusal {
  const noteIds = idsToAnswer(facts.note, spec.findingPrefix);
  const rules = handoffKeyRules(spec, facts);
  const fields = withFindingsAsList(written);
  const problem = firstRuleProblem(fields, rules);
  if (problem !== null) return { refused: problem };
  const proof = readProof(rules, fields);
  if ('refused' in proof) return proof;
  const answers = readAnswers(spec, fields, noteIds);
  if ('refused' in answers) return answers;
  const handoff: DoneHandoff = { ...start, kind: 'done', fields, proof: proof.commands, ...answers };
  const refusal = spec.validate(handoff, facts);
  return refusal === null ? handoff : { refused: refusal };
}

// Its keys and its proof were judged when it was accepted.
export function readAcceptedDone(spec: RoleSpec, start: HandoffStart, written: Fields): DoneHandoff | Refusal {
  const fields = withFindingsAsList(written);
  const answers = readAnswers(spec, fields, null);
  return 'refused' in answers ? answers : { ...start, kind: 'done', fields, proof: [], ...answers };
}

function withFindingsAsList(fields: Fields): Fields {
  return fields[FINDINGS_KEY] === NO_FINDINGS ? { ...fields, [FINDINGS_KEY]: [NO_FINDINGS] } : fields;
}

export function handoffKeyRules(spec: RoleSpec, context: RoleContext): KeyRule[] {
  const roleRules = spec.keys(context);
  return [...roleRules, ...findingRules(spec, roleRules, idsToAnswer(context.note, spec.findingPrefix))];
}

export function keyShapes(rules: readonly KeyRule[]): string {
  return rules.map((rule) => shapeOf(rule)).join(' ');
}

function findingRules(spec: RoleSpec, roleRules: readonly KeyRule[], noteIds: readonly string[]): KeyRule[] {
  if (spec.findingPrefix === null) return [];
  const roleHasFindingsRule = roleRules.some(({ key }) => key === FINDINGS_KEY);
  const findings: KeyRule[] = roleHasFindingsRule ? [] : [{ key: FINDINGS_KEY, shape: 'list', required: true }];
  return noteIds.length === 0 ? findings : [...findings, { key: PREVIOUS_KEY, shape: 'list', required: true }];
}

function firstRuleProblem(fields: Fields, rules: readonly KeyRule[]): string | null {
  return (
    unknownKeysProblem(fields, rules) ??
    rules.map((rule) => ruleProblem(rule, fields)).find((found) => found !== null) ??
    null
  );
}

function unknownKeysProblem(fields: Fields, rules: readonly KeyRule[]): string | null {
  const known = rules.map(({ key }) => key);
  const unknown = Object.keys(fields).filter((key) => !known.includes(key));
  if (unknown.length === 0) return null;
  return `${unknown.length === 1 ? 'unknown key' : 'unknown keys'} ${unknown.join(', ')}; the keys are ${known.join(', ')}`;
}

function ruleProblem(rule: KeyRule, fields: Fields): string | null {
  const { key, required } = rule;
  const value = fields[key];
  if (typeof required !== 'boolean' && 'values' in required && !isMet(required, fields)) {
    return value === undefined ? null : `${key} is given only ${whenText(required)}`;
  }
  if (value === undefined) return isRequired(required, fields) ? missingProblem(rule) : null;
  if (!hasShape(value, rule.shape)) return `${rule.key}: expected ${shapeOf(rule)}`;
  return choiceProblem(rule, value) ?? formatProblem(rule, value);
}

function choiceProblem({ key, choices }: KeyRule, value: Fields[string]): string | null {
  if (choices === undefined) return null;
  const outside = itemsOf(value).find((item) => !choices.includes(item));
  return outside === undefined ? null : `${key}: ${outside} is not ${choicesText(choices)}`;
}

function formatProblem(rule: KeyRule, value: Fields[string]): string | null {
  const format = typeof value === 'string' ? rule.valueFormat : rule.itemFormat;
  const misfit = format === undefined ? undefined : itemsOf(value).find((item) => !format.pattern.test(item));
  return misfit === undefined ? null : `${rule.key}: expected ${shapeOf(rule)}: ${misfit}`;
}

function hasShape(value: Fields[string], shape: KeyRule['shape']): boolean {
  return shape === 'value-or-list' || (typeof value === 'string') === (shape === 'value');
}

function readProof(rules: readonly KeyRule[], fields: Fields): { commands: CommandProof[] } | Refusal {
  const commands: CommandProof[] = [];
  const badItems: BadItemUnderKey[] = [];
  for (const rule of rules) {
    const { key, allowsLocations = false } = rule;
    const mustExit = proofFor(rule, fields);
    if (mustExit === undefined) continue;
    for (const item of itemsOf(fields[key])) {
      if (allowsLocations && isLocationItem(item)) continue;
      const read = allowsLocations ? readCommandBesideLocations(item) : readProofItem(item);
      if ('refused' in read) badItems.push({ key, ...read });
      else commands.push({ key, command: read.command, mustExit });
    }
  }
  return badItems.length === 0 ? { commands } : { refused: badItemsInWords(badItems) };
}

// The rule is long, so it is said only at the first item that breaks it.
function badItemsInWords(badItems: readonly BadItemUnderKey[]): string {
  return badItems
    .map(({ key, refused, item }, index) => {
      const isSaid = badItems.slice(0, index).some((earlier) => earlier.refused === refused);
      return `${key}: ${isSaid ? 'the same is wrong with' : `${refused}:`} ${item}`;
    })
    .join(' — and ');
}

function proofFor({ proof, proofWhen }: KeyRule, fields: Fields): KeyRule['proof'] {
  return proofWhen !== undefined && isMet(proofWhen, fields) ? proofWhen.proof : proof;
}

// A mistyped location must not be run as a command that may exit with anything.
function readCommandBesideLocations(item: string): { command: string } | BadProofItem {
  if (startsLikeLocation(item)) return { refused: `a location is ${LOCATION_ITEM_SHAPE}`, item };
  const read = readProofItem(item);
  return 'refused' in read ? { ...read, item: `${read.item} (or ${LOCATION_ITEM_SHAPE})` } : read;
}

function readAnswers(
  spec: RoleSpec,
  fields: Fields,
  noteIds: readonly string[] | null,
): { findings: Finding[]; previous: PreviousAnswer[] } | Refusal {
  if (spec.findingPrefix === null) return { findings: [], previous: [] };
  const findings = readFindings(itemsOf(fields[FINDINGS_KEY]), spec.findingPrefix);
  if ('refused' in findings) return { refused: `findings: ${findings.refused}` };
  const previous = readPrevious(itemsOf(fields[PREVIOUS_KEY]), noteIds);
  if ('refused' in previous) return previous;
  const unlisted = unlistedProblem(previous, findings);
  return unlisted === null ? { findings, previous } : { refused: unlisted };
}
