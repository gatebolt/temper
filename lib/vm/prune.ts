// Deletes what finished cards and unlinked repos left here. What is kept may exist nowhere else, so whatever can't be told
// for certain is kept, and each thing is looked at again right before it goes.
import { existsSync, lstatSync, readdirSync, rmSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createBoard, githubRepoOf, listWorkspaces } from '../board.ts';
import type { Card } from '../board.ts';
import { removeComposeProject } from '../docker-cleanup.ts';
import { createClient } from '../kaneo.ts';
import type { Client } from '../kaneo.ts';
import { readKaneoKey } from '../keyfile.ts';
import { isRepo, shareDir, statePaths } from '../paths.ts';
import { prStore } from '../prs.ts';
import { safeGit } from '../safe-git.ts';
import { COLUMN, LABEL } from '../workflow.ts';
import { kaneoCheck, oneLine, printChecks, repoOf, sameName } from './checks.ts';
import type { LinkedProject } from './checks.ts';
import type { Vm } from './context.ts';
import { currentCard } from './control.ts';
import { isOld, whileIdle } from './drain.ts';
import {
  allWorkIn,
  composeProjects,
  copies,
  distrust,
  github,
  pathProblem,
  reasonOf,
  sizeOf,
  strayFolders,
  submodulesOf,
  workIn,
  worktreeProblem,
  worktreesOf,
} from './leftovers.ts';
import type { Copy, Work, Worktree } from './leftovers.ts';
import { locked } from './lock.ts';
import type { Command } from './main.ts';
import { serviceState } from './service.ts';
import { Cancelled } from './terminal.ts';

const NOTHING = 'Nothing was deleted.';

// A linked project as Kaneo gives it now. `cards` is null when they couldn't be read, and `repo` when its GitHub: line
// names none. `elsewhere` are the cards that Kaneo keeps outside the columns, as it does with archived ones.
type Board = {
  name: string;
  key: string;
  repo: string | null;
  cards: Map<number, Card> | null;
  elsewhere: Set<number>;
  problem: string;
};

type Offer = { reason: string; size: number | null; remove: () => void | Promise<void> };
type Keep = { what: string; see?: string };
// Null for what isn't finished.
type Finding = { offer: Offer } | { keep: Keep[] } | null;
type Look = { reason: string; found: Finding };
// `reason` starts a line on what is kept, as in `Done, but …`.
type Leftover = { name: string; what: string; look: (boards: Board[]) => Promise<Look> };

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The card's number when the ticket is one of the board's, else null.
function numberOn({ key }: Board, ticket: string): number | null {
  const number = new RegExp(`^${escaped(key)}-(\\d+)$`, 'i').exec(ticket)?.[1];
  return number === undefined ? null : Number(number);
}

// The ticket that starts a worktree's folder name or a branch's, or null when it is none of these boards' or not clear.
function ticketIn(name: string, boards: Board[]): string | null {
  const tickets = boards.flatMap(({ key }) => new RegExp(`^${escaped(key)}-\\d+(?=-|$)`, 'i').exec(name) ?? []);
  const [ticket, other] = new Set(tickets.map((t) => t.toUpperCase()));
  return other ? null : (ticket ?? null);
}

const ticketOfBranch = (branch: string, boards: Board[]) =>
  /^[^/]+\//.test(branch) ? ticketIn(branch.slice(branch.indexOf('/') + 1), boards) : null;

const ticketOf = ({ branch, path: at }: Worktree, boards: Board[]) =>
  branch ? ticketOfBranch(branch, boards) : ticketIn(path.basename(at), boards);

const isSameRepo = (a: string, b: string) => sameName(a.replace(/\.git$/i, ''), b.replace(/\.git$/i, ''));
const boardsOf = (boards: Board[], repo: string) => boards.filter((b) => b.repo && isSameRepo(b.repo, repo));

