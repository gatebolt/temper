// Carries out decide's actions on one card: board writes through the write queue, git through act-git.ts, and role
// sessions through startRole. Returns the events that came back, the session it started, and a pause's end.
import { randomUUID } from 'node:crypto';
import type { Card } from '../board.ts';
import { withSection } from '../description.ts';
import { redact } from '../events.ts';
import { writePause } from '../vm/pause.ts';
import { handBack, markBlocked } from '../watch/card-state.ts';
import { baseOf } from '../watch/landing.ts';
import type { CycleOptions, Ctx, Memo } from '../watch/options.ts';
import { COLUMN, LABEL, topOf } from '../workflow.ts';
import { ensureWorktree, mergeBase, removeScratch, statusLine, wipCommit } from './act-git.ts';
import { blockedNote, bugTitle } from './display.ts';
import { startRole, type RoleSession, type RoleStep } from './role-session.ts';
import type { AgentRunner } from './runner.ts';
import type { Action, Event, Subject } from './types.ts';
import type { WriteQueue } from './write-queue.ts';

// pauseQuiet: the pause is one more in a streak already said.
export type Acted = { events: Event[]; started: RoleSession | null; pauseUntil?: string; pauseQuiet?: boolean };

type Act = {
  o: CycleOptions;
  m: Memo;
  ctx: Ctx;
  card: Card;
  q: WriteQueue;
  running: RoleSession | null;
  runner: AgentRunner | null;
  out: Acted;
};

const clean = (a: Act, text: string) => redact(text, a.o.secrets(), '[redacted]');

const subjectLine = (s: Subject) => `Investigate: ${s.role} on task ${s.task}, round ${s.round}.`;

async function startStep(a: Act, step: Omit<RoleStep, 'sessionId' | 'base'>) {
  if (!a.runner) throw new Error(`${a.card.ticket}: no runner to start the ${step.role} with`);
  const base = baseOf(a.o, a.ctx, a.card);
  const wt = ensureWorktree(a.ctx, a.card, base);
  a.o.post(clean(a, `${a.card.ticket} watch: git status before ${step.role} — ${statusLine(wt.dir)}`));
  const full: RoleStep = { ...step, sessionId: randomUUID(), base };
  a.out.started = await startRole(a.o, a.m, a.ctx, a.card, full, wt.dir, a.runner);
}

// The QA level reaches the role in its note: the prompt has no word for it.
function startNote(action: Extract<Action, { kind: 'start' }>) {
  const lines = [action.level ? `QA level: ${action.level}` : '', action.note ?? ''].filter(Boolean);
  return lines.length ? lines.join('\n\n') : undefined;
}

async function start(a: Act, action: Extract<Action, { kind: 'start' }>) {
  const { role, task, round, tier } = action;
  const text = startNote(action);
  const note = text && clean(a, text);
  await startStep(a, { role, task, round, tier, ...(note ? { note } : {}) });
}

async function investigate(a: Act, action: Extract<Action, { kind: 'investigate' }>) {
  const note = clean(a, `${action.about}\n\n${subjectLine(action.subject)}`);
  await startStep(a, { role: 'investigator', task: action.subject.task, round: 1, tier: 'standard', note });
}

// One move with one note; the card is marked Blocked and handed to whoever it waits on once the move is made.
function block(a: Act, action: Extract<Action, { kind: 'block' }>) {
  const { ctx, card } = a;
  a.q.push(async () => {
    await ctx.board.moveCard(card.id, COLUMN.blocked, clean(a, blockedNote(action.questions)));
    a.o.post(`${card.ticket} watch: blocked — ${action.questions.length} question(s) for you`);
  });
  a.q.push(async () => {
    markBlocked(a.o, card);
    await handBack(a.o, ctx, card);
  });
}

function pause(a: Act, { until, quiet }: { until?: string; quiet?: true }) {
  if (quiet) a.out.pauseQuiet = true;
  if (until) {
    a.out.pauseUntil = until;
    if (!quiet) a.o.post(`${a.card.ticket} watch: paused until ${until}`);
    return;
  }
  writePause(a.o.home, 'user', a.o.now);
  if (!quiet) a.o.post(`${a.card.ticket} watch: paused the watcher for every card; \`temper resume\` carries on`);
}

// The Initiative whose project the blocked card is in, if any: a Bug made for it goes in its tree, so it is built
// onto the project branch like any card there.
function projectOf(a: Act, ticket: string) {
  const blocked = a.ctx.cards.find((c) => c.ticket === ticket);
  const top = blocked && topOf(blocked, a.ctx.cards);
  return top?.type === 'initiative' && top.column !== COLUMN.done ? top.id : undefined;
}

