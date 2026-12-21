import type { Transcript } from '../session-comment.ts';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { Card } from '../board.ts';
import { redact } from '../events.ts';
import type { Usage } from '../relay.ts';
import { safeGit, ticketBranches } from '../safe-git.ts';
import { composeProjectFor, removeComposeProject } from '../docker-cleanup.ts';
import type { Session } from '../session.ts';
import { sessionEntry } from '../time-cost.ts';
import { findTranscript, transcriptUsage } from '../transcripts.ts';
import { COLUMN, LABEL } from '../workflow.ts';
import { firstLine } from './text.ts';
import { ClaudeMissing } from './refusals.ts';
import type { CardRun, CardState, Ctx, CycleOptions, Job, Memo, Options } from './types.ts';
import { writeJson } from './json-file.ts';
import { sessionGone, setCurrent } from './status.ts';
import { readGithubTokens } from './github-tokens.ts';
import { cardFile, costOver, loadCardState, markBlocked } from './card-state.ts';
import { assignBot, handBack } from './assignment.ts';
import { block } from './block.ts';
import { logTime } from './time-entries.ts';
import { openProjectPrFor } from './project-prs.ts';
import { updatedWarning, versionsLine } from './version-check.ts';
import { onVm, startCard } from './card-spawn.ts';
import { endState, headOf, watchMoves } from './card-moves.ts';
import { supervise } from './supervise.ts';
import { keepSessionTranscript, sessionRecord, uploadTranscript } from './transcript-upload.ts';
import { logSession, postSessionComment } from './session-end.ts';

// A resume touches neither the card's worktree nor .git/worktrees, which cards can write: the resumed
// session discards its own uncommitted work, and prunes a stale entry itself (skills/card).
function sayResume(o: Options, ctx: Ctx, card: Card, branch: string | undefined) {
  const at = () => safeGit(ctx.clone, ['rev-parse', '--short', `refs/heads/${branch}`]);
  o.post(`${card.ticket} watch: resume — ${branch ? `resuming from branch ${branch} at ${at()}` : 'no branch yet'}`);
}

function account(o: Options, card: Card, state: CardState, ms: number, usage: Usage | null) {
  state.elapsedMs += ms;
  state.tokens.input += usage?.input_tokens ?? 0;
  state.tokens.output += usage?.output_tokens ?? 0;
  state.costUsd = (state.costUsd ?? 0) + (usage?.cost_usd ?? 0);
  writeJson(cardFile(o, card.ticket), state);
}

// Why the card goes to Blocked after its session, or null when the session left it where it should.
async function verdict(o: Options, ctx: Ctx, { card, session, run }: Job, over: string | null) {
  if (over) return `budget exceeded — ${over}`;
  // The watcher stopped it, so its exit says nothing about the card.
  if (run.endStopped && (await endState(ctx, card))?.ended) return null;
  const { exit } = session as { exit: NonNullable<Session['exit']> };
  if (!run.result && exit.code !== 0) {
    const stderr = session.lastStderrLine();
    const said = stderr ? ` — stderr: ${redact(stderr, o.secrets()).slice(0, 200)}` : '';
    return `card session exited ${exit.code ?? exit.signal}${said}`;
  }
  if (run.result && !run.result.exitOk) return `card session exited ${exit.code ?? exit.signal} with an error result`;
  if (card.type === 'initiative') return null;
  // A session that ends normally must leave its card in an end state, or nothing would ever pick it up again.
  const after = await endState(ctx, card);
  return !after || after.ended ? null : `card session ended at ${after.column}`;
}