// Why the card counts as finished, or null when it isn't or that can't be told. `among` are the boards it can be on: its
// repo's, or all of them when only its ticket is known, since two boards can share a key.
function finished(ticket: string, among: Board[], boards: Board[]): string | null {
  let isDone = false;
  const its = among.filter((b) => numberOn(b, ticket) !== null);
  for (const board of its) {
    const number = numberOn(board, ticket)!;
    if (!board.cards || board.elsewhere.has(number)) return null;
    const card = board.cards.get(number);
    if (!card) continue;
    // One that is still labelled has a landing that the watcher has to finish.
    if (card.column !== COLUMN.done || card.labels.includes(LABEL.readyToLand)) return null;
    isDone = true;
  }
  if (isDone) return 'Done';
  if (boards.some((b) => !b.cards)) return null;
  return its.length ? 'deleted in Kaneo' : 'not in a linked Kaneo project';
}

async function readBoard(client: Client, project: LinkedProject): Promise<Board> {
  const { id, name, slug, workspaceId, github: line } = project;
  const elsewhere = new Set<number>();
  // Kaneo gives archived and planned cards beside the columns, where the board doesn't look.
  const noting: Client = {
    ...client,
    request: async (method, where, body) => {
      const answer = await client.request(method, where, body);
      if (where.startsWith('/task/tasks/')) {
        for (const list of Object.values(answer.data)) {
          if (Array.isArray(list)) for (const { number } of list) if (Number.isInteger(number)) elsewhere.add(number);
        }
      }
      return answer;
    },
  };
  const board: Board = {
    name: oneLine(name),
    key: slug,
    repo: isRepo(line) ? line : githubRepoOf(line),
    cards: null,
    elsewhere,
    problem: '',
  };
  try {
    const cards = await createBoard({ client: noting, projectId: id, workspaceId }).listCards();
    return { ...board, cards: new Map(cards.map((c) => [c.number, c])) };
  } catch (err) {
    return { ...board, problem: reasonOf(err) };
  }
}

// Every linked project with its cards, or null, which is said here, when not all projects could be listed.
async function readBoards(vm: Vm): Promise<Board[] | null> {
  const { projects, ...check } = await kaneoCheck(vm);
  if (vm.signal.aborted) throw new Cancelled();
  if (!projects) {
    printChecks(vm, [check]);
    return null;
  }
  const { url, key } = readKaneoKey({ home: vm.home });
  const fetch: typeof vm.fetch = (input, init) =>
    vm.fetch(input, { ...init, signal: AbortSignal.any([vm.signal, ...(init?.signal ? [init.signal] : [])]) });
  const client = createClient({ url, token: key, fetch, sleep: vm.sleep });
  if (!projects.length && !(await listWorkspaces(client)).length) {
    vm.err("Kaneo shows this key no workspace, so it can't say which repos are linked.");
    return null;
  }
  const boards: Board[] = [];
  for (const project of projects) {
    boards.push(await readBoard(client, project));
    if (vm.signal.aborted) throw new Cancelled();
  }
  return boards;
}

// The card at work and the repos it can be in: `repos` is null when Kaneo doesn't say.
async function atWorkNow(vm: Vm, boards: Board[]): Promise<{ ticket: string; repos: string[] | null } | null> {
  const current = currentCard(vm, await serviceState(vm));
  if (!current) return null;
  const ticket = String(current.ticket);
  const its = boards.filter((b) => numberOn(b, ticket) !== null);
  const having = its.filter((b) => !b.cards || b.cards.has(numberOn(b, ticket)!));
  // One deleted while it is built is on none of them any more.
  const repos = (having.length ? having : its).flatMap((b) => b.repo ?? []);
  const isKnown = repos.length > 0 && !its.some((b) => !b.repo);
  return { ticket, repos: isKnown ? repos.filter((r, n) => repos.findIndex((o) => isSameRepo(o, r)) === n) : null };
}

type AtWork = Awaited<ReturnType<typeof atWorkNow>>;
const isInRepo = (now: AtWork, repo: string) =>
  now !== null && (!now.repos || now.repos.some((r) => isSameRepo(r, repo)));

