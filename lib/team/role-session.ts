import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { redact } from '../events.ts';
import type { KeyRecord } from '../keys.ts';
import type { Usage, Versions } from '../relay.ts';
import { startSession, type Session, type SessionExit } from '../session.ts';
import { sessionUsage } from '../transcripts.ts';
import { missingClaude } from '../watch/refusals.ts';
import { firstLine } from '../watch/text.ts';
import type { Options } from '../watch/types.ts';
import { notePathFor } from './core/card-files.ts';
import type { ContextSize } from './core/context-size.ts';
import { noteText } from './core/note.ts';
import { readOutput, type OutputReader, type ProcessEnd } from './core/session-output.ts';
import { roleCommand, sessionFiles, type RoleContext, type RoleOrder } from './role-command.ts';

export type SessionEnded = {
  state: 'ended';
  process: ProcessEnd;
  exit: SessionExit;
  usage: Usage | null;
  versions: Versions | null;
  context: ContextSize;
  keys: KeyRecord[];
  startedAt: number;
  endedAt: number;
};
export type SessionPoll = { state: 'running'; lastActivityAt: number; context: ContextSize } | SessionEnded;
export type RoleSession = { readonly order: RoleOrder; poll(): SessionPoll; stop(): Promise<void> };

type Say = (note: string) => void;
type CleanUpStep = { action: string; run: () => unknown };
type StartedProcess = { session: Session; output: OutputReader; startedAt: number; lastActivityAt: () => number };
type Following = { context: RoleContext; order: RoleOrder; say: Say; cleanUpAfter: () => Promise<KeyRecord[]> };

export async function startRole(context: RoleContext, order: RoleOrder): Promise<RoleSession> {
  refuseUnusable(order);
  const { sessionId } = order.invocation;
  const say = sayFor(context, order);
  const temporaryFolder = mkdtempSync(path.join(tmpdir(), `temper-${sessionId}-`));
  let keys: KeyRecord[] = [];
  const endKey = async () => {
    keys = await context.options.keys.endSession(sessionId);
  };
  const deleteWhatWasMade: CleanUpStep[] = [
    { action: 'end its key', run: endKey },
    { action: 'delete its note', run: () => deleteNote(order) },
    { action: 'delete its temporary folder', run: () => rm(temporaryFolder, { recursive: true, force: true }) },
  ];
  try {
    writeNote(order);
    const started = await startProcess(context, order, temporaryFolder);
    const cleanUpAfter = async () => {
      await cleanUp(say, [{ action: 'end what it left running', run: started.session.reap }, ...deleteWhatWasMade]);
      return keys;
    };
    return follow(started, { context, order, say, cleanUpAfter });
  } catch (err) {
    const deleteStateFiles = { action: 'delete its state files', run: () => deleteStateFilesOf(context, sessionId) };
    await cleanUp(say, [...deleteWhatWasMade, deleteStateFiles]);
    throw err;
  }
}

function sayFor({ options }: RoleContext, { invocation }: RoleOrder): Say {
  return (note) => {
    try {
      options.post(`${invocation.ticket} ${invocation.role}: note — ${redact(note, options.secrets())}`);
    } catch {
      // A full disk refuses the event log: the clean-up still has to go on.
    }
  };
}

async function cleanUp(say: Say, steps: readonly CleanUpStep[]): Promise<void> {
  for (const { action, run } of steps) {
    try {
      await run();
    } catch (err) {
      say(`could not ${action}: ${firstLine(err)}`);
    }
  }
}

function refuseUnusable({ invocation, worktree }: RoleOrder): void {
  if (!statSync(worktree, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`the worktree ${worktree} is not a folder: make it before starting the ${invocation.role}`);
  }
  const expected = notePathFor(invocation);
  if (invocation.note !== null && invocation.notePath !== expected) {
    throw new Error(
      `notePath is ${invocation.notePath}, but this session's note belongs at ${expected}: give that path`,
    );
  }
}

function writeNote({ invocation, worktree }: RoleOrder): void {
  if (invocation.note === null) return;
  const file = path.join(worktree, invocation.notePath);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, noteText(invocation.note));
}

function deleteNote({ invocation, worktree }: RoleOrder): void {
  if (invocation.notePath !== null) rmSync(path.join(worktree, invocation.notePath), { force: true });
}

function deleteStateFilesOf({ options }: RoleContext, sessionId: string): void {
  const { cards } = options.paths;
  if (!existsSync(cards)) return;
  for (const name of readdirSync(cards)) {
    if (name.startsWith(`${sessionId}.`)) rmSync(path.join(cards, name), { recursive: true, force: true });
  }
}

async function startProcess(context: RoleContext, order: RoleOrder, temporaryFolder: string): Promise<StartedProcess> {
  const { options, projectId } = context;
  const { sessionId, ticket } = order.invocation;
  const { file: keyFile } = await options.keys.sessionKey({ ticket, sessionId, projectId });
  const command = roleCommand(context, order, { keyFile, temporaryFolder });
  const files = sessionFiles(options, sessionId);
  const output = readOutput();
  const startedAt = options.now();
  let lastActivityAt = startedAt;
  const session = startSession({
    ...command,
    pidFile: files.pid,
    stderrLog: files.stderr,
    secrets: options.secrets,
    killGraceMs: options.limits.killGraceMs,
    onLine: (line) => {
      if (output.line(line).activity) lastActivityAt = options.now();
    },
  });
  const failed = await session.spawned;
  if (failed) {
    throw missingClaude(command.command, failed.code) ?? new Error(`${command.command} did not start: ${failed.code}`);
  }
  return { session, output, startedAt, lastActivityAt: () => lastActivityAt };
}

function follow(
  { session, output, startedAt, lastActivityAt }: StartedProcess,
  { context: { options }, order, say, cleanUpAfter }: Following,
): RoleSession {
  let end: SessionEnded | null = null;
  let stoppedByWatcher = false;
  let stopping: Promise<void> | null = null;

  const finish = async (exit: SessionExit) => {
    const endedAt = options.now();
    const keys = await cleanUpAfter();
    const said = output.end({ stoppedByWatcher, lastErrorLine: session.lastStderrLine() });
    end = {
      state: 'ended',
      process: { ...said, errorText: redact(said.errorText, options.secrets()) },
      exit,
      usage: output.usage() ?? loggedUsage(options, order, say),
      versions: output.versions(),
      context: output.context(),
      keys,
      startedAt,
      endedAt,
    };
  };
  const finished = session.exited.then(finish);

  const stopOnce = async () => {
    await hearOfExits();
    if (session.exit === null) {
      stoppedByWatcher = true;
      await session.stop();
    }
    await finished;
  };

  return {
    order,
    poll: () => end ?? { state: 'running', lastActivityAt: lastActivityAt(), context: output.context() },
    stop: () => (stopping ??= stopOnce()),
  };
}

function loggedUsage({ env, home }: Options, { invocation }: RoleOrder, say: Say): Usage | null {
  try {
    return sessionUsage(env.HOME ?? home, invocation.sessionId, env);
  } catch (err) {
    say(`tokens not read: ${firstLine(err)}`);
    return null;
  }
}

// Node reports an exit only once its event loop has looked for one, and the first of these can come before it looks.
async function hearOfExits(): Promise<void> {
  await setImmediate();
  await setImmediate();
}
