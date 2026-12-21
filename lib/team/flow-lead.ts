// The Flow lead: on every watcher cycle it looks at the role sessions it started, turns what happened into events,
// lets decide choose and act carry it out, and claims the next card when nothing is being built. It never waits on a
// session: a session's end is found by a later tick's poll.
import type { Card } from '../board.ts';
import { readPause } from '../vm/pause.ts';
import { assignBot, refreshTimeAndCost } from '../watch/card-state.ts';
import { baseOf } from '../watch/landing.ts';
import type { CycleOptions, Ctx, Memo } from '../watch/options.ts';
import { firstLine } from '../watch/options.ts';
import { DEFAULT_TEAM_SETTINGS } from '../watch/settings.ts';
import { asPicked } from '../watch/status.ts';
import { COLUMN, LABEL, epicRollUp, pickAcross } from '../workflow.ts';
import { act } from './act.ts';
import {
  answers,
  type CardEvent,
  type Flow,
  handleSafely,
  isParked,
  readFlag,
  reviewTicks,
  type StartAction,
} from './flow-lead-events.ts';
import {
  endedEvent,
  interrupted,
  lookEnded,
  quietStretch,
  recordStart,
  runningRecord,
  type Running,
  sayDeleted,
  sayStopped,
} from './flow-lead-session.ts';
import { recordStarted } from './counters-store.ts';
import { loadPending, type Pending, savePending, takeLandings } from './pending.ts';
import type { RoleSession } from './role-session.ts';
import { claudeCodeRunner } from './runners/claude-code.ts';
import type { TeamSettings } from './types.ts';
import { createWriteQueue, type WriteQueue } from './write-queue.ts';

export type FlowLead = {
  // 'ran' when a session runs, or anything was started, ended or decided this tick.
  tick(o: CycleOptions, m: Memo, ctxs: Ctx[], hold: { held: boolean }): Promise<'ran' | 'idle'>;
  running(): RoleSession | null;
  stopAll(o: CycleOptions, m: Memo): Promise<void>;
};

type Queued = { ctx: Ctx; card: Card; action: StartAction };
type Saved = Pick<Pending, 'queued' | 'running'>;

type State = {
  settings: TeamSettings;
  running: Running[];
  queued: Queued[];
  paused: CardEvent[];
  pauseUntil: number | null;
  q: WriteQueue | null;
  dropped: number;
  // What an earlier watcher left in flow.json for cards on boards not read yet; null until flow.json is read.
  saved: Saved | null;
};

// The queue's waits are its own, never cut short by a stop, and keep no process alive.
const plainSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms).unref();
  });

const isBuilding = (r: Running) => r.started.role !== 'investigator';

function startedOf(action: StartAction) {
  if (action.kind === 'start') {
    const { role, task, round, tier, reason } = action;
    return { role, task, round, tier, reason };
  }
  return {
    role: 'investigator' as const,
    task: action.subject.task,
    round: 1,
    tier: 'standard' as const,
    reason: action.about,
  };
}

// What status.json says of the session being built, or of the Investigator when it runs alone.
function showSession(m: Memo, st: State, now: number) {
  const r = st.running.find(isBuilding) ?? st.running[0];
  if (!r) {
    m.roleSession = null;
    if (m.current?.phase !== 'land') m.current = null;
    return;
  }
  const poll = r.session.poll(now);
  const at = (ms: number) => new Date(ms).toISOString();
  const { role, task, round, tier } = r.started;
  m.roleSession = {
    ticket: r.card.ticket,
    role,
    task,
    round,
    tier,
    model: r.session.model,
    startedAt: at(r.session.startedAt),
    lastActivityAt: at(poll.state === 'running' ? poll.lastActivityAt : r.session.startedAt),
  };
  m.current = { ticket: r.card.ticket, phase: role, startedAt: at(r.session.startedAt) };
}

type Ctl = { st: State; f: Flow; held: () => boolean };

