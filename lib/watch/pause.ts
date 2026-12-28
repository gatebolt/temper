import { readPause } from '../vm/pause.ts';
import type { Memo, Options } from './types.ts';
import { writeStatus } from './status.ts';

// A command ends its own pause.
export const isPausedByUser = ({ home }: Pick<Options, 'home'>): boolean => readPause(home)?.by === 'user';

// Whether the user or a command has paused the watcher. A waiting command takes `watcherPaused` as the word that no
// card is being built or will start, so it is written only here, and this is called only while no build is held.
export function pausedNow(o: Options, m: Memo) {
  const pause = readPause(o.home);
  if (pause && pause.since !== m.watcherPaused?.since) {
    o.post(`watch: paused — by ${pause.by} since ${pause.since}; no card session starts`);
  }
  if (!pause && m.watcherPaused) o.post('watch: pause ended');
  m.watcherPaused = pause && { since: pause.since, idle: true };
  writeStatus(o, m);
  return !!pause;
}
