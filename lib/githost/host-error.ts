// The line of git's output that names the branch and why, among what the server had to say.
const REFUSED_PUSH = /! \[(remote )?rejected\].*/;
const REMOTE_LINE = 'remote:';
const REMOTE_SAID_MAX = 2000;

// Which rule, file or secret was at fault. Cut between lines only: half a secret would no longer be found and redacted.
const remoteSaid = (output: string) => {
  let said = '';
  for (const line of output.split('\n').filter((l) => l.startsWith(REMOTE_LINE))) {
    const words = line.slice(REMOTE_LINE.length).trim();
    if (said.length + words.length > REMOTE_SAID_MAX) break;
    if (words) said += ` ${words}`;
  }
  return said;
};

// A gh call or a git network command (fetch, ls-remote, push) that failed. Most are GitHub or the network having a
// bad moment, so a land waits and tries again. Trying again won't fix a push GitHub refused: kind 'rejected' is one
// that is not a fast-forward, 'declined' one that a rule or the token's rights forbid. 'refused' is any other answer
// that is not known to pass.
export type HostErrorKind = 'transient' | 'rejected' | 'declined' | 'refused';
type Failure = { stderr?: unknown; stdout?: unknown; status?: unknown; message?: unknown } | undefined;

const errorOutput = (err: unknown) => String((err as Failure)?.stderr || (err as Failure)?.message || err).trim();

export class HostError extends Error {
  declare kind: HostErrorKind;
  declare stdout: unknown;
  declare stderr: unknown;
  declare status: unknown;
  constructor(err: unknown, kind: HostErrorKind = 'transient') {
    const said = errorOutput(err);
    const why = (REFUSED_PUSH.exec(said)?.[0] ?? said.split('\n')[0]) || 'host command failed';
    const details = kind === 'declined' ? remoteSaid(said) : '';
    super(details ? `${why}:${details}` : why);
    this.name = 'HostError';
    this.kind = kind;
    this.stdout = (err as Failure)?.stdout;
    this.stderr = (err as Failure)?.stderr;
    this.status = (err as Failure)?.status;
  }
}

export class DraftsUnavailable extends HostError {}

// How gh says that it could not reach GitHub, or that GitHub is down or wants fewer requests. A query that fails names
// "HTTP 502", and a change "status code: 502".
const OUT_OF_REACH = new RegExp([
  String.raw`\b(HTTP|status code:) (5\d\d|429)\b`, 'rate limit', 'error connecting to', 'dial tcp', 'no such host',
  'i/o timeout', 'handshake timeout', 'deadline exceeded', '(operation|connection) timed out',
  'connection (refused|reset)', 'network is unreachable', 'broken pipe', String.raw`\bEOF\b`,
].join('|'), 'i');
export const NO_DRAFTS = /Draft pull requests are not supported in this repository/;
// Only what git gives as the reason, in brackets after the branch, up to a ref it quotes: a branch is named after its
// card's title.
const NOT_FAST_FORWARD = /rejected\]\s+\S+ -> \S+ \((non-fast-forward|fetch first)\)/;
const DECLINED = /\[remote rejected\]\s+\S+ -> \S+ \([^']*(declined|refusing to allow)/;

export const stderrOf = (err: unknown) => String((err as Failure)?.stderr ?? '');
export const pushFailureKind = (err: unknown): HostErrorKind => {
  const said = stderrOf(err);
  if (NOT_FAST_FORWARD.test(said)) return 'rejected';
  return DECLINED.test(said) ? 'declined' : 'transient';
};

export const refusedUnlessOutOfReach = (err: unknown): HostErrorKind => (OUT_OF_REACH.test(stderrOf(err)) ? 'transient' : 'refused');

export const hostCall = <T>(fn: () => T, kindOf: (err: unknown) => HostErrorKind = () => 'transient') => {
  try { return fn(); } catch (err) { throw new HostError(err, kindOf(err)); }
};
