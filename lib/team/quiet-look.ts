import { randomUUID } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { findTranscript } from '../transcripts.ts';
import { readGithubTokens } from '../watch/github-tokens.ts';
import { oneLine } from '../watch/text.ts';
import type { Ctx, StatusFile } from '../watch/types.ts';
import { worktreeOf, type Build, type PhaseOf } from './build.ts';
import type { RoleOrder } from './card-types.ts';
import { lineNotThere } from './cited-lines.ts';
import { handoffPathFor, notePathFor } from './core/card-files.ts';
import { troubleWith, type Trouble } from './core/decisions/claude-trouble.ts';
import {
  afterLook,
  isTimeToLook,
  looksSince,
  nextLookAt,
  spokeAfterLastLook,
  type Looks,
  type Verdict,
} from './core/decisions/quiet-role.ts';
import { minutesInWords } from './core/line-format.ts';
import { noteFileText } from './core/note.ts';
import type { Investigation, TemperDid } from './core/ticket/investigations.ts';
import type { SessionTestRuns } from './core/ticket/test-runs.ts';
import type { DoneHandoff, Handoff, Invocation, Note, SessionResult } from './core/types.ts';
import { keepLog } from './local-files.ts';
import { makeLookWorktree, type LookWorktree } from './look-worktree.ts';
import { startRole, type RoleSession, type SessionEnded } from './role-session.ts';
import { workerOf } from './round.ts';
import { accountFor, addSessionBeside } from './session-accounts.ts';
import { brokenTool, readSessionResult, reasonOf, redacted, resultOfBadEnd } from './session-result.ts';
import { sessionTestRuns, tasksOfRole } from './session-test-runs.ts';
import { mayStartRole } from './waiting-for-claude.ts';

type AtStart = Pick<Investigation, 'at' | 'about' | 'quietMinutes' | 'running'> & { worker: string };
type RunningLook = AtStart & { session: RoleSession; worktree: LookWorktree; tip: string };
type LookSession = {
  order: RoleOrder;
  startMessage: string;
  ended: SessionEnded;
  report: string | null;
  log: string | null; // its copy on the VM
  testRuns: SessionTestRuns;
};

export type SettledLook = Investigation & {
  worker: string; // whom it looked at
  metOutage: boolean;
  session: LookSession | null; // null: not started
};
// Why Claude could not be used for a look.
type Hindrance = { trouble: Trouble; errorText: string };
export type Look = {
  soFar: Looks;
  hindrance: Hindrance | null; // of the last look, if the role was silent all through it
  running: RunningLook | null;
  unsaved: readonly SettledLook[];
};

type Watched = { phase: PhaseOf<'running'>; lastActivityAt: number; runningNow: string | null };
type Outcome = {
  verdict: Verdict;
  hindrance: Hindrance | null;
  session: LookSession | null;
};

const MINUTE = 60_000;
const LONGEST_LOOK_MS = 15 * MINUTE;
const LONGEST_COMMAND = 300;
const NOT_IN_TIME = 'it had not finished after 15 minutes, and temper stopped it';

export const NO_LOOK: Look = {
  soFar: { withoutProgress: 0, lastLookAt: null, lastLook: null, notBefore: null, waitsInARow: 0 },
  hindrance: null,
  running: null,
  unsaved: [],
};

// One step of a look at the role that runs. It never throws, as the role goes on whatever happens to a look.
export async function lookBeside(
  build: Build,
  ctx: Ctx,
  phase: PhaseOf<'running'>,
): Promise<{ look: Look; ended: Investigation | null }> {
  const { look, m, o } = build;
  const role = phase.session.poll();
  if (role.state === 'ended') return { look, ended: null };
  const watched = { phase, lastActivityAt: role.lastActivityAt, runningNow: role.runningNow };
  if (look.running !== null) return follow(build, ctx, look.running, watched);
  const quiet = { now: o.now(), lastActivityAt: role.lastActivityAt, quietMs: o.limits.quietMs };
  if (!mayStartRole(m) || !isTimeToLook(quiet, look.soFar)) return { look, ended: null };
  return startLook(build, ctx, watched);
}

