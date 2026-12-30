import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

type Followed = {
  cardId: string;
  projectId: string;
  repo: string;
  number: number;
  url: string;
  branch: string;
  // 'building': a card build's draft that landing has not taken up yet, even once the build has ended.
  // 'blocked': left to the user, also on hold in Backlog.
  phase: 'building' | 'ci' | 'review' | 'blocked';
  noneSeen?: number;
  // When the first of those looks without checks was.
  noneSince?: number;
  // The upkeep failure repeating now.
  failure?: { message: string; count: number; since: number; blocked: boolean };
};
// `base`: the project branch that the pull request goes into. One of kind 'ticket' goes into main.
// `gatedHead`: the commit that landing's gates passed on.
export type KindOfTicketPr = { kind: 'ticket' } | { kind: 'project-ticket'; base: string; gatedHead?: string };
type Kind = KindOfTicketPr | { kind: 'project' };
export type PrRecord = Followed & Kind;

export const baseOfPr = (rec: PrRecord, main: string): string => (rec.kind === 'project-ticket' ? rec.base : main);

export const isNoLongerTeamsDraft = ({ phase }: PrRecord): boolean => phase !== 'building';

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
    track(rec: Partial<Followed> & { cardId: string } & Kind): PrRecord {
      const records = read();
      const old = records.find((r) => r.cardId === rec.cardId);
      type OnBase = { base: string; gatedHead: string };
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { noneSeen, noneSince, base, gatedHead, ...kept } = (old ?? {}) as Partial<Followed & OnBase>;
      const next = { ...kept, ...rec, phase: rec.phase ?? 'ci' } as PrRecord;
      write([...records.filter((r) => r !== old), next]);
      return next;
    },
    update(cardId: string, changes: Partial<Followed>) {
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

// Upkeep then leaves the pull request alone until the user moves its card back. A draft stays its team's.
export function leaveToUserFromNowOn(prs: PrStore, cardId: string): void {
  const rec = prs.get(cardId);
  if (rec !== null && isNoLongerTeamsDraft(rec)) prs.update(cardId, { phase: 'blocked', noneSeen: 0 });
}
