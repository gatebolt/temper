import type { Card } from '../board.ts';
import { baseOf } from '../watch/project-branch.ts';
import type { Ctx, CycleOptions, Memo } from '../watch/types.ts';
import { COLUMN } from '../workflow.ts';
import type { Advance, Build } from './build.ts';
import type { CardFacts } from './card-build.ts';
import type { CardNames, CardWorktree } from './card-types.ts';
import { cardNames, namesOfBranch } from './card-worktree.ts';
import { clearRun, removeFolderOf } from './clear-run.ts';
import { isCommentRun, isQaRun } from './core/decisions/built-as.ts';
import { notStarted, withDetails } from './core/decisions/stops.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { endE2eRun } from './e2e-run.ts';
import { onBase } from './on-base.ts';
import { endProjectDesign } from './project-design.ts';
import { opened, type Cannot } from './proven-branch.ts';
import { readRepoSettings } from './repo-settings.ts';
import { letGo } from './stopped-cards.ts';
import { endUnderstanding, USER_SAYS_WHAT_TO_BUILD } from './understand-run.ts';

// The design of a project is named after the project branch, as renaming the Initiative keeps that.
function runNames(card: Card, base: string): CardNames {
  const branch = card.type === 'initiative' ? base : cardNames(card).branch;
  return namesOfBranch(card.ticket, branch.replace(/^[^/]+\//, 'run/'));
}

export async function factsOfRun(o: CycleOptions, ctx: Ctx, card: Card): Promise<CardFacts | NeedsYou> {
  const base = await baseOf(o, ctx, card);
  const settings = readRepoSettings(ctx.host, base, { needsQa: card.type === 'qa' });
  if ('refused' in settings) return notStarted(withDetails('The repo is not ready for temper', [settings.refused]));
  clearRun(o, ctx, card);
  return { names: runNames(card, base), criteria: [], settings, base };
}

// Its branch in a new folder, without the files that were left in the old one.
export function checkOutAgain({ o, names, onTeam }: Build, ctx: Ctx): CardWorktree | Cannot {
  removeFolderOf(o, ctx, names);
  return opened(onBase(ctx, onTeam.base), names);
}

// For a card whose criteria the user wrote while its comment was still to be understood.
export async function dropRunOfUser(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<void> {
  clearRun(o, ctx, card);
  await ctx.board.moveCard(card.id, COLUMN.ready, USER_SAYS_WHAT_TO_BUILD);
  letGo(m, card.id);
  ctx.dirty = true;
}

function endOf({ progress: { events } }: Build): (build: Build, ctx: Ctx) => Promise<Advance | null> {
  if (isQaRun(events)) return endE2eRun;
  return isCommentRun(events) ? endUnderstanding : endProjectDesign;
}

export async function endRun(build: Build, ctx: Ctx): Promise<Advance> {
  const notDone = await endOf(build)(build, ctx);
  if (notDone !== null) return notDone;
  clearRun(build.o, ctx, build.card);
  return { phase: { kind: 'finished' } };
}
