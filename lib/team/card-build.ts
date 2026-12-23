import type { Card } from '../board.ts';
import { composeProjectFor, removeComposeProject } from '../docker-cleanup.ts';
import { prStore } from '../prs.ts';
import type { Ctx, CurrentCard, CycleOptions, Memo } from '../watch/types.ts';
import { COLUMN } from '../workflow.ts';
import { backup } from './backup.ts';
import {
  advance,
  blocked,
  endRole,
  save,
  type Build,
  type Ending,
  type Phase,
  type RunningPhase,
} from './build-phases.ts';
import { cardTicket } from './card-ticket.ts';
import type { CardNames } from './card-worktree.ts';
import { notStarted, stopped, withDetails } from './core/decisions/stops.ts';
import { workerInWords } from './core/parties.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { newStory } from './core/ticket/story.ts';
import { failureForTheWatcher } from './failures.ts';
import { keepLog } from './local-files.ts';
import type { RepoSettings } from './repo-settings.ts';
import { accountFor } from './session-accounts.ts';
import { sessionFiles } from './session-files.ts';
import { reasonOf } from './session-result.ts';

export type CardBuild = {
  readonly card: Card;
  backUp(): Promise<void>;
  tick(ctx: Ctx): Promise<'working' | 'moved-on' | 'finished'>;
  stop(ctx: Ctx, why: NeedsYou): Promise<void>;
  // Whether a role or an install, or anything one of them started, is still there.
  isRunning(): boolean;
  current(): CurrentCard;
};
export type CardFacts = { names: CardNames; criteria: string[]; settings: RepoSettings };

type Held = Build & { process: { running(): boolean } | null; mustStop: NeedsYou | null };

const WAITS_FOR_THE_NEXT_TICK: readonly Phase['kind'][] = ['installing', 'between', 'running'];

export function cardBuild(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, facts: CardFacts): CardBuild {
  const build = newBuild(o, m, ctx, card, facts);
  return {
    card,
    isRunning: () => build.process?.running() ?? false,
    current: () => ({
      ticket: card.ticket,
      phase: phaseInWords(build.phase),
      startedAt: new Date(build.ticket.story().startedAt).toISOString(),
    }),
    async backUp() {
      if (build.phase.kind !== 'finished') pushCommits(build);
    },
    async tick(newest) {
      if (build.phase.kind === 'finished') return 'finished';
      const listed = newest.cards.find(({ id }) => id === card.id);
      if (listed === undefined) {
        await abandon(build, newest);
        return 'finished';
      }
      const ending = whyToEnd(build, listed.column);
      if (ending !== null) await giveUp(build, newest, ending);
      return goOn(build, newest);
    },
    stop: (newest, why) => stop(build, newest, why),
  };
}

function newBuild(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, { names, criteria, settings }: CardFacts): Held {
  const { ticket, slug, branch } = names;
  return {
    ...{ o, m, card, names, branch },
    installCommand: settings.install,
    ticket: cardTicket(o, ctx.board, card, newStory(o.now())),
    files: sessionFiles(o, ctx.board, card),
    onTeam: { ticket, slug, base: ctx.main, criteria, gates: settings.gates, designFiles: null },
    progress: { plan: null, rounds: [], baseMerged: false, scratchCleared: false },
    phase: { kind: 'claiming' },
    startBackup: (worktree) => backup(ctx, card, worktree, prStore(o.paths.prs), o.secrets),
    ...{ worktree: null, backup: null, prUrl: null, process: null, mustStop: null },
  };
}

async function goOn(build: Held, ctx: Ctx): Promise<'working' | 'moved-on' | 'finished'> {
  for (;;) {
    const before = build.phase;
    try {
      enter(build, await advance(build, ctx));
    } catch (err) {
      await takeFailure(build, ctx, err);
    }
    const { kind } = build.phase;
    if (kind === 'finished') return 'finished';
    if (build.phase === before) return 'working';
    if (WAITS_FOR_THE_NEXT_TICK.includes(kind)) return 'moved-on';
  }
}

function enter(build: Held, phase: Phase): void {
  build.phase = phase;
  if (phase.kind === 'installing') build.process = phase.install;
  if (phase.kind === 'running') build.process = phase.session;
  // The last commits are not left on the VM alone.
  if (phase.kind === 'closing' && phase.ending.kind === 'block') pushCommits(build);
}

async function takeFailure(build: Held, ctx: Ctx, err: unknown): Promise<void> {
  const { phase, o, branch } = build;
  const forTheWatcher = failureForTheWatcher(err);
  if (forTheWatcher !== null) throw forTheWatcher;
  if (phase.kind === 'closing') throw err;
  const happened = withDetails(whatFailed(phase, o.paths.state), [reasonOf(err, o)]);
  const needs = build.worktree === null ? notStarted(happened) : stopped(happened, branch);
  if (phase.kind === 'saving' && phase.ending !== null) enter(build, { kind: 'closing', ending: phase.ending });
  else if (phase.kind === 'claiming' || phase.kind === 'saving') enter(build, blocked(needs));
  else await giveUp(build, ctx, { kind: 'block', needs });
}

