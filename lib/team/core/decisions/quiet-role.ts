const MINUTE = 60_000;
const LOOKS_WITHOUT_PROGRESS = 4;
export const LOOK_AGAIN_MS = 15 * MINUTE;
const SHORTEST_QUIET_MS = 15 * MINUTE;

export type Looks = {
  withoutProgress: number;
  lastLookAt: number | null; // when it ended
  lastLook: string | null;
  notBefore: number | null; // Claude takes no requests until then, unless the role speaks
};
export type Verdict = {
  result: 'working' | 'no progress' | 'stuck' | 'failed';
  cause: string;
  evidence: readonly string[];
};
type Quiet = { lastActivityAt: number; quietMs: number };
type AtLook = { startedAt: number; now: number; lastActivityAt: number; notBefore: number | null };

export function quietMsFrom(stallMinutes: number | null): number {
  return Math.max((stallMinutes ?? 0) * MINUTE, SHORTEST_QUIET_MS);
}

export function isTimeToLook({ now, ...quiet }: Quiet & { now: number }, looks: Looks): boolean {
  return now >= nextLookAt(quiet, looks);
}

export function nextLookAt({ lastActivityAt, quietMs }: Quiet, { lastLookAt, notBefore }: Looks): number {
  const lookedSinceItSpoke = lastLookAt !== null && lastLookAt > lastActivityAt;
  if (!lookedSinceItSpoke) return lastActivityAt + quietMs;
  return Math.max(lastActivityAt + quietMs, lastLookAt + LOOK_AGAIN_MS, notBefore ?? 0);
}

export function spokeAfterLastLook({ lastLookAt }: Looks, lastActivityAt: number): boolean {
  return lastLookAt !== null && lastActivityAt > lastLookAt;
}

// What a role did before it last spoke says nothing about its silence now.
export function looksSince(looks: Looks, lastActivityAt: number): Looks {
  return spokeAfterLastLook(looks, lastActivityAt) ? { ...looks, withoutProgress: 0, lastLook: null } : looks;
}

export function afterLook(
  looks: Looks,
  verdict: Verdict,
  { startedAt, now, lastActivityAt, notBefore }: AtLook,
): { looks: Looks; stopBecause: string | null } {
  const before = looksSince(looks, lastActivityAt);
  const spokeDuringLook = lastActivityAt > startedAt;
  if (spokeDuringLook) {
    return { looks: { withoutProgress: 0, lastLookAt: now, lastLook: null, notBefore: null }, stopBecause: null };
  }
  const withoutProgress = countWithoutProgress(before.withoutProgress, verdict);
  const lastLook = verdict.result === 'failed' ? before.lastLook : `${verdict.result}, ${verdict.cause}`;
  return {
    looks: { withoutProgress, lastLookAt: now, lastLook, notBefore },
    stopBecause: whyStop(verdict, withoutProgress),
  };
}

function countWithoutProgress(before: number, { result }: Verdict): number {
  if (result === 'working') return 0;
  return result === 'no progress' ? before + 1 : before;
}

function whyStop({ result, cause }: Verdict, withoutProgress: number): string | null {
  if (result === 'stuck') return cause;
  if (result !== 'no progress' || withoutProgress < LOOKS_WITHOUT_PROGRESS) return null;
  return `it made no progress in ${withoutProgress} looks in a row: ${cause}`;
}
