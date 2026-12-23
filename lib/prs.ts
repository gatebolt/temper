import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// A record: { cardId, projectId, repo, number, url, branch, kind: 'ticket' | 'project', ciTries,
// phase: 'building' | 'ci' | 'review' | 'fixing' | 'blocked', noneSeen, failure }. 'building' is a draft whose card is
// still being built. `failure` is the upkeep failure repeating now: { message, count, since, blocked }.
export type PrRecord = {
  cardId: string;
  projectId: string;
  repo: string;
  number: number;
  url: string;
  branch: string;
  kind: 'ticket' | 'project';
  ciTries: number;
  phase: 'building' | 'ci' | 'review' | 'fixing' | 'blocked';
  noneSeen?: number;
  failure?: { message: string; count: number; since: number; blocked: boolean };
};

export function prStore(file: string) {
  const read = (): PrRecord[] => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []);
  // Written whole or not at all: a crash mid-write leaves the old file.
  const write = (records: PrRecord[]) => {
    mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify(records, null, 2)}\n`);
    renameSync(temp, file);
  };
  const get = (cardId: string) => read().find((r) => r.cardId === cardId) ?? null;
  return {
    all: read,
    get,
    // Without a phase, a card pushed again goes back to waiting on CI, keeping the fix tries it has spent and
    // forgetting any empty checks seen before the push.
    track(rec: Partial<PrRecord> & { cardId: string }): PrRecord {
      const records = read();
      const old = records.find((r) => r.cardId === rec.cardId);
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { noneSeen, ...kept } = old ?? ({} as Partial<PrRecord>);
      const next = { ciTries: 0, ...kept, ...rec, phase: rec.phase ?? 'ci' } as PrRecord;
      write([...records.filter((r) => r !== old), next]);
      return next;
    },
    update(cardId: string, changes: Partial<PrRecord>) {
      const records = read();
      const old = records.find((r) => r.cardId === cardId);
      if (!old) return null;
      const next = { ...old, ...changes, cardId };
      write(records.map((r) => (r === old ? next : r)));
      return next;
    },
    drop(cardId: string) { write(read().filter((r) => r.cardId !== cardId)); },
  };
}
export type PrStore = ReturnType<typeof prStore>;
