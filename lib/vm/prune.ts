// Deletes what finished cards and unlinked repos left here. What is kept may exist nowhere else, so whatever can't be told
// for certain is kept, and each thing is looked at again right before it goes.
import { existsSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createBoard, githubOf, githubRepoOf } from '../board.ts';
import type { Card } from '../board.ts';
import { composeProjectFor } from '../docker-cleanup.ts';
import { createClient } from '../kaneo.ts';
import type { Client, KaneoError } from '../kaneo.ts';
import { isRepo, shareDir, statePaths, trashDir } from '../paths.ts';
import { prStore } from '../prs.ts';
import { safeGit } from '../safe-git.ts';
import { boardValue } from '../temper-md.ts';
import type { CardState } from '../watch/types.ts';
import { COLUMN, LABEL } from '../workflow.ts';
import { kaneoCheck, oneLine, printChecks, repoOf, sameName } from './checks.ts';
import type { LinkedProject } from './checks.ts';
import type { Vm } from './context.ts';
import { currentCard } from './control.ts';
import { whileIdle } from './drain.ts';
import { deleteAt, isThere, measure, pathProblem, reasonOf, shown, sizeText } from './files.ts';
import type { Tally } from './files.ts';
import {
  allWorkIn,
  branchesOf,
  composeProjects,
  copies,
  distrust,
  entryOf,
  foundText,
  github,
  mirrorWork,
  removeProjects,
  seeText,
  strayFolders,
  temperMdIn,
  tipOf,
  workIn,
  worktreesOf,
} from './leftovers.ts';
import type { Copy, Found, Work, Worktree } from './leftovers.ts';
import { locked } from './lock.ts';
import type { Command } from './main.ts';
import { serviceState } from './service.ts';
import { Cancelled } from './terminal.ts';
import {
  approve,
  asBefore,
  emptyTrash,
  isElsewhere,
  moveAside,
  placeOf,
  putBack,
  strangersIn,
  trashOf,
} from './trash.ts';
import type { Trash } from './trash.ts';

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

// `size` is null when nothing is known of it, and not sure when it is the least. `left` names what is still there.
type Offer = {
  reason: string;
  size: number | null;
  isSure: boolean;
  remove: (tally: Tally) => void | Promise<void>;
  left: () => string[];
};
type Keep = Found & { see?: string };
// `unread` is why Kaneo doesn't say, and null is for what isn't finished.
type Finding = { offer: Offer } | { keep: Keep[] } | { unread: string } | null;
type Verdict = { reason: string } | { unread: string } | null;
// `reason` starts a line on what is kept, as in `Done, but …`.
type Look = { reason: string; found: Finding };
type Leftover = { name: string; what: string; look: (boards: Board[]) => Promise<Look> };

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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

// What its branch and its folder say, which can differ: a card session can check out any branch.
function ticketsOf({ branch, path: at }: Worktree, boards: Board[]) {
  const ofBranch = branch ? ticketOfBranch(branch, boards) : null;
  const ofFolder = ticketIn(path.basename(at), boards);
  return { ofBranch, ofFolder, all: [ofBranch, ofFolder].filter((ticket) => ticket !== null) };
}

const isSameRepo = (a: string, b: string) => sameName(a.replace(/\.git$/i, ''), b.replace(/\.git$/i, ''));
const boardsOf = (boards: Board[], repo: string) => boards.filter((b) => b.repo && isSameRepo(b.repo, repo));

// Of each reading of the boards: the repos here that none of them names, though that doesn't show them to be unlinked, and
// why not.
const notShown = new WeakMap<Board[], Map<string, string>>();

