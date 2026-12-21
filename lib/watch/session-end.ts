import { sessionComment } from '../session-comment.ts';
import type { Transcript, TreeText } from '../session-comment.ts';
import type { Card } from '../board.ts';
import { redact } from '../events.ts';
import { clearTreeCache, drawTree, readTree } from '../agent-tree.ts';
import { appendSession } from '../session-log.ts';
import { safeGit, ticketBranches } from '../safe-git.ts';
import type { Session } from '../session.ts';
import type { Summary } from '../session-record.ts';
import { findTranscript } from '../transcripts.ts';
import { COLUMN, LABEL } from '../workflow.ts';
import { firstLine } from './text.ts';
import type { CardRun, CardState, Ctx, Options } from './types.ts';
import { tooLarge } from './transcript-upload.ts';

function sessionChanges(o: Options, ctx: Ctx, ticket: string, startHead: string | null, base?: string) {
  try {
    const [branch] = ticketBranches(ctx.clone, ticket);
    if (!branch) return { commits: [], files: [] };
    const end = `refs/heads/${branch}`;
    const from =
      startHead ??
      ['refs/remotes/origin/' + base, base as string]
        .map((ref) => {
          try {
            return safeGit(ctx.clone, ['merge-base', ref, end]).trim();
          } catch {
            return null;
          }
        })
        .find(Boolean);
    if (!from) return { commits: [], files: [] };
    const commits = safeGit(ctx.clone, ['log', '--format=%h%x00%s', `${from}..${end}`])
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [sha, title] = l.split('\0');
        return { sha, title };
      });
    const files = safeGit(ctx.clone, ['diff', '--name-only', from, end]).split('\n').filter(Boolean);
    return { commits, files };
  } catch {
    return { commits: [], files: [] };
  }
}

// How a session ended: `last` is its card afterwards, `why` the reason it was Blocked, `over` the budget it went over.
type Outcome = {
  last?: Card | null;
  why?: string | null;
  over?: string | null;
  exit?: Session['exit'];
  stopped?: boolean;
};

function sessionOutcome({ last, why, over, exit, stopped }: Outcome) {
  if (stopped) return 'stopped';
  if (over) return /^stall/.test(over) ? 'stalled' : 'over budget';
  if (why) return /^card session exited/.test(why) ? `crashed — ${exit?.code ?? exit?.signal}` : `Blocked — ${why}`;
  if (last?.labels?.includes(LABEL.readyToLand)) return 'ready to land';
  if (last?.column === COLUMN.done) return 'Done';
  return last?.column ?? 'ended';
}

// One line in sessions.jsonl. A failure is only noted: the log never holds up a card.
export function logSession(
  o: Options,
  ctx: Ctx,
  card: Card,
  run: CardRun,
  { temper, ms, outcome }: { temper: string | null; ms: number; outcome: string },
) {
  try {
    appendSession(
      {
        at: new Date(o.now()).toISOString(),
        repo: ctx.host.repo,
        ticket: card.ticket,
        type: card.type ?? null,
        session: run.sessionId,
        temper,
        minutes: Math.round(ms / 60_000),
        outcome,
        tokens: run.usage?.models ?? {},
        costUsd: run.usage?.cost_usd ?? null,
      },
      { home: o.home, secrets: o.secrets() },
    );
  } catch (err) {
    o.post(`${card.ticket} watch: note — session log not written: ${redact(firstLine(err), o.secrets())}`);
  }
}

// The session's final agent tree, or null with no session file. Never throws: a tree that can't be
// read is a note, and so is one that can't be drawn, when sessionComment draws it. The tree cache is cleared, as in
// the long-running watcher it would otherwise hold every log's parsed lines.
function sessionTree(o: Options, run: CardRun): TreeText | null {
  try {
    const file = findTranscript(o.env.HOME ?? o.home, run.sessionId, o.env);
    if (!file) return null;
    const large = tooLarge(o, file, 'draw');
    if (large) return { note: large };
    const tree = readTree(file);
    if (tree.agents === 0) return null; // the root's own `now:` line alone is no tree
    const now = o.now();
    return { draw: (maxLines) => drawTree(tree, { now, finished: true, maxLines }) };
  } catch (err) {
    return { note: redact(firstLine(err), o.secrets()) };
  } finally {
    clearTreeCache();
  }
}

// The commented verdict wins over the progress line.
export async function postSessionComment(
  o: Options,
  ctx: Ctx,
  {
    card,
    run,
    checked,
    state,
    last,
    why,
    over,
    exit,
    stopped,
    base,
    ms,
    transcript,
    summary,
    versions,
    temper,
    warning,
  }: Outcome & {
    card: Card;
    run: CardRun;
    checked: Promise<string | null>;
    state: CardState;
    base?: string;
    ms: number;
    transcript: Transcript | null;
    summary?: Summary | null;
    versions: string;
    temper: string | null;
    warning: string | null;
  },
) {
  const { commits, files } = sessionChanges(o, ctx, card.ticket, run.startHead, base);
  const commented = await checked;
  const outcome = sessionOutcome({ last, why, over, exit, stopped });
  logSession(o, ctx, card, run, { temper, ms, outcome });
  const text = sessionComment({
    sessionId: run.sessionId,
    outcome,
    ms,
    usage: run.usage,
    fixRound: state.fixRounds,
    fixRounds: o.limits.fixRounds,
    versions,
    warning,
    commits,
    files,
    verdictLine: commented ? redact(commented, o.secrets()) : run.verdictLine,
    keys: run.keys ?? [],
    transcript,
    tree: sessionTree(o, run),
    summary,
  });
  await ctx.board.comment(card.id, redact(text, o.secrets()));
}