// What the watcher writes for a card in its state folder, named by its ticket.
const CARD_FILE = /^(.+-\d+)\.(json(\.corrupt|\.\d+\.tmp)?|settings\.json|context\.json|env\.sh|stderr\.log|pid)$/;

function cardFiles(vm: Vm): { ticket: string; file: string }[] {
  const { state, cards } = statePaths(vm.home);
  if (!existsSync(cards)) return [];
  const problem = pathProblem(state, cards);
  if (problem) throw new Error(problem);
  return readdirSync(cards).flatMap((name) => {
    const ticket = CARD_FILE.exec(name)?.[1];
    return ticket ? [{ ticket, file: path.join(cards, name) }] : [];
  });
}

const filesOf = (vm: Vm, ticket: string) => cardFiles(vm).filter((f) => f.ticket === ticket);

// A pid file outlives its session only when the watcher was killed: the next one ends what is left and deletes it.
const mayStillRun = (files: { file: string }[]) => files.some(({ file }) => file.endsWith('.pid'));

function deleteCardFiles(vm: Vm, files: { file: string }[]) {
  const { state, cards } = statePaths(vm.home);
  const problem = pathProblem(state, cards);
  if (problem) throw new Error(problem);
  for (const { file } of files) {
    // Never what a link leads to: unlink deletes the link itself.
    if (lstatSync(file, { throwIfNoEntry: false })) unlinkSync(file);
  }
}

function followedPr(vm: Vm, ticket: string, among: Board[]): string | null {
  let records;
  try {
    records = prStore(statePaths(vm.home).prs).all();
  } catch (err) {
    throw new Error(`can't read which pull requests temper follows: ${reasonOf(err)}`);
  }
  const ids = among.map((b) => b.cards?.get(numberOn(b, ticket) ?? -1)?.id);
  return records.find((r) => ids.includes(r.cardId))?.url ?? null;
}

type CardWork = { branches: string[]; worktrees: Worktree[] };

function cardWork(copy: Copy, ticket: string, linked: Board[]): CardWork {
  const [, ...worktrees] = worktreesOf(copy);
  return {
    branches: branchesOf(copy).filter((b) => ticketOfBranch(b, linked) === ticket),
    worktrees: worktrees.filter((w) => ticketOf(w, linked) === ticket),
  };
}

const branchesOf = ({ clone }: Copy) =>
  safeGit(clone, ['for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads/']).split('\n').filter(Boolean);

function deleteCardWork(vm: Vm, copy: Copy, { branches, worktrees }: CardWork, tips: Map<string, string>) {
  const { clone } = copy;
  for (const tree of worktrees) {
    const at = tree.path;
    const problem = distrust(vm.home, copy) ?? worktreeProblem(vm, copy, tree);
    if (problem) throw new Error(problem);
    try {
      // Claude Code locks the worktrees it works in.
      safeGit(clone, ['worktree', 'unlock', at]);
    } catch {
      /* it isn't locked */
    }
    // Without --force, git itself refuses one with changes. It refuses any with a submodule too.
    const force = existsSync(at) && submodulesOf(at).length ? ['--force'] : [];
    safeGit(clone, ['worktree', 'remove', ...force, at]);
  }
  for (const branch of branches) {
    if (tipOf(clone, branch) !== tips.get(branch)) throw new Error(`${branch} has moved`);
    safeGit(clone, ['branch', '-q', '-D', '--', branch]);
  }
}

const tipOf = (clone: string, branch: string) => safeGit(clone, ['rev-parse', '--verify', `refs/heads/${branch}`]);
const toKeep = (work: Work[]): Keep[] => work.map(({ what, see }) => ({ what, see }));

