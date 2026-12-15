// The runner's own code, never Claude: lands in a private scratch clone and publishes from there.
// A card session could have written the loop folder's git config and hooks, so every git command here
// turns hooks and fsmonitor off, and a land refuses to start while the config names a command to run.
import { execFileSync, spawn } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultBranch, publish, unshareObjects, verifyBare } from './githost/plain.mjs';
import { SAFE_GIT, distrustedConfig, requireRepoPath, safeGit as git, safeGitEnv, temperMdOnMain, worktreesDirProblem } from './safe-git.mjs';
import { GATE_FAILED, GATE_TIMED_OUT, gatesValue } from './temper-md.mjs';
import { composeProjectFor } from './docker-cleanup.mjs';

const GATES_BIN = path.join(path.dirname(realpathSync(fileURLToPath(import.meta.url))), '..', 'bin', 'temper-gates');
// In Progress too: a resumed session can label its card ready-to-land without moving it on, and the label
// is what says the work is ready.
const LANDABLE = new Set(['In Progress', 'In Review', 'Testing']);
const KILL_GRACE_MS = 10_000;
const STDERR_KEPT = 1024 * 1024;

// For output that can be long when only its start is needed: past HEAD_BYTES git is stopped and `cut` is set.
const HEAD_BYTES = 64 * 1024;
function gitHead(dir, args, env) {
  try {
    return { out: execFileSync('git', [...SAFE_GIT, '-C', requireRepoPath(dir), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env, maxBuffer: HEAD_BYTES }), cut: false };
  } catch (err) {
    if (err.code !== 'ENOBUFS') throw err;
    return { out: String(err.stdout ?? ''), cut: true };
  }
}
const TEMPER_MD_MAX = 64 * 1024;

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

// A squash commit names its card and the branch tip it merged in trailers, so a renamed card is still found, and
// a card rebuilt after its merge is merged again.
const CARD_TRAILER = 'Temper-Card';
const TIP_TRAILER = 'Temper-Branch-Tip';
const MERGES_SEARCHED = 20;
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The card's squash merges on main, newest first, each as [sha, tree, card, branch tip it merged].
function cardMerges(originPath, main, ticket) {
  const trailer = (key) => `%(trailers:key=${key},valueonly,separator=%x1f)`;
  const out = bare(originPath, ['log', '-n', String(MERGES_SEARCHED), '-E', `--grep=^${CARD_TRAILER}: ${escapeRegex(ticket)}$`,
    `--format=%x1e%H%x00%T%x00${trailer(CARD_TRAILER)}%x00${trailer(TIP_TRAILER)}`, main]);
  return out.split('\x1e').filter(Boolean).map((r) => r.split('\0').map((f) => f.trim()))
    .filter(([, , card]) => card === ticket);
}

// The card's merge on main of `tip` (the branch tip in the loop folder), or null. A merge counts too when the tip
// is the rebased branch it published, which has the merge's tree. With no tip, the card's latest merge.
function mergedOnMain(originPath, main, ticket, tip, loopFolder) {
  const merges = cardMerges(originPath, main, ticket);
  if (!tip) return merges[0]?.[0] ?? null;
  const tipTree = git(loopFolder, ['rev-parse', `${tip}^{tree}`]);
  return merges.find(([, tree, , merged]) => merged === tip || tree === tipTree)?.[0] ?? null;
}

