import type { Versions } from '../relay.ts';
import { readVersion, versionText } from '../version.ts';
import { VersionChanged } from './refusals.ts';
import type { Memo, Options } from './types.ts';

// The version on disk, when it isn't the one this watcher started with. One that can't be read (npm may be halfway
// through replacing it) is no change.
function newVersion(o: Options, m: Memo) {
  const onDisk = readVersion(o.pluginDir);
  return onDisk === m.version ? null : onDisk;
}

export function updatedWarning(o: Options, m: Memo) {
  const to = newVersion(o, m);
  return (
    to &&
    `⚠ temper was updated from ${versionText(m.version)} to ${to} while this session was running, so it may ` +
      'have used files from both.'
  );
}

export const versionsLine = (m: Memo, v: Versions | null) =>
  `temper ${versionText(m.version)}, ` +
  `Claude Code ${versionText(v?.claude)}, Superpowers ${versionText(v?.superpowers)}, ` +
  `Matt's skills ${versionText(v?.skills)}`;

export function stopIfUpdated(o: Options, m: Memo) {
  const to = newVersion(o, m);
  if (!to) return;
  const changed = new VersionChanged(versionText(m.version), to);
  o.post(`watch: ${changed.message}, restarting`);
  throw changed;
}