async function lookAtCard(vm: Vm, boards: Board[], copy: Copy, ticket: string): Promise<Look> {
  const linked = boardsOf(boards, copy.repo);
  const reason = linked.some((b) => numberOn(b, ticket) !== null) && finished(ticket, linked, boards);
  if (!reason) return { reason: '', found: null };
  const keep = (...kept: Keep[]) => ({ reason, found: { keep: kept } });
  const files = filesOf(vm, ticket);
  if (mayStillRun(files)) return keep({ what: 'its card session may still run' });
  const url = followedPr(vm, ticket, linked);
  if (url) return keep({ what: 'temper still follows its pull request', see: url });
  const problem = distrust(vm.home, copy);
  if (problem) return keep({ what: `its clone can't be looked at: ${problem}` });
  const its = cardWork(copy, ticket, linked);
  const [main] = worktreesOf(copy);
  if (main.branch && its.branches.includes(main.branch)) return keep({ what: 'the clone itself is on its branch' });
  const tips = new Map(its.branches.map((branch) => [branch, tipOf(copy.clone, branch)]));
  const work = await workIn(vm, copy, its.branches, its.worktrees);
  if (work.length) return keep(...toKeep(work));
  // The files are named by the ticket alone, which another board's card can have too.
  const own = finished(ticket, boards, boards) ? files : [];
  const size = [...its.worktrees.map((w) => w.path), ...own.map((f) => f.file)].reduce((sum, f) => sum + sizeOf(f), 0);
  const remove = () => {
    deleteCardWork(vm, copy, its, tips);
    deleteCardFiles(vm, own);
  };
  return { reason, found: { offer: { reason, size, remove } } };
}

// Whether GitHub shows the repo, so that what it has of it is still there. Null when it does, or why it must stay.
async function repoProblem(vm: Vm, boards: Board[], repo: string): Promise<string | null> {
  const { answer, why } = await github(vm, repo);
  if (answer?.verdict !== 'ok') return answer?.verdict === 'missing' ? why : `temper can't ask GitHub about it: ${why}`;
  const now = repoOf(answer).full_name;
  if (!now) return 'GitHub gave no name for it';
  return !isSameRepo(now, repo) && boardsOf(boards, now).length ? `it is now ${now} on GitHub, which is linked` : null;
}

async function lookAtRepo(vm: Vm, boards: Board[], copy: Copy): Promise<Look> {
  const { repo, clone, mirror } = copy;
  if (boardsOf(boards, repo).length) return { reason: '', found: null };
  const reason = 'repo unlinked';
  const keep = (...kept: Keep[]) => ({ reason, found: { keep: kept } });
  const unclear = boards.find((b) => !b.repo);
  if (unclear) return keep({ what: `the GitHub: line of the Kaneo project ${unclear.name} can't be read` });
  const there = [clone, mirror].filter((dir) => lstatSync(dir, { throwIfNoEntry: false }));
  const misplaced = () => there.map((dir) => pathProblem(shareDir(vm.home), dir)).find(Boolean);
  const wrong = misplaced();
  if (wrong) return keep({ what: wrong });
  const problem = await repoProblem(vm, boards, repo);
  if (problem) return keep({ what: problem });
  if (there.includes(clone)) {
    const distrusted = distrust(vm.home, copy);
    if (distrusted) return keep({ what: `its clone can't be looked at: ${distrusted}` });
    const work = await allWorkIn(vm, copy);
    if (work.length) {
      return keep(...work.map(({ branch, what, see }) => ({ what: `${branch ?? 'it'} ${what}`, see })));
    }
  }
  const remove = () => {
    for (const dir of there) {
      const moved = misplaced();
      if (moved) throw new Error(moved);
      rmSync(dir, { recursive: true });
    }
  };
  return { reason, found: { offer: { reason, size: there.reduce((sum, dir) => sum + sizeOf(dir), 0), remove } } };
}

async function lookAtDocker(vm: Vm, boards: Board[], ticket: string): Promise<Look> {
  const reason = finished(ticket, boards, boards);
  if (!reason || (await atWorkNow(vm, boards))?.ticket === ticket || mayStillRun(filesOf(vm, ticket))) {
    return { reason: '', found: null };
  }
  const left = async () => (await composeProjects(vm)).filter((p) => p.ticket === ticket);
  const remove = async () => {
    for (const { project } of await left()) removeComposeProject(project, { env: vm.env });
    if ((await left()).length) throw new Error('Docker still has some of them');
  };
  return { reason, found: { offer: { reason, size: null, remove } } };
}