// Made once, however often the write is tried; linked once made.
function bugCard(a: Act, action: Extract<Action, { kind: 'bug-card' }>) {
  const text = clean(a, action.text);
  const title = bugTitle(text) || `A bug found on ${a.card.ticket}`;
  const parent = projectOf(a, action.blocks);
  let made: Card | null = null;
  a.q.push(async () => {
    made ??= await a.ctx.board.createCard({
      type: 'bug',
      title,
      description: text,
      column: COLUMN.ready,
      ...(parent ? { parent } : {}),
    });
    await a.ctx.board.link(made.id, action.blocks, 'blocks');
  });
}

// The card becomes an epic in Backlog with the drafts as its children in Grilling, each blocking the next, for the
// user's Go. Its dependents wait on the last draft as well; its own links stay, as the epic is Done only after them.
function split(a: Act, action: Extract<Action, { kind: 'split' }>) {
  const { board, cards } = a.ctx;
  const card = a.card;
  const type = ['bug', 'chore', 'improvement'].includes(card.type ?? '') ? (card.type as string) : 'story';
  const dependents = cards.filter((c) => c.blockedBy.includes(card.id));
  const made: Card[] = [];
  a.q.push(async () => {
    for (const [i, draft] of action.drafts.entries()) {
      const [title, ...scope] = clean(a, draft).split(' — ');
      made[i] ??= await board.createCard({
        type,
        title: title.trim(),
        description: scope.join(' — ').trim(),
        column: COLUMN.grilling,
        parent: card.id,
      });
      if (i > 0) await board.link(made[i - 1].id, made[i].id, 'blocks');
    }
    const last = made.at(-1);
    if (last) for (const dependent of dependents) await board.link(last.id, dependent.id, 'blocks');
    if (card.type) await board.unlabel(card.id, `type:${card.type}`);
    await board.label(card.id, 'type:epic');
    const note = `Split into ${made.length} drafts in Grilling: move them to Ready to build them`;
    await board.moveCard(card.id, COLUMN.backlog, note);
  });
}

const newCards = (a: Act, action: Extract<Action, { kind: 'bug-card' | 'split' }>) =>
  action.kind === 'split' ? split(a, action) : bugCard(a, action);

// The review record goes on the card before the label, so the land that the label lets in reads it.
function readyToLand(a: Act, wt: Parameters<typeof removeScratch>[0], record: string | undefined) {
  removeScratch(wt, a.card.ticket);
  if (record !== undefined) {
    const body = clean(a, record);
    a.q.push(() => a.ctx.board.rewriteDescription(a.card, (text) => withSection(text, 'Review record', body)));
  }
  a.q.push(() => a.ctx.board.label(a.card.id, LABEL.readyToLand));
}

function git(a: Act, action: Extract<Action, { kind: 'merge-base' | 'wip-commit' | 'ready-to-land' }>) {
  const base = baseOf(a.o, a.ctx, a.card);
  const wt = ensureWorktree(a.ctx, a.card, base);
  if (action.kind === 'wip-commit') wipCommit(wt, a.card.ticket);
  else if (action.kind === 'merge-base') {
    if (mergeBase(wt, base) === 'conflict') a.out.events.push({ kind: 'landing-conflict' });
  } else readyToLand(a, wt, action.record);
}

type BoardWrite = Extract<Action, { kind: 'label' | 'unlabel' | 'comment' | 'move' | 'bug-card' | 'split' }>;

function boardWrite(a: Act, action: BoardWrite) {
  if (action.kind === 'bug-card' || action.kind === 'split') return newCards(a, action);
  const { board } = a.ctx;
  const id = a.card.id;
  if (action.kind === 'label') a.q.push(() => board.label(id, action.name));
  else if (action.kind === 'unlabel') a.q.push(() => board.unlabel(id, action.name));
  else if (action.kind === 'comment') a.q.push(() => board.comment(id, clean(a, action.text)));
  else if (action.kind === 'move') a.q.push(() => board.moveCard(id, action.column));
}

async function one(a: Act, action: Action) {
  switch (action.kind) {
    case 'start':
      return start(a, action);
    case 'investigate':
      return investigate(a, action);
    case 'stop':
      return a.running?.stop();
    case 'block':
      return block(a, action);
    case 'pause':
      return pause(a, action);
    case 'wait':
      return;
    case 'merge-base':
    case 'wip-commit':
    case 'ready-to-land':
      return git(a, action);
    default:
      return boardWrite(a, action);
  }
}

// Actions run in order; a git or start failure is thrown for the Flow lead to report, and board writes wait in `q`.
export async function act(
  o: CycleOptions,
  m: Memo,
  ctx: Ctx,
  card: Card,
  actions: Action[],
  q: WriteQueue,
  running: RoleSession | null,
  runner: AgentRunner | null,
): Promise<Acted> {
  const a: Act = { o, m, ctx, card, q, running, runner, out: { events: [], started: null } };
  for (const action of actions) await one(a, action);
  return a.out;
}
