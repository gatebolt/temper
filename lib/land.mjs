// Lands a card labelled ready-to-land: the runner's own code, never Claude. Rebases the card's branch in a
// private scratch clone of the bare repo, runs the gates sandboxed, squash-merges onto the default branch
// and publishes it from there.
// A card session could have written the loop folder's git config and hooks, so every git command here
// turns hooks and fsmonitor off, and a land refuses to start while the config names a command to run.
import { execFileSync, spawn } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultBranch, publish, unshareObjects, verifyBare } from './githost/plain.mjs';
import { SAFE_GIT, distrustedConfig, requireRepoPath, safeGit as git, safeGitEnv, temperMdOnMain, worktreesDirProblem } from './safe-git.mjs';
import { removeTree } from './run-home.mjs';
import { gatesValue, networkHosts } from './temper-md.mjs';
import { composeProjectFor } from './docker-cleanup.mjs';

const GATES_BIN = path.join(path.dirname(realpathSync(fileURLToPath(import.meta.url))), '..', 'bin', 'temper-gates');
// In Progress too: a resumed session can label its card ready-to-land without moving it on, and the label
// is what says the work is ready.
const LANDABLE = new Set(['In Progress', 'In Review', 'Testing']);
const KILL_GRACE_MS = 10_000;

const firstLine = (err) => String(err.stderr || err.message).trim().split('\n')[0];

class Refusal extends Error {
  constructor(reason, column = 'In Progress') {
    super(reason);
    this.column = column;
  }
}

function configRefusal(cwd, originPath) {
  const why = distrustedConfig(cwd, originPath);
  return why ? new Refusal(`loop folder ${why}`, 'Blocked') : null;
}

// The bare repo is outside every card session's reach, so what it says about the default branch is read
// from it directly, never through the loop folder's refs.
const bare = (originPath, args) => execFileSync('git', [...SAFE_GIT, '--git-dir', requireRepoPath(originPath, 'originPath'), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: safeGitEnv() }).trim();

// The card's squash commit on the bare repo's default branch, found by its subject.
function mergedOnMain(originPath, main, card) {
  const subject = `${card.title} (${card.ticket})`;
  return bare(originPath, ['log', '--format=%H %s', main]).split('\n').find((l) => l.slice(41) === subject)?.slice(0, 40) ?? null;
}

// The Gates: value and the Network: hosts from the default branch's .claude/temper.md, never the card
// branch's own: a card can neither weaken its gates nor widen its network.
function linesOnMain(originPath, main) {
  const text = temperMdOnMain(originPath, main);
  if (text === null) throw new Refusal(`no .claude/temper.md on ${main}`, 'Blocked');
  const gates = gatesValue(text);
  if (gates === null) throw new Refusal(`no Gates: line on ${main}`, 'Blocked');
  try { return { gates, network: networkHosts(text) }; } catch (err) {
    throw new Refusal(`the Network: line on ${main}: ${err.message}`, 'Blocked');
  }
}

// The Gates: value the rebased card would put on the default branch, or null when it has none.
function gatesOnCard(scratch) {
  try { return gatesValue(scratchGit(scratch, ['cat-file', 'blob', 'HEAD:.claude/temper.md'])); } catch { return null; }
}

// The line of a failed gate's output that says why: the first that reads like an error, or else the first.
function firstErrorLine(output) {
  const lines = String(output).split('\n').map((l) => l.trim()).filter(Boolean);
  const line = lines.find((l) => /error|fail|not found|cannot|denied|missing|no such/i.test(l)) ?? lines[0];
  return line ? line.slice(0, 200) : null;
}

// The ticket's one branch, `<kind>/<ticket>-…`. Two are the user's to sort out: either could be the work.
function findBranch(loopFolder, ticket) {
  const own = new RegExp(`(^|/)${ticket.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(-|$)`, 'i');
  const found = git(loopFolder, ['branch', '--list', '--format=%(refname:short)']).split('\n').filter((b) => own.test(b));
  if (found.length > 1) throw new Refusal(`several branches for ${ticket}: ${found.join(', ')}`, 'Blocked');
  return found[0] ?? null;
}