// Why the card counts as finished. `among` are the boards it can be on: its repo's, or all of them when only its ticket is
// known, since two boards can share a key.
function finished(ticket: string, among: Board[], boards: Board[]): Verdict {
  let isDone = false;
  const its = among.filter((b) => numberOn(b, ticket) !== null);
  for (const board of its) {
    const number = numberOn(board, ticket)!;
    if (!board.cards) return { unread: board.problem };
    if (board.elsewhere.has(number)) return null;
    const card = board.cards.get(number);
    if (!card) continue;
    // One that is still labelled has a landing that the watcher has to finish.
    if (card.column !== COLUMN.done || card.labels.includes(LABEL.readyToLand)) return null;
    isDone = true;
  }
  if (isDone) return { reason: 'Done' };
  const unread = boards.find((b) => !b.cards);
  if (unread) return { unread: unread.problem };
  if (its.length) return { reason: 'deleted in Kaneo' };
  // It can be on a board that the bot can't see.
  return notShown.get(boards)?.size ? null : { reason: 'not in a linked Kaneo project' };
}

// The same of several cards, which count as finished only together.
function allFinished(tickets: string[], boards: Board[]): Verdict {
  const verdicts = tickets.map((ticket) => finished(ticket, boards, boards));
  const open = verdicts.find((verdict) => !verdict || 'unread' in verdict);
  return open === undefined ? verdicts[0] : open;
}

const isFinished = (verdict: Verdict) => verdict !== null && 'reason' in verdict;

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

// Why a repo that no linked project names may be linked all the same, or null. Kaneo answers alike for a project that is
// gone and for one that the bot isn't let into.
async function maybeLinked(vm: Vm, boards: Board[], client: Client, copy: Copy): Promise<string | null> {
  if (!isThere(copy.mirror)) return null;
  const { branch, why } = await nameNow(vm, boards, copy.repo);
  if (!branch) return `its board can't be told: ${why}`;
  try {
    const board = boardValue(temperMdIn(copy, branch) ?? '');
    if (!board) return null;
    const id = /^kaneo project (\S+)/.exec(board)?.[1];
    if (!id) throw new Error('.claude/temper.md names none that temper knows');
    const { description } = await client.request('GET', `/project/${encodeURIComponent(id)}`);
    const line = githubOf(description);
    return line && isSameRepo(githubRepoOf(line) ?? line, copy.repo) ? 'its board still names it' : null;
  } catch (err) {
    if (vm.signal.aborted) throw new Cancelled();
    if ([403, 404].includes((err as KaneoError).status)) {
      const invite = 'run /temper:setup in that repo to invite it';
      return `AI Snr Dev can't see its board: ${invite}, or, if the board was deleted, remove its Board: line`;
    }
    return `its board can't be read: ${reasonOf(err)}`;
  }
}