// Never two building sessions, and at most one Investigator beside one; anything else waits for a later tick.
async function startOrQueue(c: Ctl, ctx: Ctx, card: Card, action: StartAction) {
  const { st, f } = c;
  const investigator = action.kind === 'investigate';
  const free = investigator ? !st.running.some((r) => !isBuilding(r)) : !st.running.some(isBuilding);
  st.queued = st.queued.filter((x) => x.card.id !== card.id || x.action.kind !== action.kind);
  if (c.held() || !free) {
    st.queued.push({ ctx, card, action });
    return;
  }
  const acted = await act(f.o, f.m, ctx, card, [action], f.q, null, f.runner);
  if (!acted.started) return;
  const started = startedOf(action);
  st.running.push({ session: acted.started, ctx, card, started, quietFor: null, lookedAt: null });
  recordStart(f.o, card, acted.started.sessionId);
  const { role, task, round } = started;
  recordStarted(f.o, ctx, card.ticket, { sessionId: acted.started.sessionId, role, task, round });
  f.o.post(
    `${card.ticket} watch: ${started.role} — task ${started.task}, round ${started.round}, ` +
      `${started.tier} (${acted.started.model})`,
  );
}

// The quiet event for a running session, once per quiet stretch; its key is renewed as it runs.
async function watchRunning(c: Ctl, r: Running, lastActivityAt: number, now: number): Promise<CardEvent | null> {
  await c.f.o.keys.maybeSwapSessionKey(r.session.sessionId);
  const minutes = quietStretch(r, lastActivityAt, now, c.st.settings.quietMinutes);
  return minutes === null ? null : { ctx: r.ctx, card: r.card, event: { kind: 'quiet', minutes } };
}

// A session whose card the user moved to Backlog or Done is stopped; its end is then decided as parked.
async function stopIfParked(f: Flow, r: Running) {
  const ctx = f.m.ctxs?.find((x) => x.projectId === r.ctx.projectId);
  const card = ctx?.cards.find((x) => x.id === r.card.id);
  if (!card || !isParked(card)) return;
  f.o.post(`${card.ticket} watch: moved to ${card.column} — stopping its ${r.started.role}`);
  await r.session.stop();
}

// Each session's end becomes an event, on its card as the board shows it now.
async function pollAll(c: Ctl): Promise<CardEvent[]> {
  const { st, f } = c;
  const found: CardEvent[] = [];
  for (const r of [...st.running]) {
    await stopIfParked(f, r);
    const now = f.o.now();
    const p = r.session.poll(now);
    if (p.state === 'running') {
      const quiet = await watchRunning(c, r, p.lastActivityAt, now);
      if (quiet) found.push(quiet);
      continue;
    }
    st.running.splice(st.running.indexOf(r), 1);
    lookEnded(st.running, r, now);
    const ctx = f.m.ctxs?.find((x) => x.projectId === r.ctx.projectId) ?? r.ctx;
    const card = ctx.cards.find((x) => x.id === r.card.id);
    if (!card) sayDeleted(f.o, f.m, r, p);
    else found.push({ ctx, card, event: await endedEvent(f.o, f.m, { ...r, ctx, card }, p) });
  }
  return found;
}

// A pause from a usage limit holds every start until its time; its end is said once, and its cards go on.
function pauseOver({ st, f }: Ctl): CardEvent[] {
  if (st.pauseUntil !== null && f.o.now() >= st.pauseUntil) {
    // Both copies: the tick's own would otherwise put the ended pause back after its next event.
    st.pauseUntil = null;
    f.pauseUntil = null;
    f.o.post('watch: pause ended — the usage limit has reset');
  }
  if (st.pauseUntil !== null || readPause(f.o.home)) return [];
  return st.paused.splice(0);
}

// A card is worked on In Progress; an Epic's or Initiative's QA on landed work runs whatever its column, Testing or
// Done included, unless the card waits on the user.
const stillWanted = (card: Card) =>
  card.column === COLUMN.inProgress ||
  ((card.type === 'epic' || card.type === 'initiative') && card.column !== COLUMN.blocked);

// A start left waiting goes first, if its card is still being worked on. Returns whether there was one.
async function startQueued(c: Ctl, ctxs: Ctx[]) {
  const next = c.st.queued.shift();
  if (!next) return false;
  const ctx = ctxs.find((x) => x.projectId === next.ctx.projectId) ?? next.ctx;
  const card = ctx.cards.find((x) => x.id === next.card.id);
  if (!card || !stillWanted(card)) return true;
  await startOrQueue(c, ctx, card, next.action).catch((err) =>
    c.f.o.noteOnce(`${card.ticket} watch: note — ${next.action.kind} not started: ${firstLine(err)}`),
  );
  return true;
}

