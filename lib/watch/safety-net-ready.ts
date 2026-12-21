import { botFilePath, keyFilePath } from '../keyfile.ts';
import { mirrorsDir, trashDir } from '../paths.ts';
import { ensureSafetyNet, writeSafetyNetConfig } from '../safety-net.ts';
import { firstLine } from './text.ts';
import type { Memo, Options } from './types.ts';

// Safety Net's package and rules must be in place before any card session: without its rules the session would
// run with no push ban. Tried again each cycle while it fails, and said once.
export function safetyNetReady(o: Options, m: Memo) {
  if (m.safetyNet) return true;
  try {
    const pkgDir = ensureSafetyNet({ stateDir: o.paths.state, ...(o.npm ? { npm: o.npm } : {}) });
    writeSafetyNetConfig({
      dir: o.paths.safetyNet,
      keyFile: keyFilePath(o.home),
      botFile: botFilePath(o.home),
      stateDir: o.paths.state,
      mirrorsDir: mirrorsDir(o.home),
      trashDir: trashDir(o.home),
      home: o.home,
    });
    m.safetyNet = pkgDir;
    m.safetyNetProblem = null;
    return true;
  } catch (err) {
    const why = `no card session can start: ${firstLine(err)}`;
    if (m.safetyNetProblem !== why) o.post(`watch: waiting — ${why}`);
    m.safetyNetProblem = why;
    return false;
  }
}
