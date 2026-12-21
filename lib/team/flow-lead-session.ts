// The Flow lead's side of a role session's life: what it started with, what it costs, and what its end tells the
// board. Its end becomes a `session-ended` event for decide; a shutdown's stop is said on the card here instead, as
// no session may start while the watcher stops.
import type { Card } from '../board.ts';
import { redact } from '../events.ts';
import type { Usage, Versions } from '../relay.ts';
import { sessionNotes } from '../session-comment.ts';
import { appendSession } from '../session-log.ts';
import { sessionEntry } from '../time-cost.ts';
import { versionText } from '../version.ts';
import { cardFile, loadCardState, logTime } from '../watch/card-state.ts';
import { type Ctx, type Memo, type Options, firstLine, writeJson } from '../watch/options.ts';
import { newVersion } from '../watch/refusals.ts';
import { COMMENT_MAX } from '../board.ts';
import { roleComment } from './display.ts';
import { handoffFor } from './handoff.ts';
import { type Kept, keepOnly, keepRecord } from './keep-record.ts';
import type { RoleEnd, RoleSession } from './role-session.ts';
import type { CardFacts, Event, Role, TaskRef, Tier } from './types.ts';

// What a session was started as, kept for its comment and for the status file.
export type Started = { role: Role; task: TaskRef; round: number; tier: Tier; reason: string };

// A running session and the card it works on. quietFor: the activity time a quiet event was last sent for.
export type Running = {
  session: RoleSession;
  ctx: Ctx;
  card: Card;
  started: Started;
  quietFor: number | null;
};

type Ended = Extract<Event, { kind: 'session-ended' }>;

// The role's own lines take a few hundred characters; the notes get the rest of Kaneo's comment.
const NOTES_ROOM = COMMENT_MAX - 1_000;

export const versionsLine = (m: Memo, v: Versions | null) =>
  `temper ${versionText(m.version)}, ` +
  `Claude Code ${versionText(v?.claude)}, Superpowers ${versionText(v?.superpowers)}, ` +
  `Matt's skills ${versionText(v?.skills)}`;

export function updatedWarning(o: Options, m: Memo) {
  const to = newVersion(o, m);
  return (
    to &&
    `⚠ temper was updated from ${versionText(m.version)} to ${to} while this session was running, so it may ` +
      'have used files from both.'
  );
}

// The session's time, tokens and cost, added to its card's running totals.
function account(o: Options, card: Card, ms: number, usage: Usage | null) {
  const state = loadCardState(o, card);
  state.elapsedMs += ms;
  state.tokens.input += usage?.input_tokens ?? 0;
  state.tokens.output += usage?.output_tokens ?? 0;
  state.costUsd = (state.costUsd ?? 0) + (usage?.cost_usd ?? 0);
  writeJson(cardFile(o, card.ticket), state);
}

// Every session the card has had, for its commits' trailers.
export function recordStart(o: Options, card: Card, sessionId: string) {
  const state = loadCardState(o, card);
  state.sessions = [...(state.sessions ?? []), sessionId];
  writeJson(cardFile(o, card.ticket), state);
}

// One line in sessions.jsonl. A failure is only noted: the log never holds up a card.
function logSession(o: Options, m: Memo, r: Running, end: RoleEnd, { ms, outcome }: { ms: number; outcome: string }) {
  const { ctx, card, session } = r;
  try {
    appendSession(
      {
        at: new Date(o.now()).toISOString(),
        repo: ctx.host.repo,
        ticket: card.ticket,
        type: card.type ?? null,
        session: session.sessionId,
        temper: m.version,
        minutes: Math.round(ms / 60_000),
        outcome: `${session.role}: ${outcome}`,
        tokens: end.usage?.models ?? {},
        costUsd: end.usage?.cost_usd ?? null,
      },
      { home: o.home, secrets: o.secrets() },
    );
  } catch (err) {
    o.post(`${card.ticket} watch: note — session log not written: ${redact(firstLine(err), o.secrets())}`);
  }
}

// What every end does, whoever ends the session: its totals, its time entry and its line in the session log.
async function settle(o: Options, m: Memo, r: Running, end: RoleEnd, outcome: string) {
  const { session, ctx, card } = r;
  const ms = o.now() - session.startedAt;
  account(o, card, ms, end.usage);
  logSession(o, m, r, end, { ms, outcome });
  await logTime(o, m, ctx, card, session.startedAt, session.startedAt + ms, sessionEntry(end.usage));
}

const notesOf = (o: Options, m: Memo, r: Running, end: RoleEnd, kept: Kept) =>
  sessionNotes({
    versions: versionsLine(m, end.versions),
    warning: updatedWarning(o, m),
    keys: r.session.keys,
    transcript: { links: kept.links, note: kept.note, readable: kept.readable },
    summary: kept.summary ?? null,
    room: NOTES_ROOM,
  });

// The session's end as decide's event; its summary is filled in from the facts (fillSummary).
export async function endedEvent(o: Options, m: Memo, r: Running, end: RoleEnd): Promise<Ended> {
  const kept = await keepRecord(o, r.ctx, r.card, r.session);
  await settle(o, m, r, end, end.end.kind);
  const { role, tier, reason } = r.started;
  return {
    kind: 'session-ended',
    sessionId: r.session.sessionId,
    end: end.end,
    costUsd: end.usage?.cost_usd ?? 0,
    ran: {
      role,
      tier,
      model: r.session.model,
      reason,
      summary: end.lastLine ?? '',
      notes: notesOf(o, m, r, end, kept),
    },
  };
}

// The handoff's first line, else the last line the session printed.
export function fillSummary(event: Ended, facts: CardFacts): Ended {
  const h = handoffFor(facts.handoffs, event.sessionId);
  const [first] = h ? Object.entries(h.fields) : [];
  const line = first ? `${first[0]}: ${[first[1]].flat().join(', ')}` : event.ran.summary;
  return { ...event, ran: { ...event.ran, summary: line || 'the session printed no summary' } };
}

// A card deleted from the board while its session ran: nothing is left to record on, so its end is only logged.
export function sayDeleted(o: Options, m: Memo, r: Running, end: RoleEnd) {
  o.post(`${r.card.ticket} watch: note — deleted from the board during its session; nothing to decide or comment on`);
  logSession(o, m, r, end, { ms: o.now() - r.session.startedAt, outcome: 'deleted' });
}

// A session stopped by a shutdown: said on the card before anything else is, with no upload, as the stop has a limit.
export async function sayStopped(o: Options, m: Memo, r: Running, end: RoleEnd) {
  const kept = keepOnly(o, r.card, r.session);
  const total = loadCardState(o, r.card).costUsd ?? 0;
  const text = roleComment({
    role: r.started.role,
    tier: r.started.tier,
    model: r.session.model,
    reason: r.started.reason,
    costUsd: end.usage?.cost_usd ?? 0,
    totalUsd: total + (end.usage?.cost_usd ?? 0),
    summary: 'stopped: the watcher is stopping; the next watcher carries on',
    notes: notesOf(o, m, r, end, kept),
  });
  try {
    await r.ctx.board.comment(r.card.id, redact(text, o.secrets(), '[redacted]'));
  } catch (err) {
    o.post(`${r.card.ticket} watch: note — could not post the session comment: ${firstLine(err)}`);
  }
  await settle(o, m, r, end, 'stopped');
}