// Null once the role speaks or ends. What passes by itself is over once temper looks again.
export function whatHindersLooks({ phase, look, o }: Pick<Build, 'phase' | 'look' | 'o'>): Hindrance | null {
  if (phase.kind !== 'running') return null;
  const role = phase.session.poll();
  if (role.state === 'ended' || spokeAfterLastLook(look.soFar, role.lastActivityAt)) return null;
  const { hindrance, running, soFar } = look;
  if (hindrance?.trouble.kind !== 'wait') return hindrance;
  if (running !== null) return null;
  const until = nextLookAt({ lastActivityAt: role.lastActivityAt, quietMs: o.limits.quietMs }, soFar);
  return { ...hindrance, trouble: { ...hindrance.trouble, until } };
}

export function whatLooksWaitFor(build: Pick<Build, 'phase' | 'look' | 'o' | 'card'>): StatusFile['waitsFor'] {
  const trouble = whatHindersLooks(build)?.trouble;
  if (trouble === undefined) return null;
  const { ticket } = build.card;
  if (trouble.kind === 'ask-user') return { what: trouble.why, until: null, ticket };
  return { what: `${trouble.waitedFor}-at-look`, until: new Date(trouble.until).toISOString(), ticket };
}

export async function stopLook({ running }: Look): Promise<void> {
  await running?.session.stop();
}

// Once the role has ended and its look was stopped. It never throws.
export function lookOfEndedRole(build: Build, ctx: Ctx, { session }: PhaseOf<'running'>): Look {
  const { look } = build;
  if (look.running === null) return look;
  const lookEnd = look.running.session.poll();
  if (lookEnd.state === 'running') return look;
  const role = session.poll();
  const wasStoppedToo = role.state === 'ended' && role.stoppedByWatcher;
  const whyStopped = wasStoppedToo
    ? 'temper stopped it together with the role'
    : 'the role ended first, and temper stopped it';
  const outcome = settle(build, ctx, look.running, lookEnd, whyStopped);
  const temperDid = wasStoppedToo ? 'stopped-card' : 'role-had-ended';
  return withSettled(look, settledLook(look.running, outcome, null, temperDid));
}

// Of the newest look that is not on the card yet.
export function withWhatTemperDid(look: Look, temperDid: TemperDid): Look {
  const { unsaved } = look;
  const newest = unsaved.length - 1;
  return { ...look, unsaved: unsaved.map((one, index) => (index === newest ? { ...one, temperDid } : one)) };
}

async function startLook(build: Build, ctx: Ctx, watched: Watched) {
  const { o, look, card } = build;
  const at = o.now();
  const quietMinutes = Math.floor((at - watched.lastActivityAt) / MINUTE);
  const { round } = watched.phase;
  const { role, task } = round.step;
  const worker = workerOf(round);
  const running = runningInWords(build, watched.runningNow, quietMinutes);
  const start: AtStart = { at, about: { role, task }, quietMinutes, running, worker };
  let worktree: LookWorktree | null = null;
  try {
    const tip = worktreeOf(build).tip();
    const sessionId = randomUUID();
    worktree = makeLookWorktree(ctx, sessionId, tip);
    const order = orderLook(build, watched, start, { sessionId, folder: worktree.path });
    const { note, retryNotes, notePath } = order.invocation;
    if (notePath !== null) worktree.writeNote(notePath, noteFileText(note, retryNotes) ?? '');
    addSessionBeside(o, card, sessionId);
    const team = { options: o, safetyNetDir: build.m.safetyNet as string, clone: ctx.clone, projectId: ctx.projectId };
    const session = await startRole(team, order);
    say(build, `role started — the Investigator, about ${worker}, on ${order.model}`);
    const soFar = looksSince(look.soFar, watched.lastActivityAt);
    return { look: { ...look, soFar, running: { ...start, session, worktree, tip } }, ended: null };
  } catch (err) {
    const reason = reasonOf(err, o);
    attempt(build, 'its worktree is still there', () => worktree?.remove());
    say(build, `note — the Investigator could not look at ${worker}: ${reason}`);
    const verdict = failed(build, `it could not be started: ${reason}`);
    return endLook(build, watched, start, { verdict, hindrance: null, session: null });
  }
}