// Claims the card (Ready to In Progress) and runs its session in the clone. `resume` is decided here for a card
// picked from the board; the Initiative's sessions say it. Returns the update warning its comments
// carry, or null when they were not written: no session started, the watcher is stopping, or the card was deleted.
export async function runCard(
  o: CycleOptions,
  m: Memo,
  ctx: Ctx,
  given: Card,
  { base, resume }: { base?: string; resume?: boolean } = {},
): Promise<{ warning: string | null } | null> {
  let card = given;
  const isInitiative = card.type === 'initiative';
  const branches = isInitiative ? [] : ticketBranches(ctx.clone, card.ticket);
  if (branches.length > 1) {
    await block(o, ctx, card, `several branches for ${card.ticket}: ${branches.join(', ')}`, false);
    return null;
  }
  const state = loadCardState(o, card);
  writeJson(cardFile(o, card.ticket), state);
  const spent = costOver(o, state);
  if (spent) {
    await block(o, ctx, card, `budget exceeded — ${spent}`, false);
    return null;
  }
  const resuming = resume ?? (card.column === COLUMN.inProgress || branches.length === 1);
  if (card.column === COLUMN.ready) {
    await ctx.board.moveCard(card.id, COLUMN.inProgress, 'Claimed: the watcher is building it');
    card = { ...card, column: COLUMN.inProgress };
    await assignBot(o, ctx, card);
  }
  if (resuming && !isInitiative) sayResume(o, ctx, card, branches[0]);
  const prompt = `/temper:card ${card.ticket}${resuming ? ' resume' : ''} base=${base}`;

  const moves = await watchMoves(o, ctx, card, state);
  const run: CardRun = {
    started: null,
    lastProgress: null,
    lastLine: null,
    lastLineAt: null,
    quietPostedAt: null,
    usage: null,
    versions: null,
    result: null,
    endedAt: null,
    endStopped: false,
    over: null,
    sessionId: randomUUID(),
    keys: null,
    startHead: null,
    verdictLine: null,
  };
  state.sessions = [...(state.sessions ?? []), run.sessionId];
  writeJson(cardFile(o, card.ticket), state);
  // Ended once, as soon as the session is reaped or, after a crash or a stop, in the finally; `run.keys` keeps
  // every key the session held.
  let keyEnded: Promise<void> | null = null;
  const endKey = () => {
    keyEnded ??= o.keys.endSession(run.sessionId).then((records) => {
      run.keys = records;
    });
    return keyEnded;
  };
  setCurrent(o, m, { ticket: card.ticket, phase: 'starting', startedAt: new Date(o.now()).toISOString() });
  readGithubTokens(o, m);
  try {
    const { file } = await o.keys.sessionKey({
      ticket: card.ticket,
      sessionId: run.sessionId,
      projectId: ctx.projectId,
    });
    const how = onVm(o, m, ctx, card, prompt, run, file);
    const session = startCard(o, m, card, run, state, how);
    m.session = session;
    const job = { card, session, run, moves };
    const head = await headOf(ctx, card.ticket);
    run.startHead = head;
    const failed = await session.spawned;
    if (failed) m.session = null;
    if (failed && ['ENOENT', 'EACCES'].includes(failed.code as string))
      throw new ClaudeMissing(`${how.command}: ${failed.code}`);
    let over = await supervise(o, ctx, job, head);
    await session.reap();
    if (!run.result) {
      try {
        const file = findTranscript(o.env.HOME ?? o.home, run.sessionId, o.env);
        run.usage = (file ? transcriptUsage(file) : null) ?? run.usage;
      } catch (err) {
        o.post(`${card.ticket} watch: note — tokens not read: ${redact(firstLine(err), o.secrets())}`);
      }
    }
    m.session = null;
    readGithubTokens(o, m);
    const ms = o.now() - (run.started as number);
    account(o, card, state, ms, run.usage);
    const checked = moves.checkResult().catch(() => null);
    await endKey();
    const warning = updatedWarning(o, m);
    const kept = keepSessionTranscript(o, card, run);
    // Stopped by a shutdown: said on the card before all else, with no upload, as the stop has a limit.
    const sayStopped = async () => {
      const transcript = kept?.file ? { note: `on the VM at ${kept.file}` } : (kept as Transcript | null);
      await postSessionComment(o, ctx, {
        card,
        run,
        checked,
        state,
        stopped: true,
        base,
        ms,
        transcript,
        versions: versionsLine(m, run.versions),
        temper: m.version,
        warning,
      }).catch((err) => o.post(`${card.ticket} watch: note — could not post the session comment: ${firstLine(err)}`));
    };
    over ??= run.over ?? moves.over;
    const isStopped = !!o.signal?.aborted && !over;
    if (isStopped) await sayStopped();
    removeComposeProject(composeProjectFor(card.ticket, 'card'), { env: o.env });

    let last: Card | null = null;
    let deleted = false;
    if (!o.signal?.aborted) {
      // A move is often a session's last act, seconds before it exits and before any tick.
      await moves.read().catch(() => false);
      const cards = await ctx.board.listCards().catch(() => null);
      last = cards?.find((c) => c.id === card.id) ?? null;
      deleted = !!cards && !last;
    }
    over ??= run.over ?? moves.over;
    if (deleted) {
      o.post(`${card.ticket} watch: note — deleted from the board during its session; nothing to Block or comment on`);
      logSession(o, ctx, card, run, { temper: m.version, ms, outcome: 'deleted' });
      return null;
    }
    // Logged before anything below can fail or return: a session that was stopped or Blocked took its time too.
    await logTime(o, m, ctx, card, run.started as number, (run.started as number) + ms, sessionEntry(run.usage));
    // A session may Block its own card: the user's move out of Blocked must still reset the budget.
    if (last?.column === COLUMN.blocked) {
      markBlocked(o, card);
      await handBack(o, ctx, card);
    }
    if (o.signal?.aborted && !over) {
      if (!isStopped) await sayStopped();
      return null;
    }

    const why = await verdict(o, ctx, job, over);
    if (why) await block(o, ctx, card, why, run.lastLine, warning);
    else {
      // Over the ceiling, a card that needs another session is Blocked now; one ready to land or Done is left to go
      // on, and is stopped before any later session.
      const cost = costOver(o, state);
      const needsNoSession = last && (last.labels.includes(LABEL.readyToLand) || last.column === COLUMN.done);
      if (cost && last && !needsNoSession && last.column !== COLUMN.blocked) {
        await block(o, ctx, card, `budget exceeded — ${cost}`, false, warning);
      }
    }
    const readable = sessionRecord(o, kept);
    const transcript = await uploadTranscript(o, ctx, card, kept, readable);
    const summary = readable && 'record' in readable ? readable.record.summary : null;
    await postSessionComment(o, ctx, {
      card,
      run,
      checked,
      state,
      last,
      why,
      over,
      exit: session.exit,
      base,
      ms,
      transcript,
      summary,
      versions: versionsLine(m, run.versions),
      temper: m.version,
      warning,
    });
    return { warning };
  } finally {
    // Still there only when something above threw: no cycle may leave a session running behind it.
    if (m.session) {
      try {
        await m.session.stop();
        await m.session.reap();
        m.session = null;
      } catch (err) {
        o.post(`watch: note — cleaning up after ${card.ticket}'s session failed: ${firstLine(err)}`);
      }
    }
    await endKey();
    if (sessionGone(m)) setCurrent(o, m, null);
  }
}

// The wrap-up session writes the Initiative's wrap-up and labels it wrapped; its project PR follows at once. One run
// again (after a stall, say) is a resume, so it adds to the wrap-up and gap cards already there rather than
// making them twice.
export async function wrapUp(o: CycleOptions, m: Memo, ctx: Ctx, initiative: Card, base: string) {
  const resume = /^##\s+Wrap-up\s*$/im.test(initiative.description ?? '') || existsSync(cardFile(o, initiative.ticket));
  const ended = await runCard(o, m, ctx, initiative, { base, resume });
  if (!ended || o.signal?.aborted) return;
  const after = await ctx.board.getCard(initiative.id);
  if (after.labels.includes(LABEL.wrapped)) {
    await openProjectPrFor(o, m, ctx, after);
  } else if (after.column !== COLUMN.blocked) {
    await block(
      o,
      ctx,
      initiative,
      'the wrap-up session ended without labelling the Initiative wrapped',
      null,
      ended.warning,
    );
  }
}
