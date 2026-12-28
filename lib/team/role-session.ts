import { lstatSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { redact } from '../events.ts';
import type { KeyRecord } from '../keys.ts';
import type { Usage, Versions } from '../relay.ts';
import { startSession, type Session, type SessionExit } from '../session.ts';
import { sessionUsage, withJsonForms } from '../transcripts.ts';
import { missingClaude } from '../watch/refusals.ts';
import { firstLine } from '../watch/text.ts';
import type { RoleOrder } from './card-types.ts';
import { notePathFor } from './core/card-files.ts';
import type { ContextSize } from './core/context-size.ts';
import { noteFileText } from './core/note.ts';
import { sessionOutputReader, type OutputReader } from './core/session-output.ts';
import { whyEnded, type EndCause } from './core/why-ended.ts';
import { deleteSettingsFiles, roleCommand, roleSessionFiles, roleStartMessage } from './role-command.ts';
import type { TeamContext } from './role-command.ts';

export type SessionEnded = {
  state: 'ended';
  exit: SessionExit;
  stoppedByWatcher: boolean;
  stoppedAfterReport?: true; // temper stopped it for its full memory, but its report counts
  cause: EndCause;
  reportedError: boolean | null;
  errorText: string;
  usage: Usage | null;
  versions: Versions | null;
  context: ContextSize;
  keys: KeyRecord[];
  startedAt: number;
  endedAt: number;
};
export type SessionPoll =
  | { state: 'running'; lastActivityAt: number; context: ContextSize; runningNow: string | null } // not redacted
  | SessionEnded;
export type RoleSession = {
  readonly order: RoleOrder;
  readonly startMessage: string;
  poll(): SessionPoll;
  stop(): Promise<void>;
  running(): boolean;
};

type Preparation = { team: TeamContext; order: RoleOrder; prompt: string; temporaryFolder: string };
type AtExit = Pick<SessionEnded, 'exit' | 'stoppedByWatcher'>;
type RunningRole = { session: Session; output: OutputReader; startedAt: number; lastActivityAt: () => number };

export class RoleNotStarted extends Error {
  readonly keys: KeyRecord[];
  constructor(cause: unknown, keys: KeyRecord[]) {
    super((cause as Error).message, { cause });
    this.name = 'RoleNotStarted';
    this.keys = keys;
  }
}

export async function startRole(team: TeamContext, order: RoleOrder): Promise<RoleSession> {
  const preparation = prepare(team, order);
  try {
    return follow(preparation, await startProcess(preparation));
  } catch (err) {
    throw new RoleNotStarted(err, await cleanUp(preparation));
  }
}

function prepare(team: TeamContext, order: RoleOrder): Preparation {
  try {
    refuseUnusable(order);
    const prompt = roleStartMessage(order.invocation);
    const temporaryFolder = mkdtempSync(path.join(tmpdir(), `temper-${order.invocation.sessionId}-`));
    return { team, order, prompt, temporaryFolder };
  } catch (err) {
    throw new RoleNotStarted(err, []);
  }
}

function refuseUnusable({ invocation, worktree }: RoleOrder): void {
  if (!statSync(worktree, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`the worktree ${worktree} is not a folder: make it before starting the ${invocation.role}`);
  }
  const { note, retryNotes, notePath, role } = invocation;
  const text = noteFileText(note, retryNotes);
  if (text === null) return;
  const expected = notePathFor(invocation);
  if (notePath !== expected) {
    throw new Error(`the note path is ${notePath}, but this session's note belongs at ${expected}`);
  }
  if (!isPlainFileHolding(path.join(worktree, notePath), text)) {
    throw new Error(`the note at ${notePath} is not on disk as temper wrote it: commit it before starting the ${role}`);
  }
}

function isPlainFileHolding(file: string, text: string): boolean {
  const isPlainFile = lstatSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
  return isPlainFile && readFileSync(file, 'utf8') === text;
}

async function startProcess({ team, order, prompt, temporaryFolder }: Preparation): Promise<RunningRole> {
  const { options, projectId } = team;
  const { sessionId, ticket } = order.invocation;
  const { file: keyFile } = await options.keys.sessionKey({ ticket, sessionId, projectId });
  const command = roleCommand(team, order, { prompt, keyFile, temporaryFolder });
  const { pid: pidFile, stderr: stderrLog } = roleSessionFiles(options, sessionId);
  const output = sessionOutputReader();
  const startedAt = options.now();
  let lastActivityAt = startedAt;
  const session = startSession({
    ...command,
    pidFile,
    stderrLog,
    secrets: options.secrets,
    killGraceMs: options.limits.killGraceMs,
    onLine: (line) => {
      if (output.readLine(line).isActivity) lastActivityAt = options.now();
    },
  });
  const failed = await session.spawned;
  if (failed) {
    throw missingClaude(command.command, failed.code) ?? new Error(`${command.command} did not start: ${failed.code}`);
  }
  return { session, output, startedAt, lastActivityAt: () => lastActivityAt };
}

function follow(preparation: Preparation, running: RunningRole): RoleSession {
  const { session, output, startedAt, lastActivityAt } = running;
  let end: SessionEnded | null = null;
  let stoppedByWatcher = false;

  const finished = session.exited.then(async (exit) => {
    const endedAt = preparation.team.options.now();
    await attempt(preparation, 'end what it left running', session.reap);
    const facts = await finalFacts(preparation, running, { exit, stoppedByWatcher });
    const keys = await cleanUp(preparation);
    end = { state: 'ended', exit, ...facts, keys, startedAt, endedAt };
  });

  return {
    order: preparation.order,
    startMessage: preparation.prompt,
    poll: () =>
      end ?? {
        state: 'running',
        lastActivityAt: lastActivityAt(),
        context: output.context(),
        runningNow: output.openCall(),
      },
    async stop() {
      if (session.exit === null) {
        stoppedByWatcher = true;
        await session.stop();
      }
      await finished;
    },
    running: () => end === null || session.running(),
  };
}

async function finalFacts(preparation: Preparation, { session, output }: RunningRole, atExit: AtExit) {
  const { team, order } = preparation;
  const { env, home, secrets } = team.options;
  const usageInTranscript = () => sessionUsage(env.HOME ?? home, order.invocation.sessionId, env);
  const report = output.finalReport();
  const transcriptUsage = report ? null : await attempt(preparation, 'read its tokens', usageInTranscript);
  return {
    ...howItEnded(team.options, output, atExit),
    reportedError: report?.isError ?? null,
    errorText: redact(errorTextOf(session, output, atExit), withJsonForms(secrets())),
    usage: transcriptUsage ?? output.usage(),
    versions: output.versions(),
    context: output.context(),
  };
}

function howItEnded({ signal }: TeamContext['options'], output: OutputReader, atExit: AtExit) {
  const endedWell = !atExit.stoppedByWatcher && isGoodEnd(output, atExit);
  // systemd ends the roles together with temper, before temper stops them itself.
  const stoppedByWatcher = atExit.stoppedByWatcher || (!endedWell && signal?.aborted === true);
  const [apiError, apiFailure, limit] = [output.apiError(), output.apiFailure(), output.limit()];
  return { stoppedByWatcher, cause: whyEnded({ endedWell, stoppedByWatcher, apiError, apiFailure, limit }) };
}

function isGoodEnd(output: OutputReader, { exit }: AtExit): boolean {
  return exit.code === 0 && output.finalReport()?.isError === false;
}

function errorTextOf(session: Session, output: OutputReader, atExit: AtExit): string {
  if (isGoodEnd(output, atExit)) return '';
  return output.finalReport()?.errorText || session.lastStderrLine() || output.lastStrayLine() || '';
}

async function cleanUp(preparation: Preparation): Promise<KeyRecord[]> {
  const { order, temporaryFolder } = preparation;
  const { options } = preparation.team;
  const { sessionId } = order.invocation;
  const deleteFolder = () => rm(temporaryFolder, { recursive: true, force: true });
  const keyRecords = await attempt(preparation, 'end its key', () => options.keys.endSession(sessionId));
  await attempt(preparation, 'delete its temporary folder', deleteFolder);
  await attempt(preparation, 'delete its settings files', () => deleteSettingsFiles(options, sessionId));
  return keyRecords ?? [];
}

async function attempt<T>(preparation: Preparation, action: string, run: () => T | Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (err) {
    say(preparation, `could not ${action}: ${firstLine(err)}`);
    return null;
  }
}

function say({ team, order }: Preparation, note: string): void {
  const { ticket, role } = order.invocation;
  try {
    team.options.post(`${ticket} ${role}: note — ${redact(note, team.options.secrets())}`);
  } catch {
    // A full disk refuses the event log: the clean-up still has to go on.
  }
}
