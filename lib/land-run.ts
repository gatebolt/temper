// What every step of one land shares.
import { rmSync } from 'node:fs';
import os from 'node:os';
import type { Board, Card } from './board.ts';
import type { GitHost } from './githost/github.ts';
import { statePaths } from './paths.ts';
import type { PrStore } from './prs.ts';
import { KILL_GRACE_MS } from './reap.ts';
import { userIdentity } from './safe-git.ts';
import { fillFromGithub, GATES_COMMAND, newScratchFolder, scratchGit, type GateRunner } from './scratch-gates.ts';
import type { CardSpeaker } from './watch/card-speaker.ts';
import { LANDABLE } from './workflow.ts';

// `target` is the branch that the pull request goes into: the host's default branch, or the ticket's project branch.
type Given = Pick<CardSpeaker, 'tell' | 'block' | 'isHeld' | 'sendToTeam'> & {
  card: Card; board: Board; clone: string; host: GitHost; target: string; isInProject: boolean; projectId: string;
  prs: PrStore; version: string | null; secrets: () => string[]; signal?: AbortSignal; gateTimeoutMs?: number;
};
export type LandOptions = Given & {
  sessions?: string[]; home?: string; events?: (line: string) => void; gatesCommand?: string[];
  env?: NodeJS.ProcessEnv; killGraceMs?: number;
};
// `step(name, what)` posts `<ticket> land: name — what`; `say(line)` posts `<ticket> line`.
export type Land = Given & GateRunner & {
  sessions: string[]; scratches: string[];
  sg: (dir: string, args: string[]) => string; step: (name: string, what: string) => void;
};

// `card` is as the board has it now.
export function newLand(card: Card, {
  home = os.homedir(), events = () => {}, sessions = [], gatesCommand = GATES_COMMAND, env = process.env,
  killGraceMs = KILL_GRACE_MS, ...given
}: LandOptions): Land {
  let identity: string[] | undefined;
  return {
    ...given, card, sessions, gatesCommand, env, killGraceMs,
    landDir: statePaths(home).land,
    scratches: [],
    // The identity is read only once the clone's config has been checked.
    sg: (dir, args) => scratchGit(dir, args, (identity ??= userIdentity(given.clone))),
    step: (name, what) => events(`${card.ticket} land: ${name} — ${what}`),
    say: (line) => events(`${card.ticket} ${line}`),
  };
}

export function makeScratch(land: Land) {
  const scratch = newScratchFolder(land);
  land.scratches.push(scratch);
  fillFromGithub(scratch, land.host);
  return scratch;
}

export function removeScratches({ scratches }: Land) {
  for (const scratch of scratches.splice(0)) rmSync(scratch, { recursive: true, force: true });
}

// The column that the user moved the card to, or null while it can still land.
export async function movedAwayTo({ board, card }: Land): Promise<string | null> {
  const column = await board.columnOf(card.id);
  return column === null || LANDABLE.has(column) ? null : column;
}