function whatFailed(phase: Phase, stateFolder: string): string {
  if (phase.kind !== 'saving') return 'temper could not go on with the card';
  const who = workerInWords(phase.role.round.step);
  return `temper could not put the history of ${who} on the card, and keeps it in ${stateFolder}`;
}

function whyToEnd({ phase, mustStop }: Held, column: string): Ending | null {
  if (!mayBeIn(phase, column)) return { kind: 'leave', column };
  return mustStop === null || phase.kind === 'closing' ? null : { kind: 'block', needs: mustStop };
}

// A move that Kaneo made and could not confirm is temper's own, not the user's.
function mayBeIn(phase: Phase, column: string): boolean {
  if (column === COLUMN.inProgress) return true;
  if (phase.kind === 'claiming') return column === COLUMN.ready;
  return phase.kind === 'closing' && (phase.ending.kind === 'leave' || column === COLUMN.blocked);
}

async function giveUp(build: Held, ctx: Ctx, ending: Ending): Promise<void> {
  const { phase } = build;
  if (phase.kind === 'running') {
    await phase.session.stop();
    enter(build, endRole(build, ctx, phase, ending));
  } else if (phase.kind === 'saving') {
    enter(build, { ...phase, ending });
  } else if (phase.kind === 'claiming') {
    enter(build, { kind: 'finished' });
  } else {
    if (phase.kind === 'installing') await phase.install.stop();
    enter(build, { kind: 'closing', ending });
  }
}

async function stop(build: Held, ctx: Ctx, why: NeedsYou): Promise<void> {
  if (build.phase.kind === 'finished') return;
  const listed = ctx.cards.find(({ id }) => id === build.card.id);
  if (listed === undefined) return abandon(build, ctx);
  const ending = whyToEnd(build, listed.column) ?? { kind: 'block', needs: why };
  if (build.phase.kind !== 'closing' || ending.kind === 'leave') await giveUp(build, ctx, ending);
  await saveWhatGoes(build, ctx, ending);
  if (build.phase.kind === 'closing') enter(build, await advance(build, ctx));
}

async function saveWhatGoes(build: Held, ctx: Ctx, ending: Ending): Promise<void> {
  const { phase, o, card } = build;
  if (phase.kind !== 'saving') return;
  try {
    enter(build, await save(build, ctx, phase, { isLastChance: true }));
  } catch (err) {
    o.post(`${card.ticket} watch: note — ${whatFailed(phase, o.paths.state)}: ${reasonOf(err, o)}`);
    enter(build, { kind: 'closing', ending });
  }
}

// Nothing more can go on a card that was deleted.
async function abandon(build: Held, ctx: Ctx): Promise<void> {
  const { phase, o, card } = build;
  if (phase.kind === 'installing') await phase.install.stop();
  if (phase.kind === 'running') await stopUnsaved(build, ctx, phase);
  if (phase.kind === 'saving') keepLog(o, phase.role.round.order.invocation);
  enter(build, { kind: 'finished' });
  o.post(`${card.ticket} watch: note — deleted from the board; what its last role did is in ${o.paths.state}`);
}

async function stopUnsaved({ o, m, card }: Held, ctx: Ctx, { round, session }: RunningPhase): Promise<void> {
  await session.stop();
  const { invocation } = round.order;
  keepLog(o, invocation);
  removeComposeProject(composeProjectFor(card.ticket, 'card'), { env: o.env });
  const ended = session.poll();
  if (ended.state === 'running') return;
  const outcome = `${workerInWords(round.step)}: its card was deleted`;
  accountFor(o, card, { sessionId: invocation.sessionId, repo: ctx.host.repo, temper: m.version, outcome, ended });
}

function pushCommits(build: Held): void {
  const { o, card, branch } = build;
  if (build.backup === null) return;
  const refuse = (what: string, reason: string) => {
    build.mustStop ??= stopped(withDetails(what, [reason]), branch);
  };
  try {
    const { prUrl, waiting, refused } = build.backup.run();
    build.prUrl = prUrl;
    if (refused !== null) refuse("GitHub refused the card's commits", refused);
    if (waiting !== null) {
      o.noteOnce(`${card.ticket} watch: note — the newest commits are not on GitHub yet: ${waiting}`);
    }
  } catch (err) {
    refuse("temper could not back up the card's commits", reasonOf(err, o));
  }
}

function phaseInWords(phase: Phase): string {
  switch (phase.kind) {
    case 'claiming':
    case 'claimed':
      return 'getting ready';
    case 'installing':
      return 'the install';
    case 'ordered':
    case 'announced':
    case 'running':
      return workerInWords(phase.round.step);
    case 'saving':
      return workerInWords(phase.role.round.step);
    case 'between':
      return 'between two steps';
    case 'closing':
    case 'finished':
      return 'stopping';
  }
}