async function rollUpStart(ctx: Ctx, card: Card) {
  if (!card.parentId) return;
  const parent = ctx.cards.find((x) => x.id === card.parentId);
  // The card about to start is enough to roll its epic up.
  const to = epicRollUp(parent, [{ ...card, column: COLUMN.inProgress }]);
  if (to) await ctx.board.moveCard((parent as Card).id, to, `Rolled up: #${card.number} has started`);
}

// The next card across the boards, in today's order: In Progress first, then Ready. An Epic is only ever QA'd on
// its landed work, so it is never claimed. A card whose base branch can't be made is left where it is.
async function claim(f: Flow, ctxs: Ctx[], touched: Set<string>) {
  // Held back as if ready to land, so the pick passes them over while their trees still count.
  const held = (card: Card) => card.type === 'epic' || touched.has(card.id);
  const holdBack = (card: Card) => (held(card) ? { ...card, labels: [...card.labels, LABEL.readyToLand] } : card);
  const boards = ctxs.map((x) => ({ projectId: x.projectId, cards: asPicked(f.o, x.cards).map(holdBack) }));
  const picked = pickAcross(boards, f.m.lastBoard);
  if (!picked) return false;
  f.m.lastBoard = picked.projectId;
  const ctx = ctxs.find((x) => x.projectId === picked.projectId) as Ctx;
  let card = ctx.cards.find((x) => x.id === picked.card.id) as Card;
  try {
    baseOf(f.o, ctx, card);
  } catch (err) {
    f.o.noteOnce(`watch: note — ${card.ticket} can't start: its base branch on ${ctx.host.repo}: ${firstLine(err)}`);
    return false;
  }
  if (card.column === COLUMN.ready) {
    await rollUpStart(ctx, card);
    await ctx.board.moveCard(card.id, COLUMN.inProgress, 'Claimed: the watcher is building it');
    card = { ...card, column: COLUMN.inProgress };
    await assignBot(f.o, ctx, card);
  }
  await handleSafely(f, { ctx, card, event: { kind: 'claimed' } });
  return true;
}

// The card a saved entry names, on a board read this cycle; a card gone is said once.
function cardOf(f: Flow, ctxs: Ctx[], { projectId, cardId }: { projectId: string; cardId: string }) {
  const ctx = ctxs.find((x) => x.projectId === projectId);
  const card = ctx?.cards.find((x) => x.id === cardId);
  if (!ctx || !card)
    f.o.noteOnce(`watch: note — card ${cardId} waited for the Flow lead but is not on a board read now`);
  return ctx && card ? { ctx, card } : null;
}

// What landings led to, from the state folder: QA on a finished Epic or Initiative, a conflict, a failed land.
const landings = (f: Flow, ctxs: Ctx[]): CardEvent[] =>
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
function takeUp({ st, f }: Ctl, ctxs: Ctx[]): CardEvent[] {
  st.saved ??= { queued: loadPending(f.o).queued, running: loadPending(f.o).running };
  const queued = onRead(st.saved.queued, ctxs);
  const running = onRead(st.saved.running, ctxs);
  st.saved = { queued: queued.later, running: running.later };
  for (const q of queued.now) {
    const found = cardOf(f, ctxs, q);
    if (found) st.queued.push({ ...found, action: q.action });
  }
  return interrupted(running.now).flatMap(({ record, event }) => {
    const found = cardOf(f, ctxs, record);
    return found ? [{ ...found, event }] : [];
  });
}

// What the next watcher takes up: the starts waiting, and the sessions running, with what is still saved.
function saveWaiting(o: CycleOptions, st: State, running: Running[], stopped = false) {
  const queued = st.queued.map((q) => ({ projectId: q.ctx.projectId, cardId: q.card.id, action: q.action }));
  const records = running.map((r) => ({ ...runningRecord(r), ...(stopped ? { stopped: true as const } : {}) }));
  savePending(o, {
    ...loadPending(o),
    queued: [...queued, ...(st.saved?.queued ?? [])],
    running: [...records, ...(st.saved?.running ?? [])],
  });
}

// Waits for the board writes, unless the watcher stops; the writes dropped as refused for good are said once each.
async function flush({ st, f }: Ctl) {
  const q = f.q;
  let onAbort = () => {};
  const stopped = new Promise<void>((resolve) => {
    onAbort = () => resolve();
    if (f.o.signal?.aborted) resolve();
    f.o.signal?.addEventListener('abort', onAbort, { once: true });
  });
  await Promise.race([q.flush(), stopped]);
  f.o.signal?.removeEventListener('abort', onAbort);
  const failed = q.failed();
  for (const w of failed.slice(st.dropped)) f.o.post(`watch: write dropped — ${w.error}`);
  st.dropped = failed.length;
  f.m.droppedWrites = failed.length;
}