class Aborted extends Error {}

// Files Claude Code loads and runs from a project, at any depth (a subfolder can be a project too): a card
// that changes one would run it in the next card session, or in the user's own, so the user merges it. So
// does a symlink under a .claude folder, which could stand in for any of them.
const CLAUDE_LOADED = /(^|\/)\.claude\/(settings(\.local)?\.json|hooks(\/|$))|(^|\/)\.mcp\.json$/i;
const UNDER_CLAUDE = /(^|\/)\.claude(\/|$)/i;

// Diffed against the bare repo's main as recorded, never the loop folder's refs, which a card can write.
function refuseClaudeLoaded(scratch, mainSha) {
  const raw = scratchGit(scratch, ['-c', 'core.quotePath=false', 'diff', '--raw', '-z', '--no-renames', '--diff-filter=d', mainSha, 'HEAD']).split('\0');
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const newMode = raw[i].split(' ')[1];
    const file = raw[i + 1];
    if (CLAUDE_LOADED.test(file) || (newMode === '120000' && UNDER_CLAUDE.test(file))) {
      throw new Refusal(`the card changes ${file}, which Claude Code loads and runs: review it and merge it yourself`, 'Blocked');
    }
  }
}

// The scratch clone's .git as the gates found it: the same real folder (by inode) and the same config. The
// gate sandbox denies writes there; this is the check that it held. Null when .git isn't a real folder.
function gitDirOf(scratch) {
  try {
    const st = lstatSync(path.join(scratch, '.git'));
    return st.isDirectory() ? `${st.dev}:${st.ino}\n${readFileSync(path.join(scratch, '.git', 'config'), 'utf8')}` : null;
  } catch { return null; }
}

// The scratch is a private clone of the bare repo, new for each land, made with mkdtemp in
// ~/.claude/temper-auto/<project>/land, which no sandbox can write. Its git dir is its own: nothing a card
// left in the loop folder's .git (a commondir file in a worktree's admin dir, say, written by a process that
// outlived its session) reaches the git a land runs there. A gate may write it while the gates run; the land
// removes it once it is done, never earlier.
function makeScratch(originPath, landDir, prefix) {
  mkdirSync(landDir, { recursive: true });
  const scratch = mkdtempSync(path.join(landDir, prefix));
  execFileSync('git', [...SAFE_GIT, 'clone', '-q', '--no-hardlinks', requireRepoPath(originPath, 'originPath'), scratch],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: scratchEnv() });
  return scratch;
}

// Git in a scratch clone runs without the user's global and system config, so none of their filters or
// drivers (git-lfs, say) runs on card content unsandboxed. The commit identity comes from their global
// config, read once per land and passed in.
const scratchEnv = () => ({ ...safeGitEnv(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });
const scratchGit = (dir, args, identity = []) => execFileSync('git', [...SAFE_GIT, ...identity, '-C', requireRepoPath(dir), ...args],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: scratchEnv() }).trim();

function userIdentity() {
  const get = (key) => {
    try { return execFileSync('git', ['config', '--global', '--get', key], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: safeGitEnv(), cwd: os.homedir() }).trim(); } catch { return ''; }
  };
  return [['user.name', get('user.name')], ['user.email', get('user.email')]].filter(([, v]) => v).flatMap(([k, v]) => ['-c', `${k}=${v}`]);
}