function orderLook(
  build: Build,
  { phase, lastActivityAt }: Watched,
  { quietMinutes, running }: AtStart,
  { sessionId, folder }: { sessionId: string; folder: string },
): RoleOrder {
  const { o, look } = build;
  const { path } = worktreeOf(build);
  const watched = phase.round.order.invocation;
  const { ticket, slug, base, gates, cardType, docsOnly, task, round } = watched;
  const note: Note = {
    from: 'watcher',
    to: 'investigator',
    about: { role: watched.role, task, round },
    reason: 'quiet-session',
    quietMinutes,
    runningNow: running,
    log: findTranscript(o.env.HOME ?? o.home, watched.sessionId, o.env) ?? 'none',
    worktree: path,
    lastLook: looksSince(look.soFar, lastActivityAt).lastLook,
  };
  const invocation: Invocation = {
    ticket,
    slug,
    base,
    gates,
    cardType,
    docsOnly,
    projectDesign: null,
    task,
    round,
    sessionId,
    role: 'investigator',
    reviewRange: null,
    engineerHandoff: null,
    note,
    retryNotes: [],
    notePath: notePathFor({ slug, task, role: 'investigator', round, sessionId }),
  };
  return { invocation, model: 'Sonnet', worktree: folder, looksAt: path };
}

// Redacted first: a secret with several lines, or one that is cut, is no longer recognised.
function runningInWords({ o }: Build, runningNow: string | null, quietMinutes: number): string | null {
  if (runningNow === null) return null;
  return `${oneLine(redacted(runningNow, o)).slice(0, LONGEST_COMMAND)}, for ${minutesInWords(quietMinutes)}`;
}

async function follow(build: Build, ctx: Ctx, running: RunningLook, watched: Watched) {
  const { look, o } = build;
  const atWork = { look, ended: null };
  const before = running.session.poll();
  // temper is about to stop, and that stop then settles the look.
  if (before.state === 'ended' && before.stoppedByWatcher) return atWork;
  if (before.state === 'running' && o.now() - running.at < LONGEST_LOOK_MS) return atWork;
  await stopLook(look);
  const ended = running.session.poll();
  if (ended.state === 'running') return atWork;
  const outcome = settle(build, ctx, running, ended, NOT_IN_TIME);
  // What the role printed while this look was settled is read first.
  await eventLoopRound();
  return endLook(build, watched, running, outcome);
}

// One immediate can come before the next read of the pipes, the second only after it.
async function eventLoopRound(): Promise<void> {
  await setImmediate();
  await setImmediate();
}

function endLook(build: Build, { phase }: Watched, start: AtStart, outcome: Outcome) {
  const { o, look } = build;
  const { verdict, hindrance } = outcome;
  const role = phase.session.poll();
  if (role.state === 'ended') {
    const settled = settledLook(start, outcome, null, 'role-had-ended');
    return { look: withSettled(look, settled), ended: settled };
  }
  const { lastActivityAt } = role;
  const notBefore = hindrance?.trouble.kind === 'wait' ? hindrance.trouble.until : null;
  const after = afterLook(look.soFar, verdict, { startedAt: start.at, now: o.now(), lastActivityAt, notBefore });
  const { stopBecause } = after;
  if (stopBecause !== null) say(build, `note — the Investigator finds ${start.worker} stuck: ${stopBecause}`);
  const hasSpoken = lastActivityAt > start.at;
  const ifSilent = stopBecause === null ? 'left-alone' : 'stopped-card';
  const settled = settledLook(start, outcome, stopBecause, hasSpoken ? 'role-went-on' : ifSilent);
  const sinceLook = { soFar: after.looks, hindrance: hasSpoken ? null : hindrance };
  return { look: { ...withSettled(look, settled), ...sinceLook }, ended: settled };
}

function settledLook(
  { at, about, quietMinutes, running, worker }: AtStart,
  { verdict, hindrance, session }: Outcome,
  stopBecause: string | null,
  temperDid: TemperDid,
): SettledLook {
  const metOutage = hindrance?.trouble.kind === 'wait' && hindrance.trouble.waitedFor === 'outage';
  return { at, about, quietMinutes, running, worker, verdict, metOutage, session, stopBecause, temperDid };
}

function withSettled(look: Look, settled: SettledLook): Look {
  return { ...look, running: null, unsaved: [...look.unsaved, settled] };
}