// (1) the watchdog's flag, (2) the sessions' ends, (3) answers on Blocked cards, (4) cards a pause held; then each is
// decided and acted on, and a free slot goes to a waiting start or the next card.
async function tickWith(c: Ctl, ctxs: Ctx[]) {
  const { st, f } = c;
  const gone = takeUp(c, ctxs);
  const flag = readFlag(f, ctxs);
  const found = [...gone, ...(flag.found ? [flag.found] : []), ...(await pollAll(c)), ...(await answers(f, ctxs))];
  found.push(...pauseOver(c), ...landings(f, ctxs), ...reviewTicks(f, ctxs));
  // A review tick that finds nothing to do is no work: the PR waiting on review keeps the watcher idle.
  let busy = found.some((e) => e.event.kind !== 'tick');
  const touched = new Set<string>();
  for (const e of found) {
    touched.add(e.card.id);
    busy = (await handleSafely(f, e)) || busy;
    st.pauseUntil = f.pauseUntil;
  }
  flag.done();
  const free = () => !c.held() && !st.running.some(isBuilding);
  // Nothing is claimed while an Investigator runs, even alone: the claim would rerun the role it looks at.
  const idle = () => free() && st.running.length === 0;
  if (free() && !(await startQueued(c, ctxs)) && idle()) busy = (await claim(f, ctxs, touched)) || busy;
  await flush(c);
  // The Initiative's time and cost, once what each session's end led to is on the board.
  for (const e of found.filter((x) => x.event.kind === 'session-ended'))
    await refreshTimeAndCost(f.o, f.m, e.ctx, e.card);
  saveWaiting(f.o, st, st.running);
  return busy;
}

// The sessions stopped here stay recorded as running, marked stopped: the next watcher resumes each, counting no retry.
async function stopAll(st: State, o: CycleOptions, m: Memo) {
  const stopped = st.running.splice(0);
  for (const r of stopped) {
    await r.session.stop();
    const p = r.session.poll(o.now());
    if (p.state === 'ended') await sayStopped(o, m, r, p);
  }
  // A second stopAll (the tick's, then the shutdown's) stops nothing and must not wipe what the first one saved.
  if (st.saved && stopped.length) saveWaiting(o, st, stopped, true);
  showSession(m, st, o.now());
}

export function createFlowLead(settings: TeamSettings = DEFAULT_TEAM_SETTINGS): FlowLead {
  const st: State = {
    settings,
    running: [],
    queued: [],
    paused: [],
    pauseUntil: null,
    q: null,
    dropped: 0,
    saved: null,
  };
  const ctlOf = (o: CycleOptions, m: Memo, hold: { held: boolean }): Ctl => {
    // Read each tick, so a stall setting changed while the watcher runs counts.
    st.settings = o.team ?? st.settings;
    st.q ??= createWriteQueue({ perMinute: 100, now: Date.now, sleep: plainSleep, say: (l) => o.post(l) });
    const held = () => hold.held || st.pauseUntil !== null || !!o.signal?.aborted;
    const runner = claudeCodeRunner({ claude: o.claude, pluginDir: o.pluginDir, modelTiers: o.modelTiers, now: o.now });
    const c: Ctl = { st, held, f: {} as Flow };
    c.f = {
      o,
      m,
      q: st.q,
      runner,
      settings: st.settings,
      running: st.running,
      paused: st.paused,
      pauseUntil: st.pauseUntil,
      start: (ctx, card, action) => startOrQueue(c, ctx, card, action),
    };
    return c;
  };
  return {
    async tick(o, m, ctxs, hold) {
      if (o.signal?.aborted) {
        await stopAll(st, o, m);
        return 'idle';
      }
      const busy = await tickWith(ctlOf(o, m, hold), ctxs);
      showSession(m, st, o.now());
      return busy || st.running.length > 0 ? 'ran' : 'idle';
    },
    running: () => (st.running.find(isBuilding) ?? st.running[0])?.session ?? null,
    stopAll: (o, m) => stopAll(st, o, m),
  };
}