async function lookAtFiles(vm: Vm, boards: Board[], tickets: string[]): Promise<Look> {
  const now = await atWorkNow(vm, boards);
  const all = cardFiles(vm).filter(({ ticket }) => tickets.includes(ticket));
  const reasons = new Map<string, string>();
  for (const ticket of new Set(all.map((f) => f.ticket))) {
    const reason = finished(ticket, boards, boards);
    const isLeft = reason && now?.ticket !== ticket && !mayStillRun(all.filter((f) => f.ticket === ticket));
    if (isLeft) reasons.set(ticket, reason);
  }
  if (!reasons.size) return { reason: '', found: null };
  const files = all.filter(({ ticket }) => reasons.has(ticket));
  const reason = reasons.size === 1 ? [...reasons.values()][0] : 'finished';
  const size = files.reduce((sum, { file }) => sum + sizeOf(file), 0);
  return { reason, found: { offer: { reason, size, remove: () => deleteCardFiles(vm, files) } } };
}

// A thing that can't be looked at is kept, whatever the cause.
async function look(vm: Vm, leftover: Leftover, boards: Board[]): Promise<Look> {
  try {
    return await leftover.look(boards);
  } catch (err) {
    if (vm.signal.aborted) throw new Cancelled();
    return { reason: '', found: { keep: [{ what: `can't be looked at: ${reasonOf(err)}` }] } };
  }
}

type Survey = { leftovers: Leftover[]; kept: (Keep & { name: string })[]; notes: string[] };

// The cards that left something in a linked repo's clone, and what there belongs to none.
function inClone(copy: Copy, linked: Board[], kept: Survey['kept']): string[] {
  const [, ...worktrees] = worktreesOf(copy);
  for (const tree of worktrees.filter((w) => !ticketOf(w, linked))) {
    kept.push({ name: path.basename(tree.path), what: `belongs to no card of a board linked to ${copy.repo}` });
  }
  const tickets = [
    ...worktrees.map((w) => ticketOf(w, linked)),
    ...branchesOf(copy).map((b) => ticketOfBranch(b, linked)),
  ];
  return [...new Set(tickets)].filter((ticket) => ticket !== null);
}

const byNumber = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