// A card reopened after its merge: its branch's old commits are already squashed on main, so only those after the
// branch as it was merged are rebased. That is the branch the land published, or, if the loop folder never fetched
// it back, the tip the merge recorded. Null for a card never merged.
function reopened(originPath, main, ticket, branch, isAncestor) {
  const merges = cardMerges(originPath, main, ticket);
  if (!merges.length) return null;
  let published = null;
  try { published = bare(originPath, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`]); } catch { /* never published */ }
  const base = [published, merges[0][3]].find((c) => c && isAncestor(c));
  return { base: base ?? null, published };
}

// The Gates: value from the default branch's .claude/temper.md, never the card branch's own: a card can't
// weaken its gates.
function gatesOnMain(originPath, main) {
  const text = temperMdOnMain(originPath, main);
  if (text === null) throw new Refusal(`no .claude/temper.md on ${main}`, 'Blocked');
  const gates = gatesValue(text);
  if (gates === null) throw new Refusal(`no Gates: line on ${main}`, 'Blocked');
  return gates;
}

function gatesOnCard(scratch) {
  let size;
  try { size = Number(scratchGit(scratch, ['cat-file', '-s', 'HEAD:.claude/temper.md'])); } catch { return null; }
  if (size > TEMPER_MD_MAX) throw new Refusal('the card makes .claude/temper.md bigger than 64 KiB');
  return gatesValue(scratchGit(scratch, ['cat-file', 'blob', 'HEAD:.claude/temper.md']));
}

function firstErrorLine(output) {
  const lines = String(output).split('\n').map((l) => l.trim()).filter(Boolean);
  const line = lines.find((l) => /error|fail|not found|cannot|denied|missing|no such/i.test(l)) ?? lines[0];
  return line ? line.slice(0, 200) : null;
}

// More than one branch per ticket is the user's to sort out.
function findBranch(loopFolder, ticket) {
  const own = new RegExp(`(^|/)${escapeRegex(ticket)}(-|$)`, 'i');
  const glob = `*${ticket.replace(/[*?[\]\\]/g, '\\$&')}*`;
  const found = git(loopFolder, ['branch', '--list', '--ignore-case', '--format=%(refname:short)', glob]).split('\n').filter((b) => own.test(b));
  if (found.length > 1) throw new Refusal(`several branches for ${ticket}: ${found.join(', ')}`, 'Blocked');
  return found[0] ?? null;
}

class Aborted extends Error {}

// Claude Code config a card changes would alter the next session, so the user merges it. Only the root .claude/temper.md lands.
// Symlinks under .claude are refused too.
const CLAUDE_LOADED = /(^|\/)\.claude\/|(^|\/)\.mcp\.json$/i;
const TEMPER_MD = /^\.claude\/temper\.md$/i;
const UNDER_CLAUDE = /(^|\/)\.claude(\/|$)/i;

const CLAUDE_PATHS = [':(glob,icase)**/.claude', ':(glob,icase)**/.claude/**', ':(glob,icase)**/.mcp.json'];

// Diffed against the bare repo's main as recorded, never the loop folder's refs, which a card can write.
function refuseClaudeLoaded(scratch, mainSha) {
  const { out, cut } = gitHead(scratch, ['-c', 'core.quotePath=false', 'diff', '--raw', '-z', '--no-renames', mainSha, 'HEAD', '--', ...CLAUDE_PATHS], scratchEnv());
  if (cut) throw new Refusal('the card changes too many files under .claude to check: review it and merge it yourself', 'Blocked');
  const raw = out.split('\0');
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const newMode = raw[i].split(' ')[1];
    const file = raw[i + 1];
    if ((CLAUDE_LOADED.test(file) && !(TEMPER_MD.test(file) && newMode !== '120000')) || (newMode === '120000' && UNDER_CLAUDE.test(file))) {
      throw new Refusal(`the card changes ${file}, which Claude Code loads and runs: review it and merge it yourself`, 'Blocked');
    }
  }
}

// The scratch clone's .git as the gates found it: the same real folder (by inode) and the same config. A gate
// that changed it could make the land's own git run anything. Null when .git isn't a real folder.
function gitDirOf(scratch) {
  try {
    const st = lstatSync(path.join(scratch, '.git'));
    return st.isDirectory() ? `${st.dev}:${st.ino}\n${readFileSync(path.join(scratch, '.git', 'config'), 'utf8')}` : null;
  } catch { return null; }
}

// The scratch clone's git dir is its own: nothing a card left in the loop folder's .git (a commondir file in a
// worktree's admin dir, say) reaches the git a land runs there.
function makeScratch(originPath, landDir, prefix) {
  mkdirSync(landDir, { recursive: true });
  const scratch = mkdtempSync(path.join(landDir, prefix));
  execFileSync('git', [...SAFE_GIT, 'clone', '-q', '--no-hardlinks', requireRepoPath(originPath, 'originPath'), scratch],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: scratchEnv() });
  return scratch;
}

// No global/system config, so none of the user's filters (git-lfs) run on card content; identity is read once
// per land.
const scratchEnv = () => ({ ...safeGitEnv(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });
const scratchGit = (dir, args, identity = []) => execFileSync('git', [...SAFE_GIT, ...identity, '-C', requireRepoPath(dir), ...args],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: scratchEnv() }).trim();

function userIdentity() {
  const get = (key) => {
    try { return execFileSync('git', ['config', '--global', '--get', key], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: safeGitEnv(), cwd: os.homedir() }).trim(); } catch { return ''; }
  };
  return [['user.name', get('user.name')], ['user.email', get('user.email')]].filter(([, v]) => v).flatMap(([k, v]) => ['-c', `${k}=${v}`]);
}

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
  const { out, cut } = gitHead(loopFolder, ['status', '--porcelain', '-z', '--untracked-files=all', '--', '.', ':(exclude).claude/worktrees'], safeGitEnv());
  if (out || cut) return 'it has uncommitted changes';
  if (git(loopFolder, ['branch', '--show-current']) !== main) return `it is not on ${main}`;
  return null;
}

// SIGTERM goes to temper-gates, then SIGKILL after a grace period.
function spawnGates(cmd, args, { env, signal, post }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    let pending = '';
    let grace;
    const kill = (sig) => { try { process.kill(-child.pid, sig); } catch { /* gone */ } };
    const onAbort = () => { kill('SIGTERM'); grace = setTimeout(() => kill('SIGKILL'), KILL_GRACE_MS); };
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      pending += d;
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) if (line) post(line);
    });
    // Only the start of a failed gate's output is read for its error line.
    child.stderr.on('data', (d) => { if (stderr.length < STDERR_KEPT) stderr += d; });
    const end = (status, error) => {
      clearTimeout(grace);
      signal?.removeEventListener('abort', onAbort);
      if (pending) post(pending);
      resolve({ status, stderr, error });
    };
    child.on('error', (err) => end(null, err));
    child.on('close', (code) => end(code));
  });
}

// The exit code says how the gates went; the result file only names the gate, since a gate can write it too.
async function runGates({ scratch, gates, composeProject, whose = '', gatesCommand, post, env: given, signal, gateTimeoutMs }) {
  const [cmd, ...args] = gatesCommand;
  const { TEMPER_KANEO_TOKEN, ...env } = given;
  const timeout = gateTimeoutMs === undefined ? [] : ['--timeout-ms', String(gateTimeoutMs)];
  const resultFile = `${scratch}.gates.json`;
  let r;
  let command;
  try {
    r = await spawnGates(cmd, [...args, '--cwd', scratch, '--gates', gates, '--compose-project', composeProject, '--result-file', resultFile, ...timeout], { env, signal, post });
    try { command = JSON.parse(readFileSync(resultFile, 'utf8')).command; } catch { /* none written */ }
  } finally {
    rmSync(resultFile, { force: true });
  }
  if (signal?.aborted) throw new Aborted();
  if (r.status === 0) return;
  if (typeof command === 'string' && r.status === GATE_TIMED_OUT) throw new Refusal(`gate timed out${whose}: ${command}`);
  const why = firstErrorLine(r.stderr);
  if (typeof command === 'string' && r.status === GATE_FAILED) throw new Refusal(`gate failed${whose}: ${command}${why ? `: ${why}` : ''}`);
  throw new Refusal(`gates could not run: ${firstLine({ stderr: r.stderr, message: r.error?.message ?? `exit ${r.status}` })}`);
}

// A pre-fix clone's shared inodes are broken first, then fsck; run before the merge and before publishing.
function checkBare(originPath) {
  unshareObjects(originPath);
  try { verifyBare(originPath); } catch (err) { throw new Refusal(err.message, 'Blocked'); }
}

async function merge({ card, loopFolder, originPath, main, branch, newScratch, gatesCommand, post, env, signal, gateTimeoutMs }) {
  checkBare(originPath);
  const gates = gatesOnMain(originPath, main);
  const mainSha = bare(originPath, ['rev-parse', main]);
  const identity = userIdentity();
  const sg = (dir, args) => scratchGit(dir, args, identity);
  const scratch = newScratch(card.ticket.replace(/[^\w-]/g, '-') + '-');
  sg(scratch, ['fetch', '-q', '--no-tags', loopFolder, `+refs/heads/${branch}:refs/heads/${branch}`]);
  sg(scratch, ['checkout', '-q', branch]);
  const tip = sg(scratch, ['rev-parse', 'HEAD']);
  if (sg(scratch, ['rev-parse', `origin/${main}`]) !== mainSha) throw new Refusal(`land error: the scratch clone's origin/${main} is not the bare repo's`, 'Blocked');
  const gitDir = gitDirOf(scratch);
  const risky = configRefusal(scratch, originPath);
  if (risky) throw risky;
  const ancestorOfTip = (c) => { try { sg(scratch, ['merge-base', '--is-ancestor', c, tip]); return true; } catch { return false; } };
  const reopen = reopened(originPath, main, card.ticket, branch, ancestorOfTip);
  try {
    sg(scratch, ['rebase', '-q', ...(reopen?.base ? ['--onto', `origin/${main}`, reopen.base] : [`origin/${main}`])]);
  } catch (err) {
    // Only a conflict is the card's to fix; anything else (no git identity, say) is the user's.
    const { out, cut } = gitHead(scratch, ['ls-files', '--unmerged', '-z'], scratchEnv());
    try { sg(scratch, ['rebase', '--abort']); } catch { /* nothing to abort */ }
    if (out || cut) throw new Refusal(`rebase conflict with ${main}`);
    const lines = String(err.stderr || err.message).split('\n').map((l) => l.trim()).filter(Boolean);
    throw new Refusal(`rebase onto ${main} failed: ${lines.find((l) => /^(fatal|error):/.test(l)) ?? lines[0]}`, 'Blocked');
  }
  const rebased = sg(scratch, ['rev-parse', 'HEAD']);
  refuseClaudeLoaded(scratch, mainSha);
  const run = (value, whose) => runGates({ scratch, gates: value, whose, composeProject: composeProjectFor(card.ticket, 'land'), gatesCommand, post, env, signal, gateTimeoutMs });
  // A card that changes the Gates: line lands only if both lines pass on it: the default branch's, which
  // the card can't weaken, and its own, which every later land will run.
  const own = gatesOnCard(scratch);
  if (own === gates) await run(gates, '');
  else {
    if (own === null) throw new Refusal('the card removes the Gates: line from .claude/temper.md');
    post(`land: gates — the card changes the Gates: line; running ${main}'s, then the card's`);
    await run(gates, ` (${main}'s Gates: line)`);
    await run(own, " (the card's Gates: line)");
  }
  // The gates may write the scratch clone, never its .git: a changed one could make the git below run anything.
  if (gitDirOf(scratch) !== gitDir) throw new Refusal("the gates changed the scratch clone's .git", 'Blocked');
  const after = configRefusal(scratch, originPath);
  if (after) throw new Refusal("the gates changed the scratch clone's .git", 'Blocked');
  sg(scratch, ['checkout', '-q', '--detach', `origin/${main}`]);
  sg(scratch, ['merge', '--squash', '-q', branch]);
  sg(scratch, ['commit', '-q', '--no-verify', '-m', `${card.title} (${card.ticket})`, '-m', reviewSummary(card.description),
    '-m', `${CARD_TRAILER}: ${card.ticket}\n${TIP_TRAILER}: ${tip}`]);
  const mergeSha = sg(scratch, ['rev-parse', 'HEAD']);
  // On main as recorded, the squash of a branch rebased onto it has exactly the rebased tip's tree.
  const onMain = (() => { try { sg(scratch, ['merge-base', '--is-ancestor', mainSha, rebased]); return true; } catch { return false; } })();
  if (sg(scratch, ['rev-parse', 'HEAD^']) !== mainSha || sg(scratch, ['rev-parse', branch]) !== rebased || !onMain
    || sg(scratch, ['rev-parse', `${mergeSha}^{tree}`]) !== sg(scratch, ['rev-parse', `${rebased}^{tree}`])) throw new Refusal('land error: tree mismatch', 'Blocked');
  checkBare(originPath);
  // The reopened branch replaces the one published at its last merge, and only that one.
  publish({ loopFolder: scratch, mainCommit: mergeSha, defaultBranch: main, branch, env: scratchEnv(), ...(reopen ? { branchLease: reopen.published ?? '' } : {}) });
  return mergeSha;
}

async function rollUp(board, card) {
  if (!card.parentId) return;
  const cards = await board.listCards();
  const parent = cards.find((c) => c.id === card.parentId);
  if (parent?.type !== 'epic' || !['Backlog', 'Ready', 'In Progress'].includes(parent.column)) return;
  const children = cards.filter((c) => c.parentId === parent.id);
  if (children.every((c) => c.column === 'Done')) await board.moveCard(parent.id, 'Testing', `Every child card is Done; the last was ${card.ticket}`);
}

// The path comes from .git/worktrees, which a card can write: remove only a real folder directly in
// .claude/worktrees. Force twice (leftovers, Claude Code's lock).
function removeWorktree(loopFolder, originPath, branch, post) {
  const risky = distrustedConfig(loopFolder, originPath) ?? worktreesDirProblem(loopFolder);
  if (risky) return post('loop folder', `card worktree not removed: ${risky}`);
  const entries = git(loopFolder, ['worktree', 'list', '--porcelain', '-z']).split('\0\0').map((e) => e.split('\0'));
  const entry = entries.find((e) => e.includes(`branch refs/heads/${branch}`));
  const wt = entry?.find((l) => l.startsWith('worktree '))?.slice('worktree '.length);
  if (!wt) return;
  const home = path.join(loopFolder, '.claude', 'worktrees');
  let realHome;
  try { realHome = realpathSync(home); } catch { return; }
  const parent = (() => { try { return realpathSync(path.dirname(wt)); } catch { return null; } })();
  let st = null;
  try { st = lstatSync(wt); } catch { /* gone: git drops its entry */ }
  if (parent !== realHome || (st && !st.isDirectory())) return post('loop folder', `card worktree not removed: ${wt} is not a folder in .claude/worktrees`);
  try { git(loopFolder, ['worktree', 'remove', '--force', '--force', wt]); } catch (err) { post('loop folder', `card worktree not removed: ${firstLine(err)}`); }
}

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
// Also covers the user's folder in temper-remote mode, where the bare repo is remote `temper`.
function reviewLines(main, ref, remoteMode) {
  const lines = [`- The commits: \`git log ${main}..${ref}\``, `- The change: \`git diff ${main}...${ref}\``];
  if (!remoteMode) return lines;
  return [
    ...lines.map((l) => l.replace('- The', '- In the loop folder, the')),
    `- In your own folder, after \`git fetch temper\`: the commits \`git log temper/${main}..temper/${ref}\`, the change \`git diff temper/${main}...temper/${ref}\``,
  ];
}

async function finish({ card, board, loopFolder, originPath, main, branch, mergeSha, post, remoteMode }) {
  if (branch) removeWorktree(loopFolder, originPath, branch, post);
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

// `signal` stops a land mid-gates, leaving its card labelled for the next loop.
export async function landCard({ card: given, board, loopFolder, originPath, projectId, home = os.homedir(), events = () => {}, gatesCommand = [process.execPath, GATES_BIN], env = process.env, signal, remoteMode = false, gateTimeoutMs }) {
  requireRepoPath(loopFolder, 'loopFolder');
  requireRepoPath(originPath, 'originPath');
  const card = await board.getCard(given.id);
  const post = (step, what) => events(`#${card.number} land: ${step} — ${what}`);
  const main = defaultBranch(originPath);
  const branchOf = () => findBranch(loopFolder, card.ticket);
  const tipOf = (branch) => git(loopFolder, ['rev-parse', `refs/heads/${branch}`]);
  const done = (branch, mergeSha) => finish({ card, board, loopFolder, originPath, main, branch, mergeSha, post, remoteMode });

  if (!LANDABLE.has(card.column)) {
    // A Done card still labelled is a land whose board updates were cut short: finish it.
    if (card.column === 'Done') {
      let branch = null;
      try { branch = branchOf(); } catch { /* several: the record says <branch> */ }
      const mergeSha = mergedOnMain(originPath, main, card.ticket, branch && tipOf(branch), loopFolder);
      if (mergeSha) return done(branch, mergeSha);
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
    mergeSha = mergedOnMain(originPath, main, card.ticket, tipOf(branch), loopFolder);
    if (!mergeSha) {
      mergeSha = await merge({ card, loopFolder, originPath, main, branch, newScratch, gatesCommand, env, signal, gateTimeoutMs, post: say });
    }
  } catch (err) {
    if (err instanceof Aborted) aborted = true;
    else if (err instanceof Refusal) refusal = err;
    else {
      // An unexpected error would recur every cycle and hold up the whole board, so it goes to the user,
      // unless the merge did reach the default branch.
      try { mergeSha = branch ? mergedOnMain(originPath, main, card.ticket, tipOf(branch), loopFolder) : null; } catch { mergeSha = null; }
      if (!mergeSha) refusal = new Refusal(`land error: ${firstLine(err)}`, 'Blocked');
    }
  } finally {
    for (const s of scratches) rmSync(s, { recursive: true, force: true });
  }
  if (aborted) {
    post('stopped', 'the loop is stopping; the card stays labelled for the next land');
    return { ok: false, reason: 'stopped', aborted: true };
  }
  if (refusal) return sendBack(board, card, refusal, post);
  return done(branch, mergeSha);
}