// Every linked project with its cards, or null, which is said here, when not all projects could be listed.
async function readBoards(vm: Vm): Promise<Board[] | null> {
  const boards: Board[] = [];
  const fetch: typeof vm.fetch = (input, init) =>
    vm.fetch(input, { ...init, signal: AbortSignal.any([vm.signal, ...(init?.signal ? [init.signal] : [])]) });
  const check = await kaneoCheck(vm, undefined, async (session, projects) => {
    const client = createClient({ ...session, fetch, sleep: vm.sleep });
    for (const project of projects) {
      if (vm.signal.aborted) throw new Cancelled();
      boards.push(await readBoard(client, project));
    }
    const unsure = new Map<string, string>();
    for (const copy of copies(vm.home).filter(({ repo }) => !boardsOf(boards, repo).length)) {
      const reason = await maybeLinked(vm, boards, client, copy);
      if (reason) unsure.set(copy.repo, reason);
    }
    notShown.set(boards, unsure);
  });
  if (vm.signal.aborted) throw new Cancelled();
  if (!check.projects) {
    printChecks(vm, [check]);
    return null;
  }
  if (!check.bot?.isMember) {
    vm.err(`${check.bot?.name} is in no workspace, so Kaneo can't say which repos are linked.`);
    return null;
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

// What the watcher writes for a card in its state folder is named by its ticket, or by the id of one of its sessions.
const TICKET_FILE = /^(.+-\d+)\.((story\.)?json(\.corrupt|\.\d+\.tmp)?|install\.(pid|stderr\.log))$/;
const RUNNING = '.pid';

type CardFile = { ticket: string | null; file: string };

function sessionsIn(file: string): string[] {
  try {
    const { sessions } = JSON.parse(readFileSync(file, 'utf8')) as Partial<CardState>;
    return Array.isArray(sessions) ? sessions : [];
  } catch {
    return [];
  }
}

function ticketsBySession(cards: string, names: string[]): Map<string, string> {
  const owned = names.flatMap((name) => {
    const ticket = TICKET_FILE.exec(name)?.[1];
    return ticket && name === `${ticket}.json` ? [{ ticket, sessions: sessionsIn(path.join(cards, name)) }] : [];
  });
  return new Map(owned.flatMap(({ ticket, sessions }) => sessions.map((id) => [id, ticket] as const)));
}

// The files of sessions come first: a deletion that is cut off leaves the file that says whose the rest are. `ticket` is
// null for a session that no card's file names.
function cardFiles(vm: Vm): CardFile[] {
  const { state, cards } = statePaths(vm.home);
  if (!existsSync(cards)) return [];
  const problem = pathProblem(state, cards);
  if (problem) throw new Error(problem);
  const names = readdirSync(cards);
  const owners = ticketsBySession(cards, names);
  const ofCards: CardFile[] = [];
  const ofSessions: CardFile[] = [];
  for (const name of names) {
    const file = path.join(cards, name);
    const ticket = TICKET_FILE.exec(name)?.[1];
    if (ticket) ofCards.push({ ticket, file });
    else ofSessions.push({ ticket: owners.get(name.split('.')[0]) ?? null, file });
  }
  return [...ofSessions, ...ofCards];
}

const filesOf = (files: CardFile[], ticket: string) => files.filter((f) => f.ticket === ticket);

// A pid file outlives its role or install only when the watcher was killed: the next one ends what is left and deletes it.
// One of a session that no card's file names may be any card's.
const mayStillRun = (files: CardFile[], ticket: string) =>
  files.some((f) => f.file.endsWith(RUNNING) && (f.ticket === ticket || f.ticket === null));

async function deleteCardFiles(vm: Vm, files: { file: string }[], tally: Tally) {
  const { state, cards } = statePaths(vm.home);
  const problem = pathProblem(state, cards);
  if (problem) throw new Error(problem);
  for (const { file } of files) await deleteAt(vm, file, tally);
}

// What is left of these, for a deletion that failed partway.
function filesLeft(vm: Vm, files: { file: string }[]): string[] {
  const left = files.filter(({ file }) => isThere(file)).length;
  return left ? [`${left} files in ${shown(vm, statePaths(vm.home).cards)}`] : [];
}

function total(files: string[]): Pick<Offer, 'size' | 'isSure'> {
  const sizes = files.map(measure);
  return { size: sizes.reduce((sum, { bytes }) => sum + bytes, 0), isSure: sizes.every(({ isSure }) => isSure) };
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
    worktrees: worktrees.filter((w) => ticketsOf(w, linked).all.includes(ticket)),
  };
}

// Why a worktree may be another card's too, or null.
function mixedUp(tree: Worktree, linked: Board[], ticket: string): string | null {
  const { ofBranch, ofFolder } = ticketsOf(tree, linked);
  if (!ofBranch || !ofFolder || ofBranch === ofFolder) return null;
  return ofBranch === ticket
    ? `its branch is checked out in ${ofFolder}'s folder`
    : `its folder has ${ofBranch}'s branch checked out`;
}

// "has x" becomes "it has x".
const said = (what: string) => what.replace(/^(has|holds|is|was) /, 'it $1 ');

// Something that is kept after all, though it was to be deleted.
class Kept extends Error {}

// Judges what was just moved to the trash for the last time, and moves it back when it has to stay.
async function approved(vm: Vm, trash: Trash, judge: () => Promise<Keep[]>): Promise<Trash> {
  let found: Found | undefined;
  try {
    [found] = await judge();
  } catch (err) {
    found = { what: `it can't be looked at: ${reasonOf(err)}` };
  }
  // Nothing may come between the judge and this.
  if (!found && !vm.signal.aborted) return approve(trash);
  const before = asBefore(trash);
  const stays = putBack(vm.home, trash);
  if (vm.signal.aborted && !stays) throw new Cancelled();
  const place = stays ? `. ${stays.replace(/^i/, 'I')}, so it is in ${shown(vm, trash.dir)}` : '';
  const { what, at } = found ?? { what: 'was stopped' };
  const now = stays ? { what, at } : { what: before(what), at: at && before(at) };
  throw new Kept(`${said(foundText(vm, now))} now${place}`);
}

// Takes git's entries and the branches of a card whose folders were judged in the trash. Somebody can have made a new
// worktree at an old path by then: git's entry is that one's, and so is the branch it is on.
function forgetCard(copy: Copy, worktrees: Worktree[], tips: Map<string, string>, trash: Trash) {
  const isNew = (tree: Worktree) => isThere(path.join(tree.path, '.git'));
  worktrees.forEach((tree, n) => {
    if (isNew(tree)) return;
    const entry = entryOf(copy, tree);
    renameSync(entry, path.join(trash.dir, `entry-${n}`));
    try {
      rmdirSync(path.dirname(entry));
    } catch {
      /* it has others */
    }
  });
  const inUse = worktreesOf(copy).filter(isNew);
  for (const [branch, tip] of tips) {
    if (inUse.some((tree) => tree.branch === branch)) continue;
    if (tipOf(copy.clone, branch) !== tip) throw new Error(`${branch} has moved`);
    safeGit(copy.clone, ['branch', '-q', '-D', '--', branch]);
  }
}

const onOtherDisk = (vm: Vm, files: string[]): Keep | null =>
  files.some((file) => isThere(file) && isElsewhere(vm.home, file))
    ? { what: `is on another disk than ${shown(vm, trashDir(vm.home))}, so temper prune can't delete it` }
    : null;

const toKeep = (work: Work[]): Keep[] => work.map(({ what, at, see }) => ({ what, at, see }));

async function lookAtCard(vm: Vm, boards: Board[], copy: Copy, ticket: string): Promise<Look> {
  const linked = boardsOf(boards, copy.repo);
  const verdict = linked.some((b) => numberOn(b, ticket) !== null) ? finished(ticket, linked, boards) : null;
  if (!verdict || 'unread' in verdict) return { reason: '', found: verdict };
  const { reason } = verdict;
  const keep = (...kept: Keep[]) => ({ reason, found: { keep: kept } });
  const files = cardFiles(vm);
  if (mayStillRun(files, ticket)) return keep({ what: 'one of its roles or its install may still run' });
  const url = followedPr(vm, ticket, linked);
  if (url) return keep({ what: 'temper still follows its pull request', see: url });
  const problem = distrust(vm.home, copy);
  if (problem) return keep({ what: `its clone can't be looked at: ${problem}` });
  const { branches, worktrees } = cardWork(copy, ticket, linked);
  const [main] = worktreesOf(copy);
  if (main.branch && branches.includes(main.branch)) return keep({ what: 'the clone itself is on its branch' });
  const mixed = worktrees.map((tree) => mixedUp(tree, linked, ticket)).find(Boolean);
  if (mixed) return keep({ what: mixed });
  const tips = new Map(branches.map((branch) => [branch, tipOf(copy.clone, branch)]));
  const work = await workIn(vm, copy, tips, worktrees);
  if (work.length) return keep(...toKeep(work));
  const apart = onOtherDisk(
    vm,
    worktrees.flatMap((tree) => [tree.at, entryOf(copy, tree)]),
  );
  if (apart) return keep(apart);
  // The files are named by the ticket alone, which another board's card can have too.
  const own = isFinished(finished(ticket, boards, boards)) ? filesOf(files, ticket) : [];
  let trash: Trash | null = null;
  const offer: Offer = {
    reason,
    ...total([...worktrees.map((w) => w.at), ...own.map((f) => f.file)]),
    remove: async (tally) => {
      const from = worktrees.map((tree) => tree.at).filter(isThere);
      const moved = moveAside(vm.home, { name: ticket, what: 'code files', from });
      const trees = worktrees.map((tree) => ({ ...tree, at: placeOf(moved, tree.at) }));
      trash = await approved(vm, moved, async () => toKeep(await workIn(vm, copy, tips, trees)));
      tally.things += 1;
      forgetCard(copy, trees, tips, trash);
      await deleteCardFiles(vm, own, tally);
      await emptyTrash(vm, trash, tally);
    },
    left: () => [
      ...trashLeft(vm, trash),
      ...branchesOf(copy).filter((branch) => tips.has(branch)),
      ...filesLeft(vm, own),
    ],
  };
  return { reason, found: { offer } };
}

const trashLeft = (vm: Vm, trash: Trash | null) => (trash && isThere(trash.dir) ? [shown(vm, trash.dir)] : []);

// What GitHub calls a repo and its default branch now, or null and why. Asked once for each reading of the boards.
type Name = { name: string | null; branch: string | null; why: string };
const names = new WeakMap<Board[], Map<string, Name>>();
async function nameNow(vm: Vm, boards: Board[], repo: string): Promise<Name> {
  const known = names.get(boards) ?? new Map<string, Name>();
  names.set(boards, known);
  const before = known.get(repo.toLowerCase());
  if (before) return before;
  const { answer, why } = await github(vm, repo);
  const found = answer ? repoOf(answer) : {};
  const name = found.full_name ?? null;
  const now = { name, branch: found.default_branch ?? null, why: why || 'GitHub gave no name for it' };
  known.set(repo.toLowerCase(), now);
  return now;
}

// Why the repo must stay: GitHub may not have it any more, or it is a linked one under another name. Null when neither.
async function repoProblem(vm: Vm, boards: Board[], repo: string): Promise<string | null> {
  const { name, why } = await nameNow(vm, boards, repo);
  if (!name) return why.includes(repo) ? why : `temper can't ask GitHub about it: ${why}`;
  if (boardsOf(boards, name).length) return `it is now ${name} on GitHub, which is linked`;
  for (const linked of new Set(boards.flatMap((b) => b.repo ?? []))) {
    const its = await nameNow(vm, boards, linked);
    if (!its.name) return `temper can't tell whether it is ${linked} under another name: ${its.why}`;
    if (isSameRepo(its.name, name)) return `${linked}, which is linked, is now ${its.name} on GitHub`;
  }
  return null;
}

// What of an unlinked repo's clone and mirror has to stay.
async function repoWork(vm: Vm, copy: Copy): Promise<Keep[]> {
  const work: Work[] = isThere(copy.mirror) ? await mirrorWork(vm, copy) : [];
  if (isThere(copy.clone)) {
    const distrusted = distrust(vm.home, copy);
    if (distrusted) return [{ what: `its clone can't be looked at: ${distrusted}` }];
    work.push(...(await allWorkIn(vm, copy)));
  }
  const named = ({ branch, what }: Work) =>
    branch || !/^(has|holds|is) /.test(what) ? `${branch ?? ''} ${what}`.trim() : said(what);
  return work.map((w) => ({ what: named(w), at: w.at, see: w.see }));
}

async function lookAtRepo(vm: Vm, boards: Board[], copy: Copy, name: string, what: string): Promise<Look> {
  const { repo, clone, mirror } = copy;
  if (boardsOf(boards, repo).length) return { reason: '', found: null };
  const reason = 'repo unlinked';
  const keep = (...kept: Keep[]) => ({ reason, found: { keep: kept } });
  const unclear = boards.find((b) => !b.repo);
  if (unclear) return keep({ what: `the GitHub: line of the Kaneo project ${unclear.name} can't be read` });
  const there = [clone, mirror].filter(isThere);
  const misplaced = there.map((dir) => pathProblem(shareDir(vm.home), dir)).find(Boolean);
  if (misplaced) return keep({ what: misplaced });
  const problem = await repoProblem(vm, boards, repo);
  if (problem) return keep({ what: problem });
  const unsure = notShown.get(boards)?.get(repo);
  if (unsure) return { reason: '', found: { keep: [{ what: unsure }] } };
  const work = await repoWork(vm, copy);
  if (work.length) return keep(...work);
  const apart = onOtherDisk(vm, there);
  if (apart) return keep(apart);
  let trash: Trash | null = null;
  const offer: Offer = {
    reason,
    ...total(there),
    remove: async (tally) => {
      const was = isThere(clone) ? realpathSync(clone) : undefined;
      const moved = moveAside(vm.home, { name, what, from: there });
      const copyNow = { repo, clone: placeOf(moved, clone), mirror: placeOf(moved, mirror), was };
      trash = await approved(vm, moved, () => repoWork(vm, copyNow));
      tally.things += 1;
      await emptyTrash(vm, trash, tally);
    },
    left: () => trashLeft(vm, trash),
  };
  return { reason, found: { offer } };
}

// What an earlier run judged and couldn't delete whole.
function lookAtTrash(vm: Vm, trash: Trash): Look {
  const reason = 'left by an earlier prune';
  const remove = (tally: Tally) => emptyTrash(vm, trash, tally);
  return { reason, found: { offer: { reason, ...total([trash.dir]), remove, left: () => trashLeft(vm, trash) } } };
}

// A Docker project's name doesn't say its ticket for certain, since compose takes fewer characters than a key. So it is
// matched by the name that each known card gives: those on the boards, and those with files here. For a card that is gone
// from Kaneo only one board's key may fit. None when it can't be told.
function ticketsOfProject(project: string, boards: Board[], withFiles: string[]): string[] {
  const onBoards = boards.flatMap((b) =>
    [...(b.cards?.keys() ?? [])].map((number) => `${b.key}-${number}`.toUpperCase()),
  );
  const isIts = (ticket: string) => ['card', 'land'].some((what) => composeProjectFor(ticket, what) === project);
  const known = [...new Set([...onBoards, ...withFiles])].filter(isIts);
  if (known.length) return known;
  const number = /-(\d+)-(card|land)$/.exec(project)?.[1];
  const fitting = [...new Set(boards.map((b) => `${b.key}-${number}`.toUpperCase()))].filter(isIts);
  return fitting.length === 1 ? fitting : [];
}

async function lookAtDocker(vm: Vm, boards: Board[], tickets: string[], projects: string[]): Promise<Look> {
  const now = await atWorkNow(vm, boards);
  const files = cardFiles(vm);
  const isBusy = (ticket: string) => ticket === now?.ticket || mayStillRun(files, ticket);
  const verdict = tickets.some(isBusy) ? null : allFinished(tickets, boards);
  if (!verdict || 'unread' in verdict) return { reason: '', found: verdict };
  let still = projects;
  const remove = async (tally: Tally) => {
    const { gone, left } = await removeProjects(vm, projects);
    still = left;
    if (!left.length) return;
    tally.things += gone;
    throw new Error('Docker still has some of them');
  };
  const { reason } = verdict;
  return { reason, found: { offer: { reason, size: null, isSure: false, remove, left: () => still } } };
}

async function lookAtFiles(vm: Vm, boards: Board[], tickets: string[]): Promise<Look> {
  const now = await atWorkNow(vm, boards);
  const all = cardFiles(vm);
  const reasons = new Map<string, string>();
  let unread: Finding = null;
  for (const ticket of tickets) {
    if (ticket === now?.ticket || mayStillRun(all, ticket) || !filesOf(all, ticket).length) continue;
    const verdict = finished(ticket, boards, boards);
    if (verdict && 'unread' in verdict) unread = verdict;
    else if (verdict) reasons.set(ticket, verdict.reason);
  }
  if (!reasons.size) return { reason: '', found: unread };
  const files = [...reasons.keys()].flatMap((ticket) => filesOf(all, ticket));
  const reason = reasons.size === 1 ? [...reasons.values()][0] : 'finished';
  const offer: Offer = {
    reason,
    ...total(files.map((f) => f.file)),
    remove: (tally) => deleteCardFiles(vm, files, tally),
    left: () => filesLeft(vm, files),
  };
  return { reason, found: { offer } };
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
  for (const tree of worktrees.filter((w) => !ticketsOf(w, linked).all.length)) {
    kept.push({ name: path.basename(tree.path), what: `belongs to no card of a board linked to ${copy.repo}` });
  }
  const tickets = [
    ...worktrees.flatMap((w) => ticketsOf(w, linked).all),
    ...branchesOf(copy).map((b) => ticketOfBranch(b, linked)),
  ];
  return [...new Set(tickets)].filter((ticket) => ticket !== null);
}

const byNumber = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

// Everything that may be left over. What isn't looked into is named in the notes. `stuck` says of each folder that an
// earlier prune moved and didn't judge why it can't go back.
async function survey(vm: Vm, boards: Board[], stuck: Map<string, string>): Promise<Survey> {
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
      const shownAs = isShared ? copy.repo : name;
      const find = guarded(copy, (fresh) => lookAtRepo(vm, fresh, copy, shownAs, what));
      repos.push({ name: shownAs, what, look: find });
      continue;
    }
    if (linked.some((b) => !b.cards) || !isThere(copy.clone)) continue;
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
        if (ticket && !isFinished(finished(ticket, linked, boards))) continue;
        result.kept.push({ name, what: `is a folder in ${copy.repo} that git doesn't know` });
      }
    } catch (err) {
      result.notes.push(`${copy.repo}: its clone wasn't looked at, as ${reasonOf(err)}.`);
      closed.push(...linked);
    }
  }

  const isClosed = (ticket: string) => (now && !now.repos) || closed.some((b) => numberOn(b, ticket) !== null);
  const files = cardFiles(vm);
  const alone = new Set(files.flatMap((f) => f.ticket ?? []));
  const tickets = [...alone].filter(
    (ticket) =>
      !seen.includes(ticket) &&
      !isClosed(ticket) &&
      ticket !== now?.ticket &&
      !mayStillRun(files, ticket) &&
      isFinished(finished(ticket, boards, boards)),
  );
  const projects = new Map<string, { its: string[]; names: string[] }>();
  for (const project of await composeProjects(vm)) {
    const its = ticketsOfProject(project, boards, [...alone]);
    const name = its.join(', ');
    if (name) projects.set(name, { its, names: [...(projects.get(name)?.names ?? []), project] });
  }
  for (const [name, { its, names }] of [...projects].toSorted(([a], [b]) => byNumber(a, b))) {
    result.leftovers.push({ name, what: 'Docker containers', look: (fresh) => lookAtDocker(vm, fresh, its, names) });
  }
  if (tickets.length) {
    const name = tickets.length === 1 ? tickets[0] : `${tickets.length} cards`;
    result.leftovers.push({ name, what: 'logs and settings', look: (fresh) => lookAtFiles(vm, fresh, tickets) });
  }
  result.leftovers.push(...repos);
  for (const trash of trashOf(vm.home)) {
    const [name, what] = [trash.name, trash.what].map(oneLine);
    if (trash.isJudged) result.leftovers.push({ name, what, look: async () => lookAtTrash(vm, trash) });
    else {
      const where = shown(vm, trash.dir);
      const why = stuck.get(trash.dir);
      result.kept.push({ name, what: `was moved to ${where} by a prune that was cut off, and ${why}` });
    }
  }
  for (const file of strangersIn(vm.home)) {
    result.kept.push({ name: path.basename(file), what: `isn't a folder that temper made: ${shown(vm, file)}` });
  }
  return result;
}

