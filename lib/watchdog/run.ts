// The watchdog's process: every minute it reads what the watcher wrote to status.json, raises a flag for the Flow lead
// when something is wrong, and keeps one ticket per board with a checklist. It is a service of its own, so a frozen
// watcher cannot stop it. Kaneo down is said in events.log and the ticket tried again next loop.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createBoard, listSeen } from '../board.ts';
import type { Board, Card, LinkedBoard } from '../board.ts';
import { appendEvent } from '../events.ts';
import { readKaneoKey } from '../keyfile.ts';
import { createClient } from '../kaneo.ts';
import type { Client } from '../kaneo.ts';
import { statePaths } from '../paths.ts';
import { MINUTE_MS } from '../time-cost.ts';
import { resolveWatchList } from '../watch-list.ts';
import { abortableSleep, firstLine, writeJson } from '../watch/options.ts';
import { quietMinutesOf, readWatchSettings } from '../watch/settings.ts';
import { COLUMN } from '../workflow.ts';
import { issueKey, judge, newIssues } from './judge.ts';
import type { Issue } from './judge.ts';
import { WATCHDOG_TITLE, issueText, ticketMove, ticketText } from './ticket.ts';

export const LOOP_MS = MINUTE_MS;
export const WATCHDOG_LABEL = 'watchdog';

export type WatchdogOptions = {
  home: string;
  client: Client;
  now: () => number;
  sleep: (ms: number) => Promise<unknown>;
  signal: AbortSignal;
};

// What the watchdog remembers between loops: the flags raised, what was open last loop, what has been resolved since
// the ticket was made, and whether Kaneo was already said to be down.
type Memory = { raised: string[]; open: Issue[]; resolved: Issue[]; kaneoDown: boolean };
const EMPTY: Memory = { raised: [], open: [], resolved: [], kaneoDown: false };

const files = (home: string) => {
  const { state, status, events } = statePaths(home);
  return { status, events, flag: path.join(state, 'watchdog-flag.json'), memory: path.join(state, 'watchdog.json') };
};

function readFile<T>(file: string, fallback: T): T {
  try {
    return existsSync(file) ? { ...fallback, ...JSON.parse(readFileSync(file, 'utf8')) } : fallback;
  } catch {
    return fallback;
  }
}

const say = (o: WatchdogOptions, line: string) => appendEvent(`watchdog: ${line}`, { home: o.home });

// The flag for the first issue not yet raised, unless the Flow lead has not taken the last one. Returns its key.
function raiseFlag(o: WatchdogOptions, fresh: Issue[]): string | null {
  const { flag } = files(o.home);
  const [issue] = fresh;
  if (!issue || existsSync(flag)) return null;
  const { kind, ticket } = issue;
  writeJson(flag, { raisedAt: new Date(o.now()).toISOString(), kind, ...(ticket ? { ticket } : {}) });
  return issueKey(issue);
}

// A card of the watchdog's: labelled, or made by it with its fixed title before the label could be put on.
const isTicket = (c: Card) =>
  (c.labels.includes(WATCHDOG_LABEL) || c.title === WATCHDOG_TITLE) && c.column !== COLUMN.done;

// The card is made in Backlog, where nothing picks it up or answers it; it goes to Blocked only once labelled, as the
// `watchdog` label is what keeps an `Answer:` from unblocking it. A label that failed is put on at the next loop.
async function adopt(board: Board, card: Card) {
  if (!card.labels.includes(WATCHDOG_LABEL)) await board.label(card.ticket, WATCHDOG_LABEL);
  if (card.column === COLUMN.backlog) await board.moveCard(card.id, COLUMN.blocked);
}