// The `## Review record` section the card skill writes, up to the next heading.
function reviewSection(description) {
  const lines = description.split('\n');
  const start = lines.findIndex((l) => /^##\s+Review record\s*$/i.test(l));
  if (start < 0) return { lines, start, end: -1 };
  const next = lines.findIndex((l, i) => i > start && /^#{1,2}\s/.test(l));
  return { lines, start, end: next < 0 ? lines.length : next };
}

function reviewSummary(description) {
  const { lines, start, end } = reviewSection(description);
  const text = start < 0 ? '' : lines.slice(start + 1, end).join('\n').trim();
  return text || 'No review record on the card.';
}

function appendToReview(description, added) {
  const { lines, start, end } = reviewSection(description);
  if (start < 0) return [...(description.trim() ? [description.trimEnd(), ''] : []), '## Review record', '', ...added].join('\n');
  let at = end;
  while (at > start + 1 && lines[at - 1].trim() === '') at -= 1;
  lines.splice(at, 0, ...added);
  return lines.join('\n');
}

function loopFolderClean(loopFolder, main) {
  const dirty = git(loopFolder, ['status', '--porcelain', '--untracked-files=all']).split('\n').filter(Boolean)
    .filter((l) => !(l.startsWith('?? ') && l.slice(3).replace(/^"/, '').startsWith('.claude/worktrees/')));
  if (dirty.length) return 'it has uncommitted changes';
  if (git(loopFolder, ['branch', '--show-current']) !== main) return `it is not on ${main}`;
  return null;
}

// Runs temper-gates in its own process group, posting each line as it comes. The loop's stop signal ends it:
// SIGTERM, which temper-gates passes on to the gate it is running, then SIGKILL after a grace period.
function spawnGates(cmd, args, { env, signal, post }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let pending = '';
    let grace;
    const kill = (sig) => { try { process.kill(-child.pid, sig); } catch { /* gone */ } };
    const onAbort = () => { kill('SIGTERM'); grace = setTimeout(() => kill('SIGKILL'), KILL_GRACE_MS); };
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      stdout += d;
      pending += d;
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) if (line) post(line);
    });
    child.stderr.on('data', (d) => { stderr += d; });
    const end = (status, error) => {
      clearTimeout(grace);
      signal?.removeEventListener('abort', onAbort);
      if (pending) post(pending);
      resolve({ status, stdout, stderr, error });
    };
    child.on('error', (err) => end(null, err));
    child.on('close', (code) => end(code));
  });
}

// A gate run that failed because the sandbox refused it, not because of the card: Blocked, no fix round.
const environment = (what) => new Refusal(`environment: ${what}`, 'Blocked');

