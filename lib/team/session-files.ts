import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Board, Card } from '../board.ts';
import { redact } from '../events.ts';
import { withJsonForms } from '../transcripts.ts';
import type { Options } from '../watch/types.ts';
import type { Link } from './core/ticket/story.ts';
import { historyFiles, startMessageFile, type LocalFile, type UploadPart } from './local-files.ts';
import { roleSessionFiles, type RoleOrder } from './role-command.ts';
import { reasonOf } from './session-result.ts';
import { isKaneoFailure, refusedForGood } from './ticket-writer.ts';

export type MissingFile = { name: string; reason: string; keptAt: string | null; refused: boolean };
export type Attached = { links: Link[]; missing: MissingFile[] };
export type SessionFiles = {
  attachStartMessage(session: { sessionId: string; startMessage: string }): Promise<Attached>;
  // `named` are the files that QA's or the Researcher's report names.
  attachHistory(order: RoleOrder, named?: readonly string[]): Promise<Attached>;
  // Leaves what is not on the card yet, or can't be.
  deleteLocalCopies(sessionId: string): void;
};

type Upload = UploadPart & Pick<LocalFile, 'keptAt'>;
type Batch = Attached & { waiting: Upload[] };

export function sessionFiles(options: Options, board: Board, card: Card): SessionFiles {
  const startMessages = new Map<string, Batch>();
  const histories = new Map<string, Batch>();

  function addMissing({ missing }: Batch, file: Omit<MissingFile, 'reason'>, err: unknown): void {
    const reason = reasonOf(err, options);
    missing.push({ ...file, reason });
    options.post(`${card.ticket} watch: note — ${file.name} is not attached: ${reason}`);
  }

  function readAll(files: LocalFile[]): Batch {
    const batch: Batch = { waiting: [], links: [], missing: [] };
    for (const { name, keptAt, read } of files) {
      try {
        batch.waiting.push(...read().map((part) => ({ ...part, keptAt })));
      } catch (err) {
        addMissing(batch, { name, keptAt, refused: false }, err);
      }
    }
    return batch;
  }

  async function attachOnce(
    batches: Map<string, Batch>,
    sessionId: string,
    files: () => LocalFile[],
  ): Promise<Attached> {
    const batch = batches.get(sessionId) ?? readAll(files());
    batches.set(sessionId, batch);
    while (batch.waiting.length > 0) {
      const [next] = batch.waiting;
      try {
        const { url } = await board.upload(card.id, next);
        batch.links.push({ name: next.name, url });
      } catch (err) {
        if (!refusedForGood(err) && !isForbidden(err)) throw err;
        addMissing(batch, { name: next.name, keptAt: next.keptAt, refused: true }, err);
      }
      batch.waiting.shift();
    }
    return { links: [...batch.links], missing: [...batch.missing] };
  }

  return {
    async attachStartMessage({ sessionId, startMessage }) {
      const file = startMessageFile(options, sessionId, startMessage);
      const attached = await attachOnce(startMessages, sessionId, () => [file]);
      if (attached.missing.length > 0) keepStartMessage(options, sessionId, startMessage);
      return attached;
    },
    attachHistory: (order, named = []) =>
      attachOnce(histories, order.invocation.sessionId, () => historyFiles(options, order, named)),
    deleteLocalCopies(sessionId) {
      const history = histories.get(sessionId);
      if (history === undefined || history.waiting.length > 0) return;
      try {
        deleteUnlessMissing(roleSessionFiles(options, sessionId), history.missing);
      } catch (err) {
        const reason = reasonOf(err, options);
        options.post(`${card.ticket} watch: note — the files of session ${sessionId} are still on the VM: ${reason}`);
      }
    },
  };
}

// Only a person can give temper the right to upload.
function isForbidden(err: unknown): boolean {
  return isKaneoFailure(err) && err.status === 403;
}

function keepStartMessage(options: Options, sessionId: string, startMessage: string): void {
  const { startMessage: file } = roleSessionFiles(options, sessionId);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, redact(startMessage, withJsonForms(options.secrets())), { mode: 0o600 });
}

function deleteUnlessMissing(
  { stderr, snapshots }: ReturnType<typeof roleSessionFiles>,
  missing: readonly MissingFile[],
): void {
  const onlyOnTheVm = missing.map(({ keptAt }) => keptAt);
  for (const file of [stderr, snapshots]) if (!onlyOnTheVm.includes(file)) rmSync(file, { force: true });
}
