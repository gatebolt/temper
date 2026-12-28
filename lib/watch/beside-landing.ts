import { setTimeout as wait } from 'node:timers/promises';
import { tickBuild } from './building.ts';
import { writeStatus } from './status.ts';
import { firstLine } from './text.ts';
import type { CardBuild, CycleOptions, Memo } from './types.ts';

// A landing runs the gates, which can take long. The card being built is still looked at, one poll after another, and
// the last one has ended when this returns.
export async function besideLanding<T>(o: CycleOptions, m: Memo, land: () => Promise<T>): Promise<T> {
  const landed = new AbortController();
  const over = AbortSignal.any([landed.signal, ...(o.signal ? [o.signal] : [])]);
  const polling = pollUntil(over, o, m);
  try {
    return await land();
  } finally {
    landed.abort();
    await polling;
  }
}

async function pollUntil(over: AbortSignal, o: CycleOptions, m: Memo): Promise<void> {
  while (m.build !== null && (await hasWaited(o.pollMs(), over))) {
    if (m.build !== null) await pollBuild(o, m, m.build);
  }
}

// False when it is over before that.
const hasWaited = (ms: number, over: AbortSignal): Promise<boolean> =>
  wait(ms, true, { signal: over }).catch(() => false);

// What fails here, the next poll tries again.
async function pollBuild(o: CycleOptions, m: Memo, build: CardBuild): Promise<void> {
  try {
    m.isListingOld = true;
    await build.backUp();
    await tickBuild(o, m, build, []);
    writeStatus(o, m);
  } catch (err) {
    noteFailure(o, build, err);
  }
}

function noteFailure(o: CycleOptions, { card }: CardBuild, err: unknown): void {
  try {
    const what = 'temper could not look at this card while another one lands, and tries again';
    o.noteOnce(`${card.ticket} watch: note — ${what}: ${firstLine(err)}`);
  } catch {
    // A full disk refuses the event log: the landing still has to end.
  }
}
