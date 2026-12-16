import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// A record: { cardId, projectId, repo, number, url, branch, kind: 'ticket' | 'project', ciTries,
// phase: 'ci' | 'review' | 'fixing' | 'blocked', noneSeen, failure }. `failure` is the upkeep failure repeating now:
// { message, count, since, blocked }.
export function prStore(file) {
  const read = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []);
  // Written whole or not at all: a crash mid-write leaves the old file.
  const write = (records) => {
    mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify(records, null, 2)}\n`);
    renameSync(temp, file);
  };
  const get = (cardId) => read().find((r) => r.cardId === cardId) ?? null;
  return {
    all: read,
    get,
    // A card pushed again goes back to waiting on CI, keeping the fix tries it has spent and forgetting any
    // empty checks seen before the push.
    track(rec) {
      const records = read();
      const old = records.find((r) => r.cardId === rec.cardId);
      const { noneSeen, ...kept } = old ?? {};
      const next = { ciTries: 0, ...kept, ...rec, phase: 'ci' };
      write([...records.filter((r) => r !== old), next]);
      return next;
    },
    update(cardId, changes) {
      const records = read();
      const old = records.find((r) => r.cardId === cardId);
      if (!old) return null;
      const next = { ...old, ...changes, cardId };
      write(records.map((r) => (r === old ? next : r)));
      return next;
    },
    drop(cardId) { write(read().filter((r) => r.cardId !== cardId)); },
  };
}
