// Runs the gates on a card's branch in the scratch clone, right before it is pushed.
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { askBase, withItsError } from './base-gates.ts';
import { redact } from './events.ts';
import { movedAwayTo, type Land } from './land-run.ts';
import { configRefusal, MovedAway, Refusal } from './not-landed.ts';
import { distrustedConfig } from './safe-git.ts';
import { gatesOnBase, runGates, scratchGit, type RedGate } from './scratch-gates.ts';
import { stopForBase } from './team/core/decisions/base-gates.ts';
import { stopped } from './team/core/decisions/stops.ts';
import { looksAtBase } from './team/core/ticket/pull-request-story.ts';
import { gateCommands, gatesValue, NAMES_NO_COMMAND } from './temper-md.ts';
import { withJsonForms } from './transcripts.ts';

const TEMPER_MD_MAX = 64 * 1024;

function gatesOnCard(scratch: string) {
  let size;
  try { size = Number(scratchGit(scratch, ['cat-file', '-s', 'HEAD:.claude/temper.md'])); } catch { return null; }
  if (size > TEMPER_MD_MAX) throw new Refusal('the card makes .claude/temper.md bigger than 64 KiB');
  const gates = gatesValue(scratchGit(scratch, ['cat-file', 'blob', 'HEAD:.claude/temper.md']));
  if (gates !== null && gateCommands(gates) === null) throw new Refusal(`the card's Gates: line ${NAMES_NO_COMMAND}`);
  return gates;
}

// The scratch clone's .git as the gates found it: the same real folder (by inode) and the same config. A gate
// that changed it could make the land's own git run anything.
function gitDirOf(scratch: string) {
  try {
    const st = lstatSync(path.join(scratch, '.git'));
    if (!st.isDirectory()) return null;
    return `${st.dev}:${st.ino}\n${readFileSync(path.join(scratch, '.git', 'config'), 'utf8')}`;
  } catch { return null; }
}

async function passGates(land: Land, scratch: string, gates: string, whose: string) {
  const result = await runGates(land, scratch, gates);
  if (result.kind === 'green') return;
  if (result.kind === 'not-run') throw new Refusal(`gates could not run: ${result.reason}`);
  throw await redGateRefusal(land, result.gate, whose);
}

// A gate that fails on the target too is not the card's to fix.
async function redGateRefusal(land: Land, gate: RedGate, whose: string) {
  const { target } = land;
  const what = gate.hasTimedOut ? `timed out${whose}: ${gate.command}` : `failed${whose}: ${withItsError(gate)}`;
  const failed = redact(`gate ${what}`, withJsonForms(land.secrets()));
  const sayIt = () => land.tell(land.card, looksAtBase(target));
  const stop = stopForBase(await askBase(land, target, [gate.command], sayIt), { base: target, failed });
  if (stop !== null) return new Refusal(stop.reason, stop.whatToDo);
  return new Refusal(failed, stopped, { reason: 'land-failed', detail: failed });
}

// The target's Gates: line, and the card's own when it changes it, on `branch` checked out in the scratch clone. What
// is pushed after is what was gated: a gate runs the card's code, which could commit or switch branches. Gates can run
// for long, so the last thing before a push is to ask where the card is.
export async function gateBranch(land: Land, scratch: string, branch: string) {
  const { target, sg } = land;
  const found = gatesOnBase(scratch, target);
  if ('problem' in found) throw new Refusal(found.problem);
  const { gates } = found;
  const checkedOut = () => {
    try { return sg(scratch, ['symbolic-ref', '-q', 'HEAD']); } catch { return null; }
  };
  const tip = sg(scratch, ['rev-parse', `refs/heads/${branch}`]);
  const gitDir = gitDirOf(scratch);
  const risky = configRefusal(scratch, land.host);
  if (risky) throw risky;
  const run = (value: string, whose: string) => passGates(land, scratch, value, whose);
  // A card that changes the Gates: line lands only if both lines pass on it: the target's, which the card
  // can't weaken, and its own, which every later land will run.
  const own = gatesOnCard(scratch);
  if (own === gates) await run(gates, '');
  else {
    if (own === null) throw new Refusal('the card removes the Gates: line from .claude/temper.md');
    land.say(`land: gates — the card changes the Gates: line; running ${target}'s, then the card's`);
    await run(gates, ` (${target}'s Gates: line)`);
    await run(own, " (the card's Gates: line)");
  }
  // The gates may write the scratch clone, never its .git: a changed one could make the git below run anything.
  if (gitDirOf(scratch) !== gitDir) throw new Refusal("the gates changed the scratch clone's .git");
  const after = distrustedConfig(scratch, land.host.remote);
  if (after) throw new Refusal(`the gates changed the scratch clone's .git: it ${after}`);
  let moved = checkedOut() !== `refs/heads/${branch}`;
  if (!moved) {
    try { moved = sg(scratch, ['rev-parse', `refs/heads/${branch}`]) !== tip; } catch { moved = true; }
  }
  if (moved) throw new Refusal(`the gates moved ${branch} or HEAD in the scratch clone`);
  const column = await movedAwayTo(land);
  if (column !== null) throw new MovedAway(column);
}
