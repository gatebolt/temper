import { rmSync } from 'node:fs';
import { HostError, MirrorRefusal } from './githost/github.ts';
import {
  Aborted, fillFromGithub, gatesOnMain, newScratchFolder, runGates, scratchGit,
  type GateRunner, type GatesResult, type RedGate,
} from './scratch-gates.ts';
import type { MainAnswer } from './team/core/decisions/main-gates.ts';
import { gateCommands } from './temper-md.ts';
import { firstLine } from './watch/text.ts';

// Whether gates that failed on a card fail on main's newest commit too. The caller waits out what throws: GitHub out of
// reach, a mirror to be repaired, or gates that temper stopped.
export async function askMain(runner: GateRunner, main: string, failed: readonly string[]): Promise<MainAnswer> {
  const scratch = newScratchFolder(runner);
  try {
    fillFromGithub(scratch, runner.host);
    const found = gatesOnMain(scratch, main);
    if ('problem' in found) return { kind: 'could-not-run', why: found.problem };
    const gates = upToTheLastOf(failed, gateCommands(found.gates) ?? []);
    if (gates.length === 0) return { kind: 'card-only' };
    scratchGit(scratch, ['checkout', '-q', '--detach', `refs/remotes/origin/${main}`]);
    const say = (line: string) => runner.say(`on ${main}: ${line}`);
    return answerFrom(await runGates({ ...runner, say }, scratch, gates.join('; ')), failed);
  } catch (err) {
    if (err instanceof HostError || err instanceof MirrorRefusal || err instanceof Aborted) throw err;
    return { kind: 'could-not-run', why: firstLine(err) };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// A gate may need what those before it made, and those after it say nothing about it.
function upToTheLastOf(failed: readonly string[], gates: string[]) {
  return gates.slice(0, gates.findLastIndex((gate) => failed.includes(gate)) + 1);
}

function answerFrom(result: GatesResult, failed: readonly string[]): MainAnswer {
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
