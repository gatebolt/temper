import type { Board, Card } from './board.ts';
import { redact } from './events.ts';
import { compareWithBase, type FailedCheck } from './githost/checks.ts';
import type { GitHost } from './githost/github.ts';
import { commitOf } from './githost/mirror.ts';
import type { PrRecord, PrStore } from './prs.ts';
import {
  notGivenToTeam, pullRequestStopped, pullRequestStoppedUntilBaseIsRight,
} from './team/core/decisions/stops.ts';
import { fenceLongerThanAnyIn } from './team/core/markdown.ts';
import { cutTo, type NeedsYou } from './team/core/ticket/needs-you.ts';
import { waitsForBase } from './team/core/ticket/pull-request-story.ts';
import { withJsonForms } from './transcripts.ts';
import type { UpkeepResult } from './upkeep.ts';
import type { CardSpeaker } from './watch/card-speaker.ts';

// What a comment has room for, with the words around it.
const CI_TEXT_KEPT = 9_000;

function fenced(text: string) {
  const fence = fenceLongerThanAnyIn(text);
  return `${fence}\n${text.trimEnd()}\n${fence}`;
}

const logOf = (host: GitHost, { jobId }: FailedCheck) => (jobId === null ? null : host.jobLog(jobId));

function firstLogOf(host: GitHost, failed: FailedCheck[]) {
  for (const check of failed) {
    const log = logOf(host, check);
    if (log !== null) return log;
  }
  return '(GitHub has no log of these checks)';
}

// The names come first, and however many they are, the end of the log has room too.
function namesAndLog(checks: string[], log: string) {
  const names = cutTo(CI_TEXT_KEPT / 2, checks.join('\n'));
  return `${names}\n\n${log.slice(names.length - CI_TEXT_KEPT)}`;
}

type RedCi = Pick<CardSpeaker, 'tell' | 'sendToTeam'> & {
  rec: PrRecord; card: Card; base: string; head: string; board: Board; host: GitHost; prs: PrStore;
  secrets: () => string[]; blockFor: (needs: NeedsYou) => Promise<void>; say: (what: string) => void;
};

export async function followRedCi({
  rec, card, base, head, board, host, prs, secrets, tell, sendToTeam, blockFor, say,
}: RedCi): Promise<UpkeepResult> {
  const failed = host.failedChecks(head);
  const compared = compareWithBase(failed, host.ciFor(failed, commitOf(host.mirror, base)));
  if (compared.kind === 'none-failed') return 'waiting';
  if (compared.kind === 'base-goes-on') {
    // So that checks that pass by then make it ready to merge again.
    prs.update(rec.cardId, { phase: 'ci', noneSeen: 0 });
    await tell(card, waitsForBase(compared.check.name, base));
    return 'waiting';
  }
  const withoutSecrets = (text: string) => redact(text, withJsonForms(secrets()));
  // The end of a log is what says why.
  const endOf = (log: string) => withoutSecrets(log).slice(-CI_TEXT_KEPT);
  // A comment of its own, as NEEDS YOU keeps the start of a long text.
  const showFailure = (text: string) => board.comment(card.id, `CI failed:\n\n${fenced(text)}`);
  if (compared.kind === 'fails-too') {
    const { check } = compared;
    await showFailure(endOf(logOf(host, check) ?? `(GitHub has no log of ${check.name})`));
    await blockFor(pullRequestStoppedUntilBaseIsRight(
      `The check ${check.name} failed on the pull request ${rec.url}, and it fails on ${base} too, so temper starts no `
      + 'fix.\nThe end of its log is in the comment above.', base));
    say(`${check.name} is red on ${base} too — blocked`);
    return 'blocked';
  }
  const [first, ...others] = failed.map(({ name }) => withoutSecrets(name));
  const checks: [string, ...string[]] = [first, ...others];
  const log = endOf(firstLogOf(host, failed));
  const failure = { reason: 'ci-failed', commit: head, checks, log } as const;
  const { isSent, whyNot } = await sendToTeam(card, { kind: 'landing-failed', failure });
  if (isSent) return 'fixing';
  await showFailure(namesAndLog(checks, log));
  const happened = `CI failed on the pull request ${rec.url}.\nThe comment above names the checks that failed, and has the `
    + 'end of a log, if GitHub has one.';
  await blockFor(pullRequestStopped(notGivenToTeam(happened, whyNot), rec.branch));
  say('CI red — blocked');
  return 'blocked';
}