// One ticket per board: made, brought up to date or closed by what is open. A closed one is never reopened.
async function syncBoard(client: Client, project: LinkedBoard, open: Issue[], resolved: Issue[]) {
  const board = createBoard({ client, projectId: project.id, workspaceId: project.workspaceId });
  const existing = (await board.listCards()).filter(isTicket).sort((a, b) => b.number - a.number)[0] ?? null;
  const move = ticketMove(existing, open);
  const text = ticketText(open, resolved);
  if (move === 'create') {
    await adopt(
      board,
      await board.createCard({ type: 'chore', title: WATCHDOG_TITLE, description: text, column: COLUMN.backlog }),
    );
  } else if (existing && move !== 'none') {
    if (move === 'update') await adopt(board, existing);
    if (existing.description !== text) await board.updateCard(existing.id, { description: text });
    if (move === 'close') await board.moveCard(existing.id, COLUMN.done, 'watchdog: everything is resolved');
  }
}

// Every board the watcher would look at. One that fails does not keep the others from theirs.
async function syncTickets(o: WatchdogOptions, open: Issue[], resolved: Issue[]) {
  const watch = readWatchSettings({ home: o.home }).watch;
  const { boards } = resolveWatchList(watch, await listSeen(o.client));
  let failure: unknown = null;
  for (const project of boards) {
    try {
      await syncBoard(o.client, project, open, resolved);
    } catch (err) {
      failure ??= err;
    }
  }
  if (failure) throw failure;
}

const distinct = (issues: Issue[]) =>
  issues.filter((x, i) => issues.findIndex((y) => issueKey(y) === issueKey(x)) === i);
const stillOpen = (open: Issue[]) => (issue: Issue) => !open.some((x) => issueKey(x) === issueKey(issue));

// One look: the issues, the flag, the tickets, and what is remembered.
export async function look(o: WatchdogOptions, startedAt: number) {
  const f = files(o.home);
  const memory = readFile<Memory>(f.memory, EMPTY);
  const status = readFile(f.status, null);
  const settings = readWatchSettings({ home: o.home });
  const open = judge({
    status,
    now: o.now(),
    quietMinutes: quietMinutesOf(settings.stallMinutes),
    frozenMinutes: settings.watchdogFrozenMinutes,
    startedAt,
  });
  for (const issue of open) if (stillOpen(memory.open)(issue)) say(o, issueText(issue));
  const resolved = distinct([...memory.resolved, ...memory.open].filter(stillOpen(open)));
  const raised = raiseFlag(o, newIssues(open, memory.raised));
  const next: Memory = {
    raised: [...memory.raised.filter((k) => open.some((i) => issueKey(i) === k)), ...(raised ? [raised] : [])],
    open,
    resolved,
    kaneoDown: false,
  };
  // Nothing open, nothing to close and nothing waiting: Kaneo is not asked.
  const idle = !open.length && !memory.open.length && !memory.resolved.length && !memory.kaneoDown;
  try {
    if (!idle) await syncTickets(o, open, resolved);
    if (!open.length) next.resolved = [];
  } catch (err) {
    if (!memory.kaneoDown) say(o, `note — the ticket waits, and is tried again next loop (${firstLine(err)})`);
    next.kaneoDown = true;
  }
  writeJson(f.memory, next);
}

// The 60-second loop, until the signal ends it. A loop that fails is said and the next one tried.
export async function runWatchdog(o: WatchdogOptions): Promise<void> {
  const startedAt = o.now();
  let failed = '';
  while (!o.signal.aborted) {
    try {
      await look(o, startedAt);
      failed = '';
    } catch (err) {
      // Said once, not every minute, until a loop goes well again.
      if (failed !== firstLine(err)) say(o, `note — a loop failed: ${firstLine(err)}`);
      failed = firstLine(err);
    }
    if (o.signal.aborted) break;
    await o.sleep(LOOP_MS);
  }
}

// What the service runs: the user's own key, and a stop on SIGTERM.
export async function serve({ home }: { home: string }): Promise<number> {
  const { url, key } = readKaneoKey({ home });
  const controller = new AbortController();
  for (const sig of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(sig, () => controller.abort());
  const client = createClient({ url, token: key });
  await runWatchdog({
    home,
    client,
    now: Date.now,
    sleep: abortableSleep(controller.signal),
    signal: controller.signal,
  });
  return 0;
}
