import { createBoard, listSeen } from '../board.ts';
import type { Card } from '../board.ts';
import { redact } from '../events.ts';
import { resolveWatchList } from '../watch-list.ts';
import { COLUMN } from '../workflow.ts';
import { WatchRefused } from './refusals.ts';
import type { Ctx, CycleOptions, Memo, Options } from './types.ts';
import { rightsProblem } from './bot-rights.ts';
import { forbidden, isForbidden, skip } from './forbidden.ts';
import { openClone } from './clone.ts';
import type { Cloned } from './clone.ts';

export function noteUntyped(o: Options, m: Memo, cards: Card[]) {
  for (const c of cards.filter((x) => x.type === null && x.column === COLUMN.ready && !m.untyped.has(x.id))) {
    m.untyped.add(c.id);
    o.post(`watch: note — card ${c.ticket} is in Ready without a type: label; it won't be built`);
  }
}

// A board skipped for the bot's rights, or whose clone isn't ready, is said once and left out of this cycle.
export async function openBoards(o: CycleOptions, m: Memo) {
  const ctxs: Ctx[] = [];
  const seen = new Set();
  const { boards, problems } = resolveWatchList(o.watch, await listSeen(o.client));
  for (const problem of problems) o.post(`watch: bad entry — ${problem}`);
  if (problems.length) {
    const n = problems.length;
    throw new WatchRefused(
      `the watch list in ~/.config/temper/watch.json has ${n} bad ${n === 1 ? 'entry' : 'entries'}; ` +
        'fix it with temper boards',
    );
  }
  for (const project of boards) {
    seen.add(project.id);
    const name = `${project.name} (${project.github})`;
    const why = await rightsProblem(o, m, project.workspaceId);
    if (why) {
      skip(o, m, project.id, name, why);
      continue;
    }
    const opened = openClone(o, project);
    if (opened.problem) {
      if (m.waiting.get(project.id) !== opened.problem) o.post(`watch: waiting — ${name}: ${opened.problem}`);
      m.waiting.set(project.id, opened.problem);
      m.skipped.set(project.id, {
        name,
        reason: redact(opened.problem, o.secrets()),
        passes: opened.passes ?? false,
        fix: opened.fix ?? null,
      });
      continue;
    }
    m.waiting.delete(project.id);
    const board = createBoard({
      client: o.client,
      projectId: project.id,
      workspaceId: project.workspaceId,
      events: o.post,
      fetch: o.fetch,
    });
    let cards: Card[];
    try {
      cards = await board.listCards();
    } catch (err) {
      if (!isForbidden(err)) throw err;
      forbidden(o, m, { projectId: project.id, workspaceId: project.workspaceId, name });
      continue;
    }
    m.skipped.delete(project.id);
    ctxs.push({ projectId: project.id, workspaceId: project.workspaceId, name, board, ...(opened as Cloned), cards });
  }
  for (const id of m.waiting.keys()) if (!seen.has(id)) m.waiting.delete(id);
  for (const id of m.skipped.keys()) if (!seen.has(id)) m.skipped.delete(id);
  return ctxs;
}

export async function refresh(ctx: Ctx) {
  ctx.cards = await ctx.board.listCards();
}
