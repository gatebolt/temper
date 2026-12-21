import type { Ctx, Job, Options } from './types.ts';
import { endState, headOf } from './card-moves.ts';
import { quietLine } from './quiet-line.ts';

function formatLimit(ms: number) {
  if (ms % 3_600_000 === 0) return `${ms / 3_600_000} h`;
  if (ms % 60_000 === 0) return `${ms / 60_000} min`;
  if (ms % 1000 === 0) return `${ms / 1000} s`;
  return `${ms} ms`;
}

export async function supervise(o: Options, ctx: Ctx, { card, session, run, moves }: Job, head: string | null) {
  const aborted = new Promise<void>((resolve) => {
    if (o.signal?.aborted) resolve();
    o.signal?.addEventListener('abort', resolve as () => void, { once: true });
  });
  while (!session.exit) {
    await Promise.race([session.exited, aborted, o.sleep(o.limits.tickMs)]);
    if (session.exit) break;
    if (o.signal?.aborted) {
      await session.stop();
      break;
    }
    await o.keys?.maybeSwapSessionKey(run.sessionId);
    await o.keys?.maybeSwapWatcherKey();
    const nowHead = await headOf(ctx, card.ticket);
    if (nowHead && nowHead !== head) {
      head = nowHead;
      run.lastProgress = o.now();
    }
    if (await moves.read().catch(() => false)) run.lastProgress = o.now();
    const t = o.now();
    const over =
      run.over ??
      moves.over ??
      (o.limits.stallMs !== null && t - (run.lastProgress as number) > o.limits.stallMs
        ? `stall ${formatLimit(o.limits.stallMs)}`
        : null);
    if (over) {
      await session.stop();
      return over;
    }
    // Only the session's own lines count as progress: this one moves no stall clock and no phase.
    if (!session.exit && t - Math.max(run.lastLineAt as number, run.quietPostedAt ?? 0) >= o.limits.quietMs) {
      o.post(quietLine(o, card, run));
      run.quietPostedAt = t;
    }
    if (card.type === 'initiative') continue;
    // A session kept open after its card's end state (a background agent it never stopped) is stopped.
    const ended =
      (await endState(ctx, card).then(
        (e) => e?.ended,
        () => undefined,
      )) ?? run.endedAt !== null;
    run.endedAt = ended ? (run.endedAt ?? t) : null;
    if (run.endedAt !== null && o.now() - run.endedAt >= o.limits.endGraceMs) {
      run.endStopped = true;
      o.post(
        `${card.ticket} watch: ended — stopped the session ${formatLimit(o.limits.endGraceMs)} after the ` +
          "card's end state",
      );
      await session.stop();
      return null;
    }
  }
  return null;
}