async function runGates({ scratch, originPath, loopFolder, gates, network, project, composeProject, whose = '', gatesCommand, post, env: given, signal, gateTimeoutMs }) {
  const [cmd, ...args] = gatesCommand;
  const { TEMPER_KANEO_TOKEN, ...env } = given;
  const timeout = gateTimeoutMs === undefined ? [] : ['--timeout-ms', String(gateTimeoutMs)];
  const r = await spawnGates(cmd, [...args, '--cwd', scratch, '--origin', originPath, '--loop-folder', loopFolder, '--gates', gates,
    '--network', network.join(' ') || 'none', '--project', project, '--compose-project', composeProject, ...timeout], { env, signal, post });
  if (signal?.aborted) throw new Aborted();
  if (r.status === 0) return;
  if (r.status === 3) throw new Refusal('no sandbox for gates', 'Blocked');
  const lines = r.stdout.split('\n');
  const refused = lines.map((l) => l.match(/^land: gates — environment: (.*)$/)?.[1]).filter(Boolean).at(-1);
  const timedOut = lines.map((l) => l.match(/^land: gates — (.*): timed out \(/)?.[1]).filter(Boolean).at(-1);
  if (timedOut) throw new Refusal(`gate timed out${whose}: ${timedOut}`);
  const failed = lines.map((l) => l.match(/^land: gates — (.*): fail \(/)?.[1]).filter(Boolean).at(-1);
  const why = firstErrorLine(r.stderr);
  if (failed && refused) throw environment(`${refused} (gate${whose}: ${failed})`);
  if (failed) throw new Refusal(`gate failed${whose}: ${failed}${why ? `: ${why}` : ''}`);
  if (refused) throw environment(refused);
  throw new Refusal(`gates could not run: ${firstLine({ stderr: r.stderr, message: r.error?.message ?? `exit ${r.status}` })}`);
}

// The bare repo is whole and shares no object file with anything: links a pre-fix clone made are broken
// first, then git fsck checks every object, so an object a card overwrote through a shared inode is found
// before anything lands. Run before the merge and again just before publishing; no card session runs in
// between. A failure is the user's to look at.
function checkBare(originPath) {
  unshareObjects(originPath);
  try { verifyBare(originPath); } catch (err) { throw new Refusal(err.message, 'Blocked'); }
}

// Rebase, gates, squash and publish in the scratch clone. Returns the merge commit.
async function merge({ card, loopFolder, originPath, projectId, main, branch, newScratch, gatesCommand, post, env, signal, gateTimeoutMs }) {
  checkBare(originPath);
  const { gates, network } = linesOnMain(originPath, main);
  const mainSha = bare(originPath, ['rev-parse', main]);
  const identity = userIdentity();
  const sg = (dir, args) => scratchGit(dir, args, identity);
  const scratch = newScratch(card.ticket.replace(/[^\w-]/g, '-') + '-');
  sg(scratch, ['fetch', '-q', '--no-tags', loopFolder, `+refs/heads/${branch}:refs/heads/${branch}`]);
  sg(scratch, ['checkout', '-q', branch]);
  if (sg(scratch, ['rev-parse', `origin/${main}`]) !== mainSha) throw new Refusal(`land error: the scratch clone's origin/${main} is not the bare repo's`, 'Blocked');
  const gitDir = gitDirOf(scratch);
  const risky = configRefusal(scratch, originPath);
  if (risky) throw risky;
  try {
    sg(scratch, ['rebase', '-q', `origin/${main}`]);
  } catch {
    try { sg(scratch, ['rebase', '--abort']); } catch { /* nothing to abort */ }
    throw new Refusal(`rebase conflict with ${main}`);
  }
  const rebased = sg(scratch, ['rev-parse', 'HEAD']);
  refuseClaudeLoaded(scratch, mainSha);
  const common = { originPath, loopFolder, network, project: projectId, gatesCommand, post, env, signal, gateTimeoutMs, newScratch };
  const run = (value, whose) => runGates({ ...common, scratch, gates: value, whose, composeProject: composeProjectFor(card.ticket, 'land') });
  // The default branch's gates failing on the card may be no fault of the card's: when they fail on the
  // default branch alone too, the environment (or the default branch) is broken, and no change to the
  // card would help. Blocked, then, with no fix round spent.
  const runMain = async (whose) => {
    try { await run(gates, whose); } catch (err) {
      if (!(err instanceof Refusal) || !/^gate (failed|timed out)/.test(err.message)) throw err;
      post(`land: gates — failed on the card; running them on ${main} alone`);
      if (await failsOnMain({ ...common, gates, main, mainSha, ticket: card.ticket })) {
        throw environment(`the gates fail on ${main} too, not only on this card — ${err.message}`);
      }
      throw err;
    }
  };
  // A card that changes the Gates: line lands only if both lines pass on it: the default branch's, which
  // the card can't weaken, and its own, which every later land will run.
  const own = gatesOnCard(scratch);
  if (own === gates) await runMain('');
  else {
    if (own === null) throw new Refusal('the card removes the Gates: line from .claude/temper.md');
    post(`land: gates — the card changes the Gates: line; running ${main}'s, then the card's`);
    await runMain(` (${main}'s Gates: line)`);
    await run(own, " (the card's Gates: line)");
  }
  // The gates may write the scratch clone, never its .git: a changed one could make the git below run anything.
  if (gitDirOf(scratch) !== gitDir) throw new Refusal("the gates changed the scratch clone's .git", 'Blocked');
  const after = configRefusal(scratch, originPath);
  if (after) throw new Refusal("the gates changed the scratch clone's .git", 'Blocked');
  sg(scratch, ['checkout', '-q', '--detach', `origin/${main}`]);
  sg(scratch, ['merge', '--squash', '-q', branch]);
  sg(scratch, ['commit', '-q', '--no-verify', '-m', `${card.title} (${card.ticket})`, '-m', reviewSummary(card.description)]);
  const mergeSha = sg(scratch, ['rev-parse', 'HEAD']);
  // The squash must sit on the bare repo's main and hold exactly the rebased branch's change.
  const diff = (range) => sg(scratch, ['diff', '--binary', '--no-ext-diff', '--no-textconv', ...range]);
  if (sg(scratch, ['rev-parse', 'HEAD^']) !== mainSha || sg(scratch, ['rev-parse', branch]) !== rebased
    || diff([mainSha, mergeSha]) !== diff([`${mainSha}...${rebased}`])) throw new Refusal('land error: tree mismatch', 'Blocked');
  checkBare(originPath);
  // Pushed from the scratch clone, whose origin is the bare repo: atomic, never forced.
  publish({ loopFolder: scratch, mainCommit: mergeSha, defaultBranch: main, branch, env: scratchEnv() });
  return mergeSha;
}

// Runs the default branch's gates on the default branch itself, in a scratch clone of its own.
async function failsOnMain({ gates, main, ticket, loopFolder, mainSha, newScratch, ...common }) {
  const scratch = newScratch('main-');
  scratchGit(scratch, ['checkout', '-q', '--detach', mainSha]);
  try {
    await runGates({ ...common, loopFolder, scratch, gates, composeProject: composeProjectFor(ticket, 'main') });
    return false;
  } catch (err) {
    if (err instanceof Refusal && /^(gate (failed|timed out)|environment:)/.test(err.message)) return true;
    throw err;
  }
}

async function rollUp(board, card) {
  if (!card.parentId) return;
  const cards = await board.listCards();
  const parent = cards.find((c) => c.id === card.parentId);
  if (parent?.type !== 'epic' || !['Backlog', 'Ready', 'In Progress'].includes(parent.column)) return;
  const children = cards.filter((c) => c.parentId === parent.id);
  if (children.every((c) => c.column === 'Done')) await board.moveCard(parent.id, 'Testing', `Every child card is Done; the last was ${card.ticket}`);
}

// The land published from its scratch clone, so the loop folder first fetches the default branch, and the
// card's branch as rebased, from the bare repo.
function fastForward(loopFolder, originPath, main, branch, post) {
  const risky = distrustedConfig(loopFolder, originPath);
  if (risky) return post('loop folder', `not fast-forwarded: ${risky}`);
  try { git(loopFolder, ['fetch', '-q', '--no-tags', originPath, `+refs/heads/${main}:refs/remotes/origin/${main}`]); } catch (err) {
    return post('loop folder', `not fast-forwarded: ${firstLine(err)}`);
  }
  if (branch) try { git(loopFolder, ['fetch', '-q', '--no-tags', originPath, `+refs/heads/${branch}:refs/heads/${branch}`]); } catch { /* checked out, or gone */ }
  const why = loopFolderClean(loopFolder, main);
  if (why) return post('loop folder', `not fast-forwarded: ${why}`);
  try { git(loopFolder, ['merge', '-q', '--ff-only', `origin/${main}`]); } catch (err) { post('loop folder', `not fast-forwarded: ${firstLine(err)}`); }
}

// The board side of a land. The label comes off last, so a Kaneo failure anywhere here leaves the card
// labelled: the next cycle comes back through it, finds the merge on the default branch and finishes.
// The review commands, for the loop folder and, when the user's folder kept its own origin (temper-remote
// mode), for that folder too, where the bare repo is the remote `temper`.
function reviewLines(main, ref, remoteMode) {
  const lines = [`- The commits: \`git log ${main}..${ref}\``, `- The change: \`git diff ${main}...${ref}\``];
  if (!remoteMode) return lines;
  return [
    ...lines.map((l) => l.replace('- The', '- In the loop folder, the')),
    `- In your own folder, after \`git fetch temper\`: the commits \`git log temper/${main}..temper/${ref}\`, the change \`git diff temper/${main}...temper/${ref}\``,
  ];
}

async function finish({ card, board, loopFolder, originPath, main, branch, mergeSha, post, remoteMode }) {
  fastForward(loopFolder, originPath, main, branch, post);
  const short = mergeSha.slice(0, 7);
  const merged = `- Merged as ${short} on ${main}`;
  if (!card.description.includes(merged)) {
    const ref = branch ?? '<branch>';
    await board.updateCard(card.id, { description: appendToReview(card.description, [merged, ...reviewLines(main, ref, remoteMode)]) });
  }
  if (card.column !== 'Done') await board.moveCard(card.id, 'Done', `Merged as ${short} on ${main}`);
  await rollUp(board, card);
  await board.unlabel(card.id, 'ready-to-land');
  post('merged', `${short} on ${main}`);
  return { ok: true, mergeSha };
}

async function sendBack(board, card, refusal, post) {
  if (refusal.column === 'Blocked') await board.moveCard(card.id, 'Blocked', `Needs you: ${refusal.message}`);
  else await board.moveCard(card.id, 'In Progress', `Land failed: ${refusal.message}`);
  await board.unlabel(card.id, 'ready-to-land');
  post(refusal.column === 'Blocked' ? 'blocked' : 'failed', refusal.message);
  return { ok: false, reason: refusal.message };
}

// `signal` stops a land mid-gates and leaves its card as it was, labelled, for the next loop to land again.
// `remoteMode` adds review commands for a user's folder whose own origin was kept. `gateTimeoutMs`
// overrides the 20 min a gate may run.
export async function landCard({ card: given, board, loopFolder, originPath, projectId, home = os.homedir(), events = () => {}, gatesCommand = [process.execPath, GATES_BIN], env = process.env, signal, remoteMode = false, gateTimeoutMs }) {
  requireRepoPath(loopFolder, 'loopFolder');
  requireRepoPath(originPath, 'originPath');
  const card = await board.getCard(given.id);
  const post = (step, what) => events(`#${card.number} land: ${step} — ${what}`);
  const main = defaultBranch(originPath);
  const branchOf = () => findBranch(loopFolder, card.ticket);
  const done = (branch, mergeSha) => finish({ card, board, loopFolder, originPath, main, branch, mergeSha, post, remoteMode });

  if (!LANDABLE.has(card.column)) {
    // A Done card still labelled is a land whose board updates were cut short: finish it.
    const mergeSha = card.column === 'Done' ? mergedOnMain(originPath, main, card) : null;
    if (mergeSha) {
      let branch = null;
      try { branch = branchOf(); } catch { /* several: the record says <branch> */ }
      return done(branch, mergeSha);
    }
    await board.unlabel(card.id, 'ready-to-land');
    post('skipped', `card is ${card.column}`);
    return { ok: false, reason: `card is ${card.column}`, skip: true };
  }

  const landDir = path.join(home, '.claude', 'temper-auto', projectId, 'land');
  const scratches = [];
  const newScratch = (prefix) => { const s = makeScratch(originPath, landDir, prefix); scratches.push(s); return s; };
  let branch = null;
  let mergeSha = null;
  let refusal = null;
  let aborted = false;
  const say = (line) => events(`#${card.number} ${line}`);
  try {
    const risky = configRefusal(loopFolder, originPath);
    if (risky) throw risky;
    const wtProblem = worktreesDirProblem(loopFolder);
    if (wtProblem) throw new Refusal(`loop folder ${wtProblem}`, 'Blocked');
    branch = branchOf();
    if (!branch) throw new Refusal(`no branch for ${card.ticket}`);
    // A land that published but then failed on the board is finished, not merged twice.
    mergeSha = mergedOnMain(originPath, main, card);
    if (!mergeSha) {
      mergeSha = await merge({ card, loopFolder, originPath, projectId, main, branch, newScratch, gatesCommand, env, signal, gateTimeoutMs, post: say });
    }
  } catch (err) {
    if (err instanceof Aborted) aborted = true;
    else if (err instanceof Refusal) refusal = err;
    else {
      // An unexpected error would recur every cycle and hold up the whole board, so it goes to the user,
      // unless the merge did reach the default branch.
      mergeSha = mergedOnMain(originPath, main, card);
      if (!mergeSha) refusal = new Refusal(`land error: ${firstLine(err)}`, 'Blocked');
    }
  } finally {
    // The gates are over and what they started has been killed (sandbox-run.mjs): the scratch clones go.
    for (const s of scratches) removeTree(s);
  }
  if (aborted) {
    post('stopped', 'the loop is stopping; the card stays labelled for the next land');
    return { ok: false, reason: 'stopped', aborted: true };
  }
  if (refusal) return sendBack(board, card, refusal, post);
  return done(branch, mergeSha);
}
