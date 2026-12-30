import { readySafetyNet } from '../safety-net.ts';
import { firstLine } from './text.ts';
import type { Memo, Options } from './types.ts';

// Safety Net's package and rules must be in place before any card session: without its rules the session would
// run with no push ban. Tried again each cycle while it fails, and said once.
export function safetyNetReady(o: Options, m: Memo) {
  if (m.safetyNet) return true;
  try {
    m.safetyNet = readySafetyNet({ home: o.home, npm: o.npm });
    m.safetyNetProblem = null;
    return true;
  } catch (err) {
    const why = `no card session can start: ${firstLine(err)}`;
    if (m.safetyNetProblem !== why) o.post(`watch: waiting — ${why}`);
    m.safetyNetProblem = why;
    return false;
  }
}
