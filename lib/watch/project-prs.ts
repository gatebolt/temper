import type { Card } from '../board.ts';
import { openProjectPr } from '../land.ts';
import { prStore } from '../prs.ts';
import { COLUMN, LABEL } from '../workflow.ts';
import { firstLine } from './text.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';
import { loadCardState } from './card-state.ts';
import { projectBranchOf } from './project-branch.ts';

const hasPrLine = (card: Card) => /^PR: /m.test(card.description);

export async function openProjectPrFor(o: CycleOptions, m: Memo, ctx: Ctx, initiative: Card) {
  try {
    const branch = projectBranchOf(o, ctx, initiative);
    if (!branch) {
      o.noteOnce(`watch: note — ${initiative.ticket} is wrapped, but ${ctx.host.repo} has no project branch for it`);
      return;
    }
    const pr = await openProjectPr({
      initiative,
      board: ctx.board,
      host: ctx.host,
      branch,
      prs: prStore(o.paths.prs),
      projectId: ctx.projectId,
      sessions: loadCardState(o, initiative).sessions,
      version: m.version,
    });
    o.post(`${initiative.ticket} watch: project PR — ${pr.url}`);
    ctx.dirty = true;
  } catch (err) {
    o.post(`watch: note — opening the project PR for ${initiative.ticket} failed: ${firstLine(err)}`);
  }
}

export async function projectPrs(o: CycleOptions, m: Memo, ctx: Ctx) {
  const wrapped = ctx.cards.filter(
    (c) => c.type === 'initiative' && c.column !== COLUMN.done && c.labels.includes(LABEL.wrapped) && !hasPrLine(c),
  );
  for (const initiative of wrapped) await openProjectPrFor(o, m, ctx, initiative);
}
