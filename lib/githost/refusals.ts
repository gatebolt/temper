// What a failed git push, fetch or gh call printed, read for the watcher: the line that says why, whether trying
// again could help, and how the user fixes a refusal GitHub won't change its mind about.
import { redact } from '../events.ts';

// 'transient': the network or GitHub having a bad moment, worth trying again. 'rejected': a push refused as not a
// fast-forward. 'refused': anything else, which a retry won't change.
export type FailureKind = 'transient' | 'rejected' | 'refused';

// GitHub refusing a workflow file for want of the Workflows permission or the workflow scope.
export const WORKFLOW_REFUSAL = /refusing to allow .* workflow|`workflow` scope|workflows? permission/i;
const NOT_FAST_FORWARD = /non-fast-forward|\(fetch first\)/;
// Rate limits and cut-off transfers, whatever status code GitHub gives them.
const BAD_MOMENT = new RegExp([
  'rate limit', '\\b429\\b', 'was submitted too quickly', 'curl 18', 'transfer closed', 'stream error',
  'unexpected EOF', 'context deadline exceeded',
].join('|'), 'i');
// A refusal says so, even when a dropped connection follows it.
const REFUSAL = /\[remote rejected\]|\b40[134]\b|denied|not found|not accessible|protected branch|GH0\d\d/i;
const PASSING = new RegExp([
  'Could not resolve host', 'Connection timed out', 'Connection reset', 'Connection refused', 'Operation timed out',
  'Failed to connect', 'early EOF', 'i/o timeout', 'TLS handshake timeout', 'error connecting to',
  'returned error: 5\\d\\d', 'HTTP 5\\d\\d', 'remote end hung up unexpectedly',
].join('|'), 'i');
// The lines git and gh start a reason with.
const REASON = /^(!|error:|fatal:|remote:)/;
const ERROR_LINES = 40;
const SETTINGS = 'https://github.com/settings/personal-access-tokens';

const linesOf = (stderr: string) => String(stderr).split('\n').map((l) => l.trim()).filter(Boolean);

// The line that says why: never git's `To <url>` line, which every push prints first.
export function reasonLine(stderr: string) {
  const lines = linesOf(stderr).filter((l) => !/^To \S+$/.test(l));
  return lines.find((l) => REASON.test(l)) ?? lines[0] ?? '';
}

export function failureKind(stderr: string): FailureKind {
  // A url or repo name can hold a refusal's words, as `acme/api-404` does.
  const text = String(stderr).replace(/'?https?:\/\/[^\s']+'?/g, '');
  if (NOT_FAST_FORWARD.test(text)) return 'rejected';
  if (BAD_MOMENT.test(text)) return 'transient';
  if (REFUSAL.test(text)) return 'refused';
  return PASSING.test(text) ? 'transient' : 'refused';
}

// The fix for a refusal temper knows, in plain words, or null.
export function fixFor(stderr: string) {
  const text = String(stderr);
  const give = (permission: string) => `give the token **${permission}: Read and write** for this repo at ${SETTINGS}`
    + ' (a classic token needs the matching scope), then move the card to Ready';
  if (WORKFLOW_REFUSAL.test(text)) return give('Workflows');
  if (/protected branch|GH006|GH013/i.test(text)) {
    return 'the branch is protected on GitHub: let the token\'s user push to it, or change the rule, then move the '
      + 'card to Ready';
  }
  if (/createPullRequest|pull request/i.test(text) && /not accessible|\b403\b|denied/i.test(text)) {
    return give('Pull requests');
  }
  if (/Repository not found|\b404\b/i.test(text)) {
    return 'the token can\'t see the repo: give it access to this repo, or check the repo\'s name, then move the card to '
      + 'Ready';
  }
  if (/denied|not accessible|\b403\b/i.test(text)) return give('Contents');
  return null;
}

// The whole of what was printed, for a card note: tokens redacted, its last lines only, in a fence it can't close.
export function errorBlock(stderr: string, secrets: string[]) {
  const lines = redact(String(stderr), secrets).replaceAll('```', "'''").trimEnd().split('\n').slice(-ERROR_LINES);
  return `\`\`\`\n${lines.join('\n')}\n\`\`\``;
}