// Everything that may be left over. What isn't looked into is named in the notes.
async function survey(vm: Vm, boards: Board[]): Promise<Survey> {
  const result: Survey = { leftovers: [], kept: [], notes: [] };
  const now = await atWorkNow(vm, boards);
  const all = copies(vm.home);
  if (now && !now.repos && all.length) {
    result.notes.push(
      `${now.ticket} is being built, and Kaneo doesn't say in which repo, so every repo was left alone.`,
    );
  }
  // The tickets of the cards that a repo holds, and the boards of those repos that weren't looked into.
  const seen: string[] = [];
  const closed: Board[] = [];
  const repos: Leftover[] = [];
  const guarded =
    (copy: Copy, find: Leftover['look']): Leftover['look'] =>
    async (fresh) => {
      if (!isInRepo(await atWorkNow(vm, fresh), copy.repo)) return find(fresh);
      return { reason: '', found: { keep: [{ what: `${copy.repo} is being built in` }] } };
    };

  for (const board of boards.filter((b) => !b.cards)) {
    const what = `its board in Kaneo couldn't be read (${board.problem}), so it was left alone.`;
    result.notes.push(`${board.repo ?? board.name}: ${what}`);
    closed.push(board);
  }
  for (const repo of now?.repos ?? []) result.notes.push(`${repo} is being built in, so it was left alone.`);

  for (const copy of all) {
    const linked = boardsOf(boards, copy.repo);
    if (isInRepo(now, copy.repo)) {
      closed.push(...linked);
      continue;
    }
    if (!linked.length) {
      const [owner, name] = copy.repo.split('/');
      const isShared = all.some((c) => c !== copy && c.repo.endsWith(`/${name}`) && !c.repo.startsWith(`${owner}/`));
      const what = existsSync(copy.clone) ? 'its whole clone' : 'its mirror';
      const find = guarded(copy, (fresh) => lookAtRepo(vm, fresh, copy));
      repos.push({ name: isShared ? copy.repo : name, what, look: find });
      continue;
    }
    if (linked.some((b) => !b.cards) || !lstatSync(copy.clone, { throwIfNoEntry: false })) continue;
    try {
      const problem = distrust(vm.home, copy);
      if (problem) throw new Error(problem);
      const tickets = inClone(copy, linked, result.kept);
      for (const ticket of tickets.toSorted(byNumber)) {
        const isShared = boards.filter((b) => numberOn(b, ticket) !== null).length > 1;
        const name = isShared ? `${ticket} (${copy.repo})` : ticket;
        const find = guarded(copy, (fresh) => lookAtCard(vm, fresh, copy, ticket));
        result.leftovers.push({ name, what: 'code files', look: find });
        seen.push(ticket);
      }
      for (const name of strayFolders(copy, worktreesOf(copy))) {
        const ticket = ticketIn(name, linked);
        if (ticket && !finished(ticket, linked, boards)) continue;
        result.kept.push({ name, what: `is a folder in ${copy.repo} that git doesn't know` });
      }
    } catch (err) {
      result.notes.push(`${copy.repo}: its clone wasn't looked at, as ${reasonOf(err)}.`);
      closed.push(...linked);
    }
  }

  const isClosed = (ticket: string) => (now && !now.repos) || closed.some((b) => numberOn(b, ticket) !== null);
  const alone = new Set(cardFiles(vm).map((f) => f.ticket));
  const tickets = [...alone].filter(
    (ticket) =>
      !seen.includes(ticket) &&
      !isClosed(ticket) &&
      ticket !== now?.ticket &&
      !mayStillRun(filesOf(vm, ticket)) &&
      finished(ticket, boards, boards),
  );
  for (const ticket of [...new Set((await composeProjects(vm)).map((p) => p.ticket))].toSorted(byNumber)) {
    result.leftovers.push({
      name: ticket,
      what: 'Docker containers',
      look: (fresh) => lookAtDocker(vm, fresh, ticket),
    });
  }
  if (tickets.length) {
    const name = tickets.length === 1 ? tickets[0] : `${tickets.length} cards`;
    result.leftovers.push({ name, what: 'logs and settings', look: (fresh) => lookAtFiles(vm, fresh, tickets) });
  }
  result.leftovers.push(...repos);
  return result;
}

function sizeText(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 999.5 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  const digits = unit && value < 9.95 ? value.toFixed(1).replace('.0', '') : String(Math.round(value));
  return `${digits} ${units[unit]}`;
}

type Offered = Leftover & { offer: Offer };

function printOffered(vm: Vm, offered: Offered[]) {
  const rows = offered.map(({ name, what, offer }) => [
    name,
    offer.reason,
    what,
    offer.size === null ? 'size unknown' : sizeText(offer.size),
  ]);
  const widths = rows[0].map((_, n) => Math.max(...rows.map((row) => row[n].length)));
  vm.out('');
  vm.out('Can be deleted:');
  for (const [name, reason, what, size] of rows) {
    const cells = [name.padEnd(widths[0]), reason.padEnd(widths[1]), what.padEnd(widths[2]), size.padStart(widths[3])];
    vm.out(`  ${cells.join('   ')}`);
  }
}

function printKept(vm: Vm, kept: Survey['kept']) {
  if (!kept.length) return;
  const width = Math.max(...kept.map((k) => oneLine(k.name).length));
  vm.out('');
  vm.out('Keeping:');
  for (const { name, what, see } of kept) {
    vm.out(`  ${oneLine(name).padEnd(width)}   ${oneLine(what)}`);
    const it = /\b(commits|changes)\b/.test(what) ? 'them' : 'it';
    if (see) vm.out(`  ${' '.repeat(width)}   see ${it}: ${see}`);
  }
}

