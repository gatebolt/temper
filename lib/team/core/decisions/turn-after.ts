import { docsCriterionLine } from '../docs-criteria.ts';
import { endsAsAnswer, isAnswered } from '../roles/answer.ts';
import { COMMENTS, commentAnswerItem } from '../roles/comment-answers.ts';
import { DOCS_ANSWERS } from '../roles/docs-answers.ts';
import { DIFFERENTLY } from '../roles/tech-lead.ts';
import type { Fields } from '../types.ts';
import type { CardEvent, Progress } from './history.ts';
import { isForUser, nextStep, type Step, type StepForUser } from './next-step.ts';
import type { RoleStep } from './role-step.ts';

// What comes next when the step passes. Null after landing or the end of a run, when the user is asked, and after a role
// whose report names the next step: an Investigator who looks for a root cause, and a Tech lead who is to write the plan.
export function turnAfter({ plan, events }: Progress, step: Step): Step | null {
  if (step.kind === 'land' || step.kind === 'end-run' || isForUser(step)) return null;
  if (step.kind === 'run' && (looksForRootCause(step) || isPlanUnwritten(plan, step))) return null;
  return nextStep({ plan, events: [...events, passed(step)] });
}

export function looksForRootCause({ note }: RoleStep): boolean {
  return note?.reason === 'root-cause';
}

function isPlanUnwritten(plan: Progress['plan'], { role, note, builtAs }: RoleStep): boolean {
  if (builtAs.type === 'comment') return false;
  return role === 'tech-lead' && !looksAtFix(note) && (plan === null || note?.reason === 'plan-piece');
}

function looksAtFix(note: RoleStep['note']): boolean {
  return note?.reason === 'fix-did-not-help';
}

function passed(step: Exclude<Step, StepForUser | { kind: 'land' | 'end-run' }>): CardEvent {
  switch (step.kind) {
    case 'merge-base':
      return { kind: 'base-merged' };
    case 'clear-scratch':
      return { kind: 'scratch-cleared' };
    case 'drop-piece':
      return { kind: 'piece-dropped', ticket: step.piece.ticket ?? '', tasks: step.tasks, undone: null };
    case 'run': {
      const { role, task, round, note } = step;
      const report = { sessionId: '', summary: '', fields: passedFields(step), proof: [], findings: [], previous: [] };
      const handoff = { ...report, kind: 'done', role, task, round } as const;
      const kind = endsAsAnswer(note) ? 'answered' : 'round';
      return { kind, handoff, startCommit: '', endCommit: '' };
    }
  }
}

function passedFields({ role, note, docsCriteria }: RoleStep): Fields {
  if (isAnswered(note)) return { answer: '', recommendation: '', research: '' };
  if (looksAtFix(note)) return { [DIFFERENTLY.key]: '' };
  if (docsCriteria.length > 0) return { [DOCS_ANSWERS.key]: docsCriteria.map(docsCriterionLine) };
  if (role === 'engineer' || note?.reason !== 'changes-requested') return {};
  const answers = note.comments.map(({ n }) => commentAnswerItem({ n, kind: 'change', words: 'it is changed' }));
  return { [COMMENTS.key]: answers };
}
