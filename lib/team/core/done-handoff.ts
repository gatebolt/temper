import { readFindings, readPrevious } from './findings.ts';
import { itemsOf } from './handoff-lines.ts';
import { findingIdsOf } from './note.ts';
import { readProofItem } from './proof.ts';
import type { CommandProof, DoneHandoff, Fields, Finding, HandoffFacts, HandoffName, KeyRule, PreviousAnswer, Refusal, RoleSpec } from './types.ts';

export function readDoneHandoff(spec: RoleSpec, name: HandoffName, written: Fields, facts: HandoffFacts): DoneHandoff | Refusal {
  const noteIds = findingIdsOf(facts.note);
  const roleRules = spec.keys(facts);
  const rules = [...roleRules, ...findingRules(spec, roleRules, noteIds)];
  const fields = written.findings === NONE ? { ...written, findings: [NONE] } : written;
  const problem = firstRuleProblem(fields, rules);
  if (problem !== null) return { refused: problem };
  const proof = readProof(rules, fields);
  if ('refused' in proof) return proof;
  const answers = readAnswers(spec, fields, noteIds);
  if ('refused' in answers) return answers;
  const handoff: DoneHandoff = { ...name, kind: 'done', fields, proof: proof.commands, ...answers };
  const refusal = spec.check(handoff, facts);
  return refusal === null ? handoff : { refused: refusal };
}

const NONE = 'none';

function findingRules(spec: RoleSpec, roleRules: readonly KeyRule[], noteIds: readonly string[]): KeyRule[] {
  if (spec.findingPrefix === null) return [];
  const roleHasFindingsRule = roleRules.some(({ key }) => key === 'findings');
  const findings: KeyRule[] = roleHasFindingsRule ? [] : [{ key: 'findings', shape: 'list', required: true }];
  return noteIds.length === 0 ? findings : [...findings, { key: 'previous', shape: 'list', required: true }];
}

function firstRuleProblem(fields: Fields, rules: readonly KeyRule[]): string | null {
  return unknownKeysProblem(fields, rules) ?? rules.map((rule) => ruleProblem(rule, fields[rule.key])).find((found) => found !== null) ?? null;
}

function unknownKeysProblem(fields: Fields, rules: readonly KeyRule[]): string | null {
  const known = rules.map(({ key }) => key);
  const unknown = Object.keys(fields).filter((key) => !known.includes(key));
  if (unknown.length === 0) return null;
  return `${unknown.length === 1 ? 'unknown key' : 'unknown keys'} ${unknown.join(', ')}; the keys are ${known.join(', ')}`;
}

function ruleProblem(rule: KeyRule, value: Fields[string] | undefined): string | null {
  if (value === undefined) return rule.required ? `${rule.key} is missing, expected ${shapeOf(rule)}` : null;
  if (!hasShape(value, rule.shape)) return `${rule.key}: expected ${shapeOf(rule)}`;
  const { choices } = rule;
  if (choices === undefined) return null;
  const outside = itemsOf(value).find((item) => !choices.includes(item));
  return outside === undefined ? null : `${rule.key}: ${outside} is not one of ${choices.join('|')}`;
}

function hasShape(value: Fields[string], shape: KeyRule['shape']): boolean {
  return shape === 'value-or-list' || (typeof value === 'string') === (shape === 'value');
}

function shapeOf({ key, shape }: KeyRule): string {
  const asValue = `"${key}: <value>"`;
  const asList = `"${key}:" then "- <item>" lines`;
  if (shape === 'value') return asValue;
  return shape === 'list' ? asList : `${asValue} or ${asList}`;
}

function readProof(rules: readonly KeyRule[], fields: Fields): { commands: CommandProof[] } | Refusal {
  const commands: CommandProof[] = [];
  for (const { key, proof: mustExit } of rules) {
    if (mustExit === undefined) continue;
    for (const item of itemsOf(fields[key])) {
      const read = readProofItem(item);
      if ('refused' in read) return { refused: `${key}: ${read.refused}` };
      commands.push({ key, command: read.command, mustExit });
    }
  }
  return { commands };
}

function readAnswers(spec: RoleSpec, fields: Fields, noteIds: readonly string[]): { findings: Finding[]; previous: PreviousAnswer[] } | Refusal {
  if (spec.findingPrefix === null) return { findings: [], previous: [] };
  const findings = readFindings(itemsOf(fields.findings), spec.findingPrefix);
  if ('refused' in findings) return { refused: `findings: ${findings.refused}` };
  const previous = readPrevious(itemsOf(fields.previous), noteIds);
  return 'refused' in previous ? previous : { findings, previous };
}
