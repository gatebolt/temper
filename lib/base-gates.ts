import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { MirrorRefusal } from './githost/mirror.ts';
import {
  Aborted, fillFromGithub, gatesAt, gatesOnBase, newScratchFolder, runGates, scratchGit,
  type GateRunner, type GatesResult, type RedGate,
} from './scratch-gates.ts';
import type { BaseAnswer } from './team/core/decisions/base-gates.ts';
import { failureForTheWatcher } from './team/failures.ts';
import { gateCommands } from './temper-md.ts';
import { firstLine } from './watch/text.ts';

// `beforeTheyRun` is called only when gates are to run on the base. askBase throws what is no answer: GitHub or Kaneo
// out of reach, a mirror to be repaired, or a stop by temper.
export async function askBase(
  runner: GateRunner, base: string, failed: readonly string[], beforeTheyRun: () => void | Promise<void>,
): Promise<BaseAnswer> {
  const scratch = newScratchFolder(runner);
  try {
    fillFromGithub(scratch, runner.host);
    const found = gatesOnBase(scratch, base);
    if ('problem' in found) return { kind: 'could-not-run', why: found.problem };
    const gates = upToTheLastOf(failed, gateCommands(found.gates) ?? []);
    if (gates.length === 0) return { kind: 'card-only' };
    scratchGit(scratch, ['checkout', '-q', '--detach', `refs/remotes/origin/${base}`]);
    await beforeTheyRun();
    const say = (line: string) => runner.say(`on ${base}: ${line}`);
    return answerFrom(await runGates({ ...runner, say }, scratch, gates.join('; ')), failed);
  } catch (err) {
    if (failureForTheWatcher(err) !== null || err instanceof MirrorRefusal || err instanceof Aborted) throw err;
    return { kind: 'could-not-run', why: firstLine(err) };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// The gates that the commit itself names, all of them, on that commit. It is in the host's mirror, and maybe not on GitHub.
export async function gatesOnCommit(runner: GateRunner, commit: string, where: string): Promise<GatesResult> {
  const scratch = newScratchFolder(runner);
  try {
    fillFromGithub(scratch, runner.host);
    runner.host.fetchInto(scratch, [commit]);
    const found = gatesAt(scratch, commit, where);
    if ('problem' in found) return { kind: 'not-run', reason: found.problem };
    scratchGit(scratch, ['checkout', '-q', '--detach', commit]);
    const say = (line: string) => runner.say(`on ${where}: ${line}`);
    const result = await runGates({ ...runner, say }, scratch, found.gates);
    const isStillThere = readFileSync(path.join(scratch, '.git', 'HEAD'), 'utf8').trim() === commit;
    if (result.kind === 'green' && !isStillThere) return { kind: 'not-run', reason: 'the gates moved HEAD' };
    return result;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// A gate may need what those before it made, and those after it say nothing about it.
function upToTheLastOf(failed: readonly string[], gates: string[]) {
  return gates.slice(0, gates.findLastIndex((gate) => failed.includes(gate)) + 1);
}

function answerFrom(result: GatesResult, failed: readonly string[]): BaseAnswer {
  switch (result.kind) {
    case 'green': return { kind: 'card-only' };
    case 'not-run': return { kind: 'could-not-run', why: result.reason };
    case 'red': {
      const kind = failed.includes(result.gate.command) ? 'fails-too' : 'earlier-gate-fails';
      return { kind, gate: withItsError(result.gate) };
    }
  }
}

export function withItsError({ command, hasTimedOut, error }: RedGate) {
  if (hasTimedOut) return `${command}: it timed out`;
  return error === null ? command : `${command}: ${error}`;
}
