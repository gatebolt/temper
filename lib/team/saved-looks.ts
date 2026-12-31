import { sessionEntry } from '../time-cost.ts';
import { logTime } from '../watch/time-entries.ts';
import type { Ctx } from '../watch/types.ts';
import type { Build } from './build.ts';
import type { Attached } from './card-types.ts';
import { noteFileText } from './core/note.ts';
import { sessionEnding } from './core/ticket/comments.ts';
import { subTicketOfRole, whereRoleWorks } from './core/ticket/split-story.ts';
import { lookEnded, type LookOnCard } from './core/ticket/story-changes.ts';
import { failureForTheWatcher } from './failures.ts';
import { attempt, say, type Look, type SettledLook } from './quiet-look.ts';
import { reasonOf, redactedAll } from './session-result.ts';

type WhereItIs = 'on the card' | 'left out' | 'in the next write';

// Safe to repeat until it has worked. One look at a time, so that one that Kaneo refuses takes no other with it.
export async function saveOldestLook(
  build: Build,
  ctx: Ctx,
  { isLastChance }: { isLastChance: boolean },
): Promise<Look> {
  const { look, o, m, card } = build;
  const [oldest, ...unsaved] = look.unsaved;
  const whereItIs = await putOnCard(build, oldest, isLastChance);
  if (oldest.session !== null && whereItIs !== 'in the next write') {
    const { startedAt, endedAt, usage } = oldest.session.ended;
    await logTime(o, m, ctx, card, startedAt, endedAt, sessionEntry(usage));
  }
  if (whereItIs === 'on the card') deleteFilesOfLooks(build, [oldest]);
  return { ...look, unsaved };
}

async function putOnCard(build: Build, look: SettledLook, isLastChance: boolean): Promise<WhereItIs> {
  const { ticket, o } = build;
  try {
    const onCard = await lookOnCard(build, look, isLastChance);
    await ticket.write(whereRoleWorks(ticket.story(), (before) => lookEnded(before, onCard)));
    return 'on the card';
  } catch (err) {
    const isOutOfReach = failureForTheWatcher(err) !== null;
    // The watcher tries again.
    if (isOutOfReach && !isLastChance) throw err;
    const what = `note — the look at ${look.worker} is not on the card`;
    const log = look.session?.log ?? null;
    const keptAt = log === null ? '' : `; its log is kept at ${log}`;
    say(build, `${what}${isOutOfReach ? ' yet' : ''}: ${reasonOf(err, o)}${keptAt}`);
    // Every later write would send what Kaneo refuses for good again, those of the role too.
    if (!isOutOfReach) {
      attempt(build, 'its text is still in the story file', () => ticket.dropUnwritten());
      return 'left out';
    }
    ticket.keepUnwritten();
    return 'in the next write';
  }
}

export function deleteFilesOfLooks(build: Build, looks: readonly SettledLook[]): void {
  for (const { session } of looks) {
    if (session === null) continue;
    const { sessionId } = session.order.invocation;
    attempt(build, 'its files are still on the VM', () => build.files.deleteLocalCopies(sessionId));
  }
}

async function lookOnCard(build: Build, look: SettledLook, isLastChance: boolean): Promise<LookOnCard> {
  const { o, m, card } = build;
  const { session, ...settled } = look;
  const what = { ...settled, ticket: subTicketOfRole(build.ticket.story()) ?? card.ticket };
  if (session === null) return { ...what, session: null };
  const { order, ended, report, testRuns } = session;
  const { sessionId, note, retryNotes } = order.invocation;
  const { start, history } = redactedAll(await attachFiles(build, look.worker, session, isLastChance), o);
  return {
    ...what,
    session: {
      sessionId,
      endedAt: ended.endedAt,
      cost: ended.usage?.cost_usd ?? 'unknown',
      note: noteFileText(note, retryNotes),
      noteLinks: start.links,
      report,
      ending: sessionEnding({ ...ended, temperVersion: m.version }),
      links: history.links,
      missing: [...start.missing, ...history.missing],
      testRuns,
    },
  };
}

async function attachFiles(
  { o, files }: Build,
  worker: string,
  { order, startMessage, log }: NonNullable<SettledLook['session']>,
  isLastChance: boolean,
): Promise<{ start: Attached; history: Attached }> {
  const { sessionId } = order.invocation;
  try {
    const start = await files.attachStartMessage({ sessionId, startMessage });
    return { start, history: await files.attachHistory(order) };
  } catch (err) {
    if (!isLastChance && failureForTheWatcher(err) !== null) throw err;
    const name = `the history of the look at ${worker}`;
    const missing = [{ name, reason: reasonOf(err, o), keptAt: log, refused: false }];
    return { start: { links: [], missing: [] }, history: { links: [], missing } };
  }
}
