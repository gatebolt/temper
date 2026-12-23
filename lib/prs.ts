import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// A record: { cardId, projectId, repo, number, url, branch, kind: 'ticket' | 'project',
// phase: 'building' | 'ci' | 'review' | 'blocked', noneSeen, failure }. 'building' is a draft whose card is
// still being built. `failure` is the upkeep failure repeating now: { message, count, since, blocked }.
// `hasUnpushedCommits`: the clone's branch is the only one with the card's newest commits, as the last push failed or
// the land has not pushed them yet. Not known while the phase is 'building' and nothing is written.
export type PrRecord = {
  cardId: string;
  projectId: string;
  repo: string;
  number: number;
  url: string;
  branch: string;
  kind: 'ticket' | 'project';
  phase: 'building' | 'ci' | 'review' | 'blocked';
  noneSeen?: number;
  hasUnpushedCommits?: boolean;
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
    // Without a phase, a card pushed again goes back to waiting on CI, forgetting any empty checks seen before the
    // push.
    track(rec: Partial<PrRecord> & { cardId: string }): PrRecord {
      const records = read();
      const old = records.find((r) => r.cardId === rec.cardId);
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { noneSeen, ...kept } = old ?? ({} as Partial<PrRecord>);
      const next = { ...kept, ...rec, phase: rec.phase ?? 'ci' } as PrRecord;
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
