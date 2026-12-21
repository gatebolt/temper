// What the Flow lead keeps in flow.json between watchers: the starts left waiting and the sessions running. A new
// watcher takes them up as each card's board is read; a session it finds gone is its card's died event.
import type { Card } from '../board.ts';
import type { CycleOptions, Ctx } from '../watch/options.ts';
import { type CardEvent, findCard, type Flow, type StartAction } from './flow-lead-events.ts';
import { interrupted, type Running, runningRecord } from './flow-lead-session.ts';
import { loadPending, type Pending, type PendingRunning, savePending, takeLandings } from './pending.ts';

export type Queued = { ctx: Ctx; card: Card; action: StartAction };
export type Saved = Pick<Pending, 'queued' | 'running'>;
// What a watcher holds of the saved entries: the starts it queued, and what still waits for a board to be read.
type Held = { queued: Queued[]; saved: Saved | null };
// A died event for a session an earlier watcher left running, with the record it came from.
type TakenUp = CardEvent & { record?: PendingRunning };

// The card a saved entry names, on a board read this cycle; a card gone is said once.
function cardOf(f: Flow, ctxs: Ctx[], ref: { projectId: string; cardId: string }) {
  const found = findCard(ctxs, ref);
  if (!found) f.o.noteOnce(`watch: note — card ${ref.cardId} waited for the Flow lead but is not on a board read now`);
  return found;
}

// What landings led to, from the state folder: QA on a finished Epic or Initiative, a conflict, a failed land.
export const landings = (f: Flow, ctxs: Ctx[]): CardEvent[] =>
  takeLandings(f.o).flatMap((l) => {
    const found = cardOf(f, ctxs, l);
    return found ? [{ ...found, event: l.event }] : [];
  });

// The entries on a board read now, and those kept for a later cycle: a board can be skipped for a cycle or more.
function onRead<T extends { projectId: string }>(list: T[], ctxs: Ctx[]) {
  const read = (x: T) => ctxs.some((ctx) => ctx.projectId === x.projectId);
  return { now: list.filter(read), later: list.filter((x) => !read(x)) };
}

// What a stopped or crashed watcher left: its starts waiting, queued again; its sessions running, gone now, each its
// card's died event. Those whose board isn't read yet wait for a cycle that reads it.
export function takeUp(st: Held, f: Flow, ctxs: Ctx[]): TakenUp[] {
  if (!st.saved) {
    const { queued, running } = loadPending(f.o);
    st.saved = { queued, running };
  }
  const queued = onRead(st.saved.queued, ctxs);
  const running = onRead(st.saved.running, ctxs);
  st.saved = { queued: queued.later, running: running.later };
  for (const q of queued.now) {
    const found = cardOf(f, ctxs, q);
    if (found) st.queued.push({ ...found, action: q.action });
  }
  return interrupted(running.now).flatMap(({ record, event }) => {
    const found = cardOf(f, ctxs, record);
    return found ? [{ ...found, event, record }] : [];
  });
}

// A taken-up record whose handling failed waits in flow.json for the next cycle, so its wip commit is not lost.
export function putBack(st: Held, e: TakenUp) {
  if (e.record) st.saved?.running.push(e.record);
}

// What the next watcher takes up: the starts waiting, and the sessions running, with what is still saved. Written only
// when it changed.
export function saveWaiting(o: CycleOptions, st: Held, running: Running[], stopped = false) {
  const queued = st.queued.map((q) => ({ projectId: q.ctx.projectId, cardId: q.card.id, action: q.action }));
  const records = running.map((r) => ({ ...runningRecord(r), ...(stopped ? { stopped: true as const } : {}) }));
  const before = loadPending(o);
  const after = {
    ...before,
    queued: [...queued, ...(st.saved?.queued ?? [])],
    running: [...records, ...(st.saved?.running ?? [])],
  };
  if (JSON.stringify(after) !== JSON.stringify(before)) savePending(o, after);
}
