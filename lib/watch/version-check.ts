import { readVersion, versionText } from '../version.ts';
import { VersionChanged } from './refusals.ts';
import type { Memo, Options } from './types.ts';

// The version on disk, when it isn't the one this watcher started with. One that can't be read (npm may be halfway
// through replacing it) is no change.
function newVersion(o: Options, m: Memo) {
  const onDisk = readVersion(o.pluginDir);
  return onDisk === m.version ? null : onDisk;
}

export function stopIfUpdated(o: Options, m: Memo) {
  const to = newVersion(o, m);
  if (!to) return;
  const changed = new VersionChanged(versionText(m.version), to);
  o.post(`watch: ${changed.message}, restarting`);
  throw changed;
}
