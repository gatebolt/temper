import { sessionEntry } from '../time-cost.ts';
import { logTime } from '../watch/time-entries.ts';
import type { Ctx } from '../watch/types.ts';
import type { Build } from './build.ts';
import type { Attached } from './card-types.ts';
import { noteFileText } from './core/note.ts';
import { sessionEnding } from './core/ticket/comments.ts';
import { lookEnded, type LookOnCard } from './core/ticket/story-changes.ts';
import type { CardStory } from './core/ticket/story.ts';
import { failureForTheWatcher } from './failures.ts';
import { attempt, say, type Look, type SettledLook } from './quiet-look.ts';
import { reasonOf, redactedAll } from './session-result.ts';

// Safe to repeat until it has worked: the files are attached once, and one write puts every look on the card.
export async function saveLooks(build: Build, ctx: Ctx, { isLastChance }: { isLastChance: boolean }): Promise<Look> {
  const { look, ticket, o, m, card } = build;
  const saved: Look = { ...look, unsaved: [] };
  try {
    const onCard: LookOnCard[] = [];
    for (const settled of look.unsaved) onCard.push(await lookOnCard(build, settled, isLastChance));
    let story: CardStory = ticket.story();
    for (const one of onCard) story = { ...story, ...lookEnded(story, one) };
    const { steps, notes, reports } = story;
    await ticket.write({ steps, notes, reports });
  } catch (err) {
    // The watcher tries again while Kaneo is out of reach.
    if (!isLastChance && failureForTheWatcher(err) !== null) throw err;
    ticket.keepUnwritten();
    const who = look.unsaved.map(({ worker }) => worker).join(', ');
    say(build, `note — could not put the look at ${who} on the card: ${reasonOf(err, o)}`);
    return saved;
  }
  for (const { session } of look.unsaved) {
    if (session === null) continue;
    const { ended } = session;
    await logTime(o, m, ctx, card, ended.startedAt, ended.endedAt, sessionEntry(ended.usage));
  }
  deleteFilesOfLooks(build, look);
  return saved;
}

export function deleteFilesOfLooks(build: Build, { unsaved }: Look): void {
  for (const { session } of unsaved) {
    if (session === null) continue;
    const { sessionId } = session.order.invocation;
    attempt(build, 'its files are still on the VM', () => build.files.deleteLocalCopies(sessionId));
  }
}

async function lookOnCard(build: Build, look: SettledLook, isLastChance: boolean): Promise<LookOnCard> {
  const { o, m } = build;
  const { at, worker, quietMinutes, verdict, session } = look;
  const what = { at, worker, quietMinutes, verdict };
  if (session === null) return { ...what, session: null };
  const { order, ended, report } = session;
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