type Offered = Leftover & { offer: Offer };

function printOffered(vm: Vm, offered: Offered[]) {
  const rows = offered.map(({ name, what, offer }) => [
    name,
    offer.reason,
    what,
    offer.size || offer.isSure ? sizeText(offer.size ?? 0) : 'size unknown',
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
    if (see) vm.out(`  ${' '.repeat(width)}   ${seeText({ what, see })}`);
  }
}

const items = (n: number) => `${n} item${n === 1 ? '' : 's'}`;

function amount(offered: Offered[], freed: string) {
  const size = offered.reduce((sum, { offer }) => sum + (offer.size ?? 0), 0);
  if (!size) return items(offered.length);
  const least = offered.every(({ offer }) => offer.isSure) ? '' : 'at least ';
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
  let partly = 0;
  let bytes = 0;
  try {
    for (const leftover of offered) {
      const { name, what } = leftover;
      const { found } = await look(vm, leftover, boards);
      if (vm.signal.aborted) throw new Cancelled();
      if (!found || !('offer' in found)) {
        vm.err(`${name} was kept: ${oneLine(whyKept(vm, found))}.`);
        continue;
      }
      const { offer } = found;
      const tally: Tally = { things: 0, bytes: 0 };
      try {
        await offer.remove(tally);
        deleted.push({ ...leftover, offer });
      } catch (err) {
        if (err instanceof Cancelled) throw err;
        if (err instanceof Kept) {
          vm.err(`${name} was kept: ${oneLine(err.message)}.`);
          continue;
        }
        const its = `${name}'s ${what.replace(/^its /, '')}`;
        const why = oneLine(reasonOf(err));
        if (!tally.things) {
          vm.err(`${its} couldn't be deleted: ${why}.`);
          continue;
        }
        partly += 1;
        bytes += tally.bytes;
        const left = oneLine(offer.left().join(', '));
        vm.err(`${its} ${/(clone|mirror)$/.test(its) ? 'was' : 'were'} only partly deleted: ${why}. Left: ${left}.`);
      }
      if (vm.signal.aborted) throw new Cancelled();
    }
  } finally {
    // After Ctrl-C too.
    if (deleted.length) vm.out(`Deleted ${amount(deleted, 'freed')}.`);
    if (partly) {
      const which = `${items(partly)} ${partly === 1 ? 'was' : 'were'} partly deleted`;
      const it = partly === 1 ? 'it' : 'them';
      vm.out(`${which}, which freed ${sizeText(bytes)}. Run temper prune again to finish ${it}.`);
    }
    if (!deleted.length && !partly) vm.out(NOTHING);
  }
  return deleted.length === offered.length ? 0 : 1;
}

function whyKept(vm: Vm, found: Exclude<Finding, { offer: Offer }>): string {
  if (!found) return "it isn't finished any more";
  if ('unread' in found) return `Kaneo couldn't be read (${found.unread})`;
  return `${said(foundText(vm, found.keep[0]))} now`;
}

async function offerAll(vm: Vm): Promise<number> {
  vm.out('Checking Kaneo for finished cards…');
  const boards = await readBoards(vm);
  if (!boards) {
    vm.err(NOTHING);
    return 1;
  }
  // One that was cut off before it had judged what it moved: that is judged with the rest now.
  const stuck = new Map<string, string>();
  for (const trash of trashOf(vm.home).filter(({ isJudged }) => !isJudged)) {
    const why = putBack(vm.home, trash);
    if (why) stuck.set(trash.dir, why);
  }
  const { leftovers, kept, notes } = await survey(vm, boards, stuck);
  const offered: Offered[] = [];
  for (const leftover of leftovers) {
    const { reason, found } = await look(vm, leftover, boards);
    if (vm.signal.aborted) throw new Cancelled();
    if (!found || 'unread' in found) continue;
    if ('offer' in found) offered.push({ ...leftover, offer: found.offer });
    else {
      const but = reason && `${reason}, but `;
      const named = found.keep.map((k) => ({ name: leftover.name, what: `${but}${foundText(vm, k)}`, see: k.see }));
      kept.push(...named);
    }
  }
  if (offered.length) printOffered(vm, offered);
  printKept(vm, kept);
  vm.out('');
  for (const note of notes) vm.out(note);
  if (notes.length) vm.out('');
  // A board that can't be read can hold finished cards that nothing is said of.
  const unread = boards.some((b) => !b.cards) ? 1 : 0;
  if (!offered.length) {
    vm.out(unread ? 'Nothing to delete in what could be read.' : 'Nothing to delete.');
    return unread;
  }
  if (!vm.term.isTTY) {
    vm.out('Run temper prune in a terminal to delete these.');
    return unread;
  }
  if (!(await vm.term.confirm(`Delete ${amount(offered, 'free')}?`))) {
    vm.out(NOTHING);
    return unread;
  }
  return (await deleteAll(vm, offered)) || unread;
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
