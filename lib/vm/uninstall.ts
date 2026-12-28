// Takes temper off this VM: the service and the watcher's keys always, its files only after a Yes. What it finds can be
// half of an install, so no step counts on another one's files.
import { existsSync, lstatSync, readdirSync, readlinkSync, realpathSync, rmSync, rmdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { botFilePath, keyFilePath } from '../keyfile.ts';
import { shareDir, statePaths } from '../paths.ts';
import { reapLeftover } from '../session.ts';
import { PLUGINS, TOKENS_URL, deleteWatcherKeys, oneLine, storedToken } from './checks.ts';
import type { Vm } from './context.ts';
import { currentCard } from './control.ts';
import { isLink, realOf } from './disk.ts';
import { finishing } from './finishing.ts';
import { deleteMost, entries, isThere, measure, mountIn, pathProblem, reasonOf, shown, sizeText } from './files.ts';
import type { Tally } from './files.ts';
import { composeProjects, copies, foundText, hasIgnored, removeProjects, seeText, workOnlyHere } from './leftovers.ts';
import type { Work } from './leftovers.ts';
import { CommandRunning, NoLock, commandByProcess, lockFiles, lockHolder, locked, runningText } from './lock.ts';
import type { Command } from './main.ts';
import { limited, locate } from './programs.ts';
import {
  activityNow,
  otherCopy,
  removeUnit,
  stateOf,
  strayWatcher,
  switchService,
  timerPath,
  unitPath,
  updateUnitPath,
  removeTimer,
} from './service.ts';
import { atWork } from './show-stop.ts';
import { Cancelled } from './terminal.ts';

const REMOVE_TEMPER = 'To remove temper itself: npm uninstall -g @gatebolt/temper';
const AGAIN = 'Run temper uninstall again to delete the rest.';

type Size = { bytes: number; isSure: boolean };
type Row = { what: string; size: Size; where: string };
// Something to delete, with its lines in the question. `remove` gives why for each thing in it that stays.
type Part = { name: string; rows: Row[]; remove: (tally: Tally) => Promise<string[]> };
// `notes` are said with the question, and `stays` are what a Yes doesn't delete.
type Survey = { parts: Part[]; work: string[]; notes: string[]; stays: string[] };

const UNKNOWN: Size = { bytes: 0, isSure: false };

const isFolder = (file: string) => lstatSync(file, { throwIfNoEntry: false })?.isDirectory() ?? false;

function mountedIn(dir: string): string | null {
  try {
    return mountIn(dir);
  } catch {
    // A folder that can't be read: deleting it fails, and says so.
    return null;
  }
}

// The notes and parts for one file or folder of temper's. `rows` are for what is no link: of one, only the link goes.
function addPart(vm: Vm, found: Survey, file: string, rows: () => Row[], remove: Part['remove']) {
  const name = shown(vm, file);
  if (isLink(file)) {
    const to = realOf(file) ?? readlinkSync(file);
    found.notes.push(`${name} is a link: it goes, and ${shown(vm, to)} stays`);
    found.parts.push({ name, rows: [], remove });
    return;
  }
  const mounted = isFolder(file) ? mountedIn(file) : null;
  if (mounted) found.stays.push(`${name} stays: ${shown(vm, mounted)} is on another disk`);
  else found.parts.push({ name, rows: rows(), remove });
}

function stateRows(vm: Vm, state: string): Row[] {
  if (!isFolder(state)) {
    return [{ what: 'a file in the place of its state folder', size: measure(state), where: shown(vm, state) }];
  }
  const transcripts = path.join(state, 'transcripts');
  const kept = measure(transcripts);
  const all = measure(state);
  const rows = [
    {
      what: 'its state and logs',
      size: { bytes: all.bytes - kept.bytes, isSure: all.isSure },
      where: shown(vm, state),
    },
  ];
  // Each lies in a folder for its card.
  const files = entries(transcripts).flatMap((ticket) => entries(path.join(transcripts, ticket)));
  const count = files.filter((name) => name.endsWith('.jsonl')).length;
  if (count) {
    const what = `${count} transcript${count === 1 ? '' : 's'} of card sessions`;
    rows.push({ what, size: kept, where: shown(vm, transcripts) });
  }
  return rows;
}

// The folder goes last of all, with the lock in it.
async function removeState(vm: Vm, state: string, tally: Tally): Promise<string[]> {
  const own = lockFiles(vm.home);
  const problems = isFolder(state) ? await deleteMost(vm, state, tally, own) : [];
  if (problems.length) return problems;
  for (const file of own.filter(existsSync)) rmSync(file);
  if (!isFolder(state)) return deleteMost(vm, state, tally);
  // From here another command can have the lock: nothing that is in the folder now is this one's to delete.
  try {
    if (isThere(state)) rmdirSync(state);
    return [];
  } catch (err) {
    return [reasonOf(err)];
  }
}

// The files of temper's in ~/.config/temper, which can hold the user's own too.
const CONFIG_FILES = [
  ['kaneo-bot', "AI Snr Dev's sign-in"],
  ['kaneo-bot.tmp', "AI Snr Dev's sign-in, half written"],
  ['watch.json', "the watcher's settings"],
];

const configDir = (home: string) => path.dirname(botFilePath(home));

// Where the bot's sign-in is now, past a link in place of its folder, or null without one.
function keptSignIn(vm: Vm): string | null {
  const file = botFilePath(vm.home);
  const there = existsSync(file) ? file : null;
  const signIn = isLink(configDir(vm.home)) ? realOf(file) : there;
  return signIn && `AI Snr Dev's sign-in stays in ${shown(vm, signIn)}. To delete it: rm ${shown(vm, signIn)}`;
}

function addConfig(vm: Vm, found: Survey) {
  const dir = configDir(vm.home);
  if (isLink(dir)) {
    const signIn = keptSignIn(vm);
    if (signIn) found.notes.push(signIn);
    // Without the link temper would no longer find the user's own key.
    if (existsSync(keyFilePath(vm.home))) {
      const why = 'is a link to a folder with your own Kaneo key';
      if (signIn) found.notes.push(`${shown(vm, dir)} stays: it ${why}`);
      return;
    }
    addPart(
      vm,
      found,
      dir,
      () => [],
      (tally) => deleteMost(vm, dir, tally),
    );
    return;
  }
  const tidy = () => {
    try {
      rmdirSync(dir);
    } catch {
      /* the user's own files are in it */
    }
  };
  for (const [name, what] of CONFIG_FILES) {
    const file = path.join(dir, name);
    if (!isThere(file)) continue;
    const rows = () => [{ what, size: measure(file), where: shown(vm, file) }];
    addPart(vm, found, file, rows, async (tally) => {
      const problems = await deleteMost(vm, file, tally);
      tidy();
      return problems;
    });
  }
}

async function addDocker(vm: Vm, found: Survey) {
  const projects = await composeProjects(vm);
  if (projects.length) {
    const name = projects.join(', ');
    found.parts.push({
      name,
      rows: [{ what: 'Docker containers, networks, volumes and images', size: UNKNOWN, where: name }],
      remove: async (tally) => {
        const { gone, left } = await removeProjects(vm, projects);
        tally.things += gone;
        return left.length ? [`Docker still has ${left.join(', ')}`] : [];
      },
    });
  } else if (locate('docker', vm.env.PATH)) {
    const { status } = await limited(vm).run('docker', ['ps', '-q']);
    if (status !== 0) found.notes.push("Docker gives no answer, so what temper's cards made there may be left.");
  }
}

function workText(vm: Vm, { repo, branch, ...found }: Work & { repo: string }): string {
  const text = oneLine(foundText(vm, found));
  if (branch) return `${repo}: ${branch} ${text}`;
  return /^its /.test(text) ? `${repo}: ${text}` : `${repo} ${text}`;
}

async function workLines(vm: Vm): Promise<string[]> {
  const all = await workOnlyHere(vm);
  if (vm.signal.aborted) throw new Cancelled();
  const block = (head: string, items: Work[], text: (work: (typeof all)[number]) => string) =>
    items.length
      ? [
          `  ⚠ ${head}:`,
          ...(items as typeof all).flatMap((work) => [
            `    ${oneLine(text(work))}`,
            ...(work.see ? [`      ${seeText({ what: work.what, see: work.see })}`] : []),
          ]),
        ]
      : [];
  const sure = all.filter((work) => work.unsure === undefined && !work.isClosed);
  const reasons = [...new Set(all.flatMap((work) => work.unsure ?? []))];
  return [
    ...block(`${sure.length === 1 ? 'This exists' : 'These exist'} only on this VM`, sure, (w) => workText(vm, w)),
    ...block(
      "temper can't look into these, which may hold work that exists only on this VM",
      all.filter((work) => work.isClosed),
      (w) => workText(vm, w),
    ),
    ...reasons.flatMap((why) =>
      block(
        `temper can't tell whether GitHub has these (${oneLine(why)})`,
        all.filter((work) => work.unsure === why),
        ({ repo, branch }) => `${repo}: ${branch ?? 'a commit without a branch'}`,
      ),
    ),
  ];
}

// Everything of temper's here but its service. The state folder comes first, so that it goes last. `hasState` is whether
// it is there for more than this command's own lock.
async function survey(vm: Vm, hasState: boolean): Promise<Survey> {
  const found: Survey = { parts: [], work: [], notes: [], stays: [] };
  const { state } = statePaths(vm.home);
  const share = shareDir(vm.home);
  if (hasState) {
    addPart(
      vm,
      found,
      state,
      () => stateRows(vm, state),
      (tally) => removeState(vm, state, tally),
    );
  }
  if (isThere(share)) {
    const rows = () => [{ what: 'its copies of your repos', size: measure(share), where: shown(vm, share) }];
    addPart(vm, found, share, rows, (tally) => deleteMost(vm, share, tally));
  }
  if (isFolder(share)) {
    const repos = copies(vm.home).filter((copy) => isThere(copy.clone) && hasIgnored(vm, copy));
    const where = repos.map(({ repo }) => repo).join(', ');
    if (where) {
      found.notes.push(`Files that git ignores, as a .env often is, go as well: there are some in ${where}.`);
    }
  }
  if (isFolder(share) || (hasState && isFolder(state))) found.work = await workLines(vm);
  addConfig(vm, found);
  await addDocker(vm, found);
  return found;
}

const table = (rows: Row[]): string[] => {
  const cells = rows.map(({ what, size, where }) => [
    what,
    size.bytes || size.isSure ? sizeText(size.bytes) : 'size unknown',
    where,
  ]);
  const [first, second] = [0, 1].map((n) => Math.max(0, ...cells.map((row) => row[n].length)));
  return cells.map(([what, size, where]) => `  ${what.padEnd(first)}   ${size.padStart(second)}   ${where}`);
};

function printQuestion(vm: Vm, { parts, work, notes, stays }: Survey) {
  vm.out('');
  vm.out("Delete temper's files too?");
  table(parts.flatMap((part) => part.rows)).forEach(vm.out);
  for (const note of [...notes, ...stays]) vm.out(`  ${note}`);
  work.forEach(vm.out);
}

// What the user has to have seen before it goes. Sizes may change.
const factsOf = ({ parts, work, notes, stays }: Survey): string[] => [
  ...parts.flatMap((part) => [part.name, ...part.rows.map(({ what, where }) => `${what} ${where}`)]),
  ...work,
  ...notes,
  ...stays,
];

async function deleteFiles(vm: Vm, { parts, stays }: Survey): Promise<number> {
  const tally: Tally = { things: 0, bytes: 0 };
  let isWhole = !stays.length;
  for (const { name, remove } of parts.toReversed()) {
    const before = tally.things;
    const how = () => (tally.things > before ? 'was only partly deleted' : "couldn't be deleted");
    let problems: string[];
    try {
      problems = await remove(tally);
    } catch (err) {
      if (!vm.signal.aborted) throw err;
      vm.err(`${name} ${how()}: it was stopped.`);
      vm.err(AGAIN);
      return 130;
    }
    const [first, ...more] = problems;
    if (!first) continue;
    isWhole = false;
    const why = oneLine(first);
    const others = more.length ? ` (and ${more.length} more)` : '';
    vm.err(why.startsWith('Docker still') ? `${why}.` : `${name} ${how()}: ${why}${others}.`);
  }
  for (const line of stays) vm.err(`${line}.`);
  const isSure = parts.every((part) => part.rows.every(({ size }) => size.isSure));
  const freed = `freed ${isSure ? '' : 'at least '}${sizeText(tally.bytes)}`;
  if (isWhole) vm.out(`Deleted temper's files and ${freed}.`);
  else {
    vm.out(`That ${freed}.`);
    vm.err(AGAIN);
  }
  return isWhole ? 0 : 1;
}

// Null when the files were kept, else the exit code.
async function askAndDelete(vm: Vm, hasState: boolean): Promise<number | null> {
  if (!vm.term.isTTY) {
    vm.out(
      'The files stay: temper install carries on where it was. To delete them, run temper uninstall in a terminal.',
    );
    return null;
  }
  if (isThere(shareDir(vm.home))) vm.out('Looking for work that exists only on this VM…');
  for (let found = await survey(vm, hasState); ;) {
    printQuestion(vm, found);
    if (!found.parts.length) {
      vm.err('temper can delete none of these.');
      return 1;
    }
    if (!(await vm.term.confirm('  Delete?'))) {
      vm.out(
        'The files stay: temper install carries on where it was. To delete them later, run temper uninstall again.',
      );
      return null;
    }
    const known = factsOf(found);
    found = await survey(vm, hasState);
    if (factsOf(found).every((fact) => known.includes(fact))) {
      return isWatched(vm) ? 1 : deleteFiles(vm, found);
    }
    vm.out('Nothing was deleted yet: there is something new since the question.');
  }
}

async function printClosing(vm: Vm, hadLogin: boolean) {
  const has = (name: string) => locate(name, vm.env.PATH) !== null;
  const [hasGit, hasGh, hasClaude] = ['git', 'gh', 'claude'].map(has);
  const tools = ['Node', ...(hasGit ? ['git'] : []), ...(hasGh ? ['gh'] : []), ...(hasClaude ? ['Claude Code'] : [])];
  vm.out('');
  vm.out(`Left in place: ${tools.join(', ').replace(/, ([^,]+)$/, ' and $1')}.`);
  const held = hasGh ? await storedToken(vm) : null;
  if (held && 'token' in held) {
    // Another kind is gh's own sign-in, which isn't on that page.
    const isMade = held.token.startsWith('github_pat_');
    vm.out(
      isMade
        ? `  gh still holds the GitHub token: gh auth logout, then delete it at ${TOKENS_URL}`
        : '  gh is still signed in to GitHub: gh auth logout',
    );
  } else if (held?.result === 'warning') vm.out('  gh may still be signed in to GitHub: gh auth logout');
  const signIn = keptSignIn(vm);
  if (signIn) vm.out(`  ${signIn}`);
  if (hadLogin) {
    const how = 'change it in Kaneo, or delete the account there if no other VM uses it.';
    vm.out(`  AI Snr Dev's password still works: ${how}`);
  }
  if (hasClaude) {
    const label = "  Claude's plugins: ";
    const pinned = new Set(PLUGINS.filter((p) => p.marketplace.ref !== null).map((p) => p.marketplace.name));
    const commands = [
      ...PLUGINS.map(({ id }) => `claude plugin uninstall ${id}`),
      ...[...pinned].map((name) => `claude plugin marketplace remove ${name}`),
    ];
    commands.forEach((command, n) => vm.out(`${n ? ' '.repeat(label.length) : label}${command}`));
  }
  const projects = path.join(vm.home, '.claude', 'projects');
  if (isThere(projects)) vm.out(`  Claude keeps its own copies of the cards' transcripts, in ${shown(vm, projects)}`);
  if (existsSync(keyFilePath(vm.home))) {
    vm.out(`  Your own Kaneo key, which /temper:project may use here: rm ${shown(vm, keyFilePath(vm.home))}`);
  }
  const linger = await limited(vm).run('loginctl', ['show-user', vm.user, '-p', 'Linger']);
  if (linger.stdout.trim() === 'Linger=yes') {
    vm.out("  The watcher's user stays on after logging out: loginctl disable-linger");
  }
  vm.out(REMOVE_TEMPER);
}

type Found = { hasUnit: boolean; isRunning: boolean; card: ReturnType<typeof currentCard> };

async function removeService(vm: Vm, { hasUnit, isRunning, card }: Found) {
  // Once begun it is finished, also after Ctrl-C.
  const own = finishing(vm);
  const other = otherCopy(vm);
  if (existsSync(timerPath(vm.home)) || existsSync(updateUnitPath(vm.home))) {
    try {
      await removeTimer(own);
      vm.out('Removed the nightly update timer.');
    } catch (err) {
      vm.err(`The nightly update timer could not be removed: ${(err as Error).message}`);
    }
  }
  if (hasUnit) {
    await removeUnit(own);
    vm.out(
      isRunning ? 'Stopped the watcher and removed its service.' : "Removed the watcher's service, which was stopped.",
    );
  } else if (isRunning) {
    await switchService(own, 'stop');
    vm.out('Stopped the watcher, whose service file was gone already.');
  }
  if (other) vm.out(`It ran another copy of temper, which stays: ${other}`);
  if (card) {
    const where =
      card.phase === 'land'
        ? 'stays where it is on its board in Kaneo'
        : 'goes to Blocked in Kaneo with a NEEDS YOU comment';
    vm.out(`${card.ticket} was cut off, and ${where}.`);
  }
  if (vm.signal.aborted) throw new Cancelled();
}

// No later watcher is there to end a card session that a killed one left running, which would go on in the files.
async function endSessions(vm: Vm) {
  const { state, cards } = statePaths(vm.home);
  const unread = (file: string, err: unknown) =>
    vm.err(`A card session may still run: ${shown(vm, file)} can't be read (${reasonOf(err)}).`);
  let names: string[];
  try {
    if (!isFolder(state) || !isThere(cards) || pathProblem(state, cards)) return;
    names = readdirSync(cards).filter((file) => file.endsWith('.pid'));
  } catch (err) {
    unread(cards, err);
    return;
  }
  for (const name of names) {
    const file = path.join(cards, name);
    try {
      const found = await reapLeftover(file);
      if (found?.stopped) vm.out(`Stopped the card session of ${path.basename(name, '.pid')}, which still ran.`);
    } catch (err) {
      unread(file, err);
    }
  }
}

// Whether a watcher runs though the service is gone, which is said: somebody started it by hand. It would lose its key and
// its files while it works.
function isWatched(vm: Vm): boolean {
  const pid = strayWatcher(vm.home);
  if (!pid) return false;
  vm.err(`A watcher still runs outside its service (pid ${pid}), so the rest stays. First stop it: kill ${pid}`);
  vm.err('Then run temper uninstall again.');
  return true;
}

// A link that leads nowhere keeps the lock's folder from being made.
function dropDeadLink(vm: Vm, folder: string) {
  if (!isLink(folder)) return;
  try {
    realpathSync(folder);
    return;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return;
  }
  const to = readlinkSync(folder);
  try {
    unlinkSync(folder);
    vm.out(`Deleted ${shown(vm, folder)}, a link to ${shown(vm, to)}, which is gone.`);
  } catch {
    /* it goes on without the lock then */
  }
}

// Under the lock, or without it when the state folder can't take one: that must not keep the service from being removed.
async function lockedIfItCan<T>(vm: Vm, fn: (vm: Vm) => Promise<T>): Promise<T> {
  try {
    return await locked(vm, 'uninstall', fn);
  } catch (err) {
    if (!(err instanceof NoLock)) throw err;
    const other = commandByProcess(vm.home);
    if (other) throw new CommandRunning(runningText(other));
    const hint = "Don't run another temper command until this one ends.";
    vm.out(`temper can't lock its state folder (${oneLine(err.message)}). ${hint}`);
    return fn(vm);
  }
}

async function deleteKeys(vm: Vm, hadService: boolean) {
  // Without either there is no sign in this VM of a watcher that made any.
  if (!hadService && !isThere(botFilePath(vm.home))) return;
  const { deleted, problem } = await deleteWatcherKeys(vm);
  if (deleted) vm.out(`Deleted the watcher's ${deleted === 1 ? 'key' : `${deleted} keys`} in Kaneo.`);
  if (!problem) return;
  const why = problem.found.replace(/\.$/, '');
  vm.out(`The watcher's keys in Kaneo couldn't be deleted: ${why}. They end by themselves within a day.`);
}

const hasFiles = async (vm: Vm, hasState: boolean) => {
  const found: Survey = { parts: [], work: [], notes: [], stays: [] };
  await addDocker(vm, found);
  addConfig(vm, found);
  return hasState || isThere(shareDir(vm.home)) || found.parts.length > 0;
};

async function run(vm: Vm): Promise<number> {
  const holder = lockHolder(vm.home);
  if (holder) throw new CommandRunning(runningText(holder));
  const hasUnit = existsSync(unitPath(vm.home));
  const { state: folder } = statePaths(vm.home);
  let hadState = isThere(folder);
  const hadLogin = existsSync(botFilePath(vm.home));
  const hasTimer = existsSync(timerPath(vm.home)) || existsSync(updateUnitPath(vm.home));
  if (!hasUnit && !hasTimer && !(await hasFiles(vm, hadState))) {
    vm.out('Nothing of temper is left to remove on this VM.');
    const signIn = keptSignIn(vm);
    if (signIn) vm.out(signIn);
    vm.out(REMOVE_TEMPER);
    return 0;
  }
  // Throws when systemd can't say: the watcher may run then, and would lose its files while it works.
  const active = await activityNow(limited(vm));
  if (active === 'deactivating') {
    const when = 'Run temper uninstall again in a minute or two.';
    vm.err(`The watcher is still stopping, so nothing was removed. ${when}`);
    return 1;
  }
  const state = stateOf(active);
  const isRunning = state === 'running';
  const stray = isRunning ? null : strayWatcher(vm.home);
  if (stray) {
    vm.err(`A watcher runs outside its service (pid ${stray}). Nothing was removed. First stop it: kill ${stray}`);
    return 1;
  }
  const card = currentCard(vm, state);
  if (card) {
    const cutOff = atWork(card);
    const orWait = 'Use temper pause to let it finish';
    if (!vm.term.isTTY) {
      vm.err(`${cutOff} and would be cut off. ${orWait}, or run temper uninstall in a terminal.`);
      return 1;
    }
    if (!(await vm.term.confirm(`${cutOff} and will be cut off. ${orWait}. Uninstall the watcher now?`))) {
      vm.out('Nothing was removed: the watcher is still running.');
      return 1;
    }
  }

  dropDeadLink(vm, folder);
  hadState &&= isThere(folder);
  let code: number | null;
  try {
    code = await lockedIfItCan(vm, async (own) => {
      await removeService(own, { hasUnit, isRunning, card });
      if (isWatched(own)) return 1;
      await endSessions(own);
      await deleteKeys(own, hasUnit || isRunning);
      // The watcher can have made the folder as it stopped.
      const isOwn = (name: string) => lockFiles(vm.home).includes(path.join(folder, name));
      const hasState = hadState || !entries(folder).every(isOwn);
      return (await hasFiles(own, hasState)) ? askAndDelete(own, hasState) : null;
    });
  } finally {
    // The lock made it.
    if (!hadState) {
      try {
        rmdirSync(folder);
      } catch {
        /* something is in it, or it went */
      }
    }
  }
  if (!code) await printClosing(vm, hadLogin);
  return code ?? 0;
}

export const uninstall: Command = {
  name: 'uninstall',
  summary: 'Remove the watcher from this VM, and its files if you want.',
  help: `Usage: temper uninstall

Remove the watcher from this VM, and its files if you want.

It stops the watcher, removes its service and deletes the keys that it made in
Kaneo. It asks first when a card is being built. Then it lists temper's files
with their sizes, names any work that exists only on this VM, and asks whether
to delete them too. The files are its logs and transcripts, its copies of your
repos, AI Snr Dev's sign-in, and the Docker containers, networks, volumes and
images of its cards.

Node, git, gh, Claude Code and its plugins stay, and so do the GitHub token
that gh holds and your own Kaneo key. It ends with how to remove those.`,
  async run(args, vm) {
    parseArgs({ args, options: {} });
    return run(vm);
  },
};