const items = (n: number) => `${n} item${n === 1 ? '' : 's'}`;

function amount(offered: Offered[], freed: string) {
  const size = offered.reduce((sum, { offer }) => sum + (offer.size ?? 0), 0);
  if (!size) return items(offered.length);
  const least = offered.some(({ offer }) => offer.size === null) ? 'at least ' : '';
  return `${items(offered.length)} and ${freed} ${least}${sizeText(size)}`;
}

// Deletes what was offered, each looked at once more: the question can have been open for hours.
async function deleteAll(vm: Vm, offered: Offered[]): Promise<number> {
  const boards = await readBoards(vm);
  if (!boards) {
    vm.err(NOTHING);
    return 1;
  }
  const deleted: Offered[] = [];
  try {
    for (const leftover of offered) {
      const { name, what } = leftover;
      const { found } = await look(vm, leftover, boards);
      if (vm.signal.aborted) throw new Cancelled();
      if (!found || 'keep' in found) {
        const why = found
          ? `${found.keep[0].what.replace(/^(has|holds|is) /, 'it $1 ')} now`
          : "it isn't finished any more";
        vm.err(`${name} was kept: ${oneLine(why)}.`);
        continue;
      }
      try {
        await found.offer.remove();
        deleted.push({ ...leftover, offer: found.offer });
      } catch (err) {
        vm.err(`${name}'s ${what.replace(/^its /, '')} couldn't be deleted: ${reasonOf(err)}.`);
      }
    }
  } finally {
    // After Ctrl-C too.
    vm.out(deleted.length ? `Deleted ${amount(deleted, 'freed')}.` : NOTHING);
  }
  return deleted.length === offered.length ? 0 : 1;
}

async function offerAll(vm: Vm): Promise<number> {
  if (isOld(vm)) {
    vm.err("The watcher is from before 0.17.0 and can't be paused while files are deleted.");
    vm.err('Fix: temper install');
    return 1;
  }
  vm.out('Checking Kaneo for finished cards…');
  const boards = await readBoards(vm);
  if (!boards) {
    vm.err(NOTHING);
    return 1;
  }
  const { leftovers, kept, notes } = await survey(vm, boards);
  const offered: Offered[] = [];
  for (const leftover of leftovers) {
    const { reason, found } = await look(vm, leftover, boards);
    if (vm.signal.aborted) throw new Cancelled();
    if (!found) continue;
    if ('offer' in found) offered.push({ ...leftover, offer: found.offer });
    else {
      const but = reason && `${reason}, but `;
      kept.push(...found.keep.map(({ what, see }) => ({ name: leftover.name, what: `${but}${what}`, see })));
    }
  }
  if (offered.length) printOffered(vm, offered);
  printKept(vm, kept);
  vm.out('');
  for (const note of notes) vm.out(note);
  if (notes.length) vm.out('');
  if (!offered.length) {
    vm.out('Nothing to delete.');
    return 0;
  }
  if (!vm.term.isTTY) {
    vm.out('Run temper prune in a terminal to delete these.');
    return 0;
  }
  if (!(await vm.term.confirm(`Delete ${amount(offered, 'free')}?`))) {
    vm.out(NOTHING);
    return 0;
  }
  return deleteAll(vm, offered);
}

export const prune: Command = {
  name: 'prune',
  summary: 'Delete what finished cards and unlinked repos left on this VM.',
  help: `Usage: temper prune

Delete what finished cards and unlinked repos left on this VM.

It lists what can go, with sizes, and asks first. That is the code files and
Docker containers of cards that are Done or deleted in Kaneo, and temper's
copies of repos that are no longer linked. Work that GitHub doesn't have is
kept and named. The repo being built in is left alone, and no new card starts
until prune ends.`,
  async run(args, vm) {
    parseArgs({ args, options: {} });
    return locked(vm, 'prune', (own) => whileIdle(own, 'prune', { now: false, besideCard: true }, () => offerAll(own)));
  },
};