// What is done here is done once, however often the card has to be written again.
function settle(build: Build, ctx: Ctx, running: RunningLook, ended: SessionEnded, whyStopped: string): Outcome {
  const { o, m, card, branch, look } = build;
  const { session, worktree, about, worker } = running;
  const { order, startMessage } = session;
  // A token rotated while the session ran must be known before its log is redacted.
  readGithubTokens(o, m);
  const result = resultOfLook(build, running, ended);
  const report = attempt(build, 'its report could not be read', () => worktree.read(handoffPathFor(order.invocation)));
  const errorText = redacted(ended.errorText, o);
  const verdict = ended.stoppedByWatcher ? failed(build, whyStopped) : verdictIn(build, order, result, errorText);
  const log = attempt(build, 'its log is not kept', () => keepLog(o, order.invocation));
  const { sessionId, gates } = order.invocation;
  const from = `the Investigator, about ${worker}`;
  const testRuns = sessionTestRuns(o, {
    sessionId,
    worktree: worktree.path,
    from,
    at: ended.endedAt,
    gates,
    tasks: tasksOfRole(build.progress.plan, about.task),
    report,
  });
  const outcome = `${from}: ${verdict.result}, ${verdict.cause}`;
  attempt(build, 'its cost is not counted', () =>
    accountFor(o, card, { sessionId, repo: ctx.host.repo, temper: m.version, outcome, ended }),
  );
  // What cannot be deleted now goes at the next start of temper.
  attempt(build, 'its worktree is still there', () => worktree.remove());
  const at = { now: o.now(), triesSoFar: look.soFar.waitsInARow, errorText, branch };
  const trouble = result.kind === 'unavailable' ? troubleWith(result.why, at) : null;
  const hindrance = trouble === null ? null : { trouble, errorText };
  return { verdict, hindrance, session: { order, startMessage, ended, report, log, testRuns } };
}

function resultOfLook({ o }: Build, { session, worktree, tip }: RunningLook, ended: SessionEnded): SessionResult {
  const badEnd = resultOfBadEnd(ended);
  if (badEnd !== null) return badEnd;
  try {
    worktree.refuseUnsafe();
  } catch (err) {
    return brokenTool(err, o);
  }
  return readSessionResult(o, session.order, ended, {
    startCommit: tip,
    base: { atStart: tip, now: tip },
    byOthers: [],
    reviewed: null,
    earlierSessionIds: [],
    criteria: [],
    designFiles: null,
    testFiles: [],
    mustChangeDocs: false,
    isAfterCodeFinding: false,
  });
}

function verdictIn(build: Build, order: RoleOrder, result: SessionResult, errorText: string): Verdict {
  switch (result.kind) {
    case 'accepted':
      return verdictOf(build, order, result.handoff);
    case 'refused':
      return failed(build, `its report was refused: ${result.refused}`);
    case 'no-handoff':
      return failed(build, 'it ended without writing a report');
    case 'broken-tool':
      return failed(build, `its report could not be checked: ${result.reason}`);
    case 'died':
      return failed(build, withError('it crashed', errorText));
    case 'unavailable':
      return failed(build, withError('Claude could not be used', errorText));
  }
}

function verdictOf(build: Build, { looksAt, worktree }: RoleOrder, handoff: Handoff): Verdict {
  if (handoff.kind === 'question') return failed(build, `it asked a question: ${handoff.questions.join(' ')}`);
  if (handoff.kind === 'stuck') return failed(build, `it could not finish: ${handoff.error}`);
  const { cause } = handoff.fields;
  const evidence = [handoff.fields.evidence].flat();
  const folders = [looksAt, worktree].filter((folder) => folder !== undefined);
  const missing = lineNotThere(evidence, folders);
  if (missing !== null) return failed(build, `its report names ${missing}, which temper can't find`);
  return {
    result: resultIn(handoff),
    cause: quoted(build, String(cause)),
    evidence: evidence.map((line) => quoted(build, line)),
  };
}

function resultIn({ fields: { look, progress } }: DoneHandoff): Verdict['result'] {
  if (look === 'stuck') return 'stuck';
  return progress === 'yes' ? 'working' : 'no progress';
}

function failed(build: Build, cause: string): Verdict {
  return { result: 'failed', cause: quoted(build, cause), evidence: [] };
}

const quoted = ({ o }: Build, text: string): string => oneLine(redacted(text, o));
const withError = (what: string, error: string): string => (error === '' ? what : `${what}: ${error}`);

export function attempt<T>(build: Build, whatFailed: string, run: () => T): T | null {
  try {
    return run();
  } catch (err) {
    say(build, `note — of a look of the Investigator, ${whatFailed}: ${reasonOf(err, build.o)}`);
    return null;
  }
}

export function say({ o, card }: Build, line: string): void {
  try {
    o.post(`${card.ticket} watch: ${line}`);
  } catch {
    // A full disk refuses the event log: the role still goes on.
  }
}
