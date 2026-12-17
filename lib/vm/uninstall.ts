// Takes temper off this VM: the service and the watcher's keys always, its files only after a Yes. What it finds can be
// half of an install, so no step counts on another one's files.
import { existsSync, lstatSync, readdirSync, readlinkSync, rmSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { botFilePath, keyFilePath } from '../keyfile.ts';
import { shareDir, statePaths } from '../paths.ts';
import { reapLeftover } from '../session.ts';
import { PLUGINS, TOKENS_URL, deleteWatcherKeys, oneLine, storedToken } from './checks.ts';
import type { Vm } from './context.ts';
import { atWork, currentCard } from './control.ts';
import { finishing } from './drain.ts';
import { deleteMost, isThere, measure, mountIn, pathProblem, realOf, shown, sizeText } from './files.ts';
import type { Tally } from './files.ts';
import { composeProjects, foundText, removeProjects, seeText, workOnlyHere } from './leftovers.ts';
import type { Work } from './leftovers.ts';
import { CommandRunning, lockFiles, lockHolder, locked, runningText } from './lock.ts';
import type { Command } from './main.ts';
import { limited, locate } from './programs.ts';
import { activityNow, otherCopy, removeUnit, stateOf, strayWatcher, switchService, unitPath } from './service.ts';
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

const isLink = (file: string) => lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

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
  const mounted = lstatSync(file).isDirectory() ? mountedIn(file) : null;
  if (mounted) found.stays.push(`${name} stays: ${shown(vm, mounted)} is on another disk`);
  else found.parts.push({ name, rows: rows(), remove });
}

function transcriptsIn(dir: string): number {
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return 0;
  return readdirSync(dir, { withFileTypes: true, recursive: true }).filter((f) => f.name.endsWith('.jsonl')).length;
}

function stateRows(vm: Vm, state: string): Row[] {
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
  const count = transcriptsIn(transcripts);
  if (count) {
    const what = `${count} transcript${count === 1 ? '' : 's'} of card sessions`;
    rows.push({ what, size: kept, where: shown(vm, transcripts) });
  }
  return rows;
}

// The folder goes last of all, with the lock in it.
async function removeState(vm: Vm, state: string, tally: Tally): Promise<string[]> {
  const own = lockFiles(vm.home);
  if (!isLink(state)) {
    const problems = await deleteMost(vm, state, tally, own);
    if (problems.length) return problems;
  }
  for (const file of own) rmSync(file, { force: true });
  return deleteMost(vm, state, tally);
}

// The files of temper's in ~/.config/temper, which can hold the user's own too.
const CONFIG_FILES = [
  ['kaneo-bot', "AI Snr Dev's sign-in"],
  ['kaneo-bot.tmp', "AI Snr Dev's sign-in, half written"],
  ['watch.json', "the watcher's settings"],
];

function addConfig(vm: Vm, found: Survey) {
  const dir = path.dirname(botFilePath(vm.home));
  if (isLink(dir)) {
    const signIn = realOf(botFilePath(vm.home));
    if (signIn) found.notes.push(`AI Snr Dev's sign-in stays in ${shown(vm, signIn)}`);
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
      rows: [{ what: 'Docker containers', size: UNKNOWN, where: name }],
      remove: async (tally) => {
        const { gone, left } = await removeProjects(vm, projects);
        tally.things += gone;
        return left.length ? [`Docker still has ${left.join(', ')}`] : [];
      },
    });
  } else if (locate('docker', vm.env.PATH)) {
    const { status } = await limited(vm).run('docker', ['ps', '-q']);
    if (status !== 0) found.notes.push("Docker gives no answer, so containers of temper's cards may be left there.");
  }
}

// A piece of work as one line, which names its repo first.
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
  const isClosed = ({ what }: Work) => what.startsWith("can't be looked at");
  const sure = all.filter((work) => work.unsure === undefined && !isClosed(work));
  const reasons = [...new Set(all.flatMap((work) => work.unsure ?? []))];
  return [
    ...block(`${sure.length === 1 ? 'This exists' : 'These exist'} only on this VM`, sure, (w) => workText(vm, w)),
    ...block(
      "temper can't look into these, which may hold work that exists only on this VM",
      all.filter(isClosed),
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
    if (!isLink(share)) found.work = await workLines(vm);
  }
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
    let problems: string[];
    try {
      problems = await remove(tally);
    } catch (err) {
      if (!vm.signal.aborted) throw err;
      vm.err(`${name} was only partly deleted: it was stopped.`);
      vm.err(AGAIN);
      return 130;
    }
    const [first, ...more] = problems;
    if (!first) continue;
    isWhole = false;
    const why = oneLine(first);
    const others = more.length ? ` (and ${more.length} more)` : '';
    const how = tally.things > before ? 'was only partly deleted' : "couldn't be deleted";
    vm.err(why.startsWith('Docker still') ? `${why}.` : `${name} ${how}: ${why}${others}.`);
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
    if (factsOf(found).every((fact) => known.includes(fact))) return deleteFiles(vm, found);
    vm.out('Nothing was deleted yet: there is something new since the question.');
  }
}

async function printClosing(vm: Vm) {
  const has = (name: string) => locate(name, vm.env.PATH) !== null;
  const [hasGit, hasGh, hasClaude] = ['git', 'gh', 'claude'].map(has);
  const tools = ['Node', ...(hasGit ? ['git'] : []), ...(hasGh ? ['gh'] : []), ...(hasClaude ? ['Claude Code'] : [])];
  vm.out('');
  vm.out(`Left in place: ${tools.join(', ').replace(/, ([^,]+)$/, ' and $1')}.`);
  const token = hasGh ? await storedToken(vm) : null;
  if (token && !('result' in token && token.result === 'broken')) {
    vm.out(`  gh still holds the GitHub token: gh auth logout, then delete it at ${TOKENS_URL}`);
  }
  vm.out(
    "  AI Snr Dev's password still works: change it in Kaneo, or delete the account there if no other VM uses it.",
  );
  if (hasClaude) {
    const label = "  Claude's plugins: ";
    PLUGINS.forEach(({ id }, n) => vm.out(`${n ? ' '.repeat(label.length) : label}claude plugin uninstall ${id}`));
  }
  if (existsSync(keyFilePath(vm.home))) {
    vm.out(`  Your own Kaneo key, which /temper:ticket may use here: rm ${shown(vm, keyFilePath(vm.home))}`);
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
  if (card) vm.out(`${card.ticket} was cut off, and stays where it is on its board in Kaneo.`);
  if (vm.signal.aborted) throw new Cancelled();
}

// No later watcher is there to end a card session that a killed one left running, which would go on in the files.
async function endSessions(vm: Vm) {
  const { state, cards } = statePaths(vm.home);
  if (!existsSync(cards) || pathProblem(state, cards)) return;
  for (const name of readdirSync(cards).filter((file) => file.endsWith('.pid'))) {
    const found = await reapLeftover(path.join(cards, name));
    if (found?.stopped) vm.out(`Stopped the card session of ${path.basename(name, '.pid')}, which still ran.`);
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

// Whether anything of temper's is here but its service.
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
  const hadState = isThere(folder);
  if (!hasUnit && !(await hasFiles(vm, hadState))) {
    vm.out('Nothing of temper is left to remove on this VM.');
    vm.out(REMOVE_TEMPER);
    return 0;
  }
  // Throws when systemd can't say: the watcher may run then, and would lose its files while it works.
  const state = stateOf(await activityNow(limited(vm)));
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

  try {
    return await locked(vm, 'uninstall', async (own) => {
      await removeService(own, { hasUnit, isRunning, card });
      await endSessions(own);
      await deleteKeys(own, hasUnit || isRunning);
      // The watcher can have made the folder as it stopped.
      const hasState =
        hadState || readdirSync(folder).some((name) => !lockFiles(vm.home).includes(path.join(folder, name)));
      const code = (await hasFiles(own, hasState)) ? await askAndDelete(own, hasState) : null;
      if (!code) await printClosing(own);
      return code ?? 0;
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
repos, AI Snr Dev's sign-in and the Docker containers of its cards.

Node, git, gh, Claude Code and its plugins stay, and so do the GitHub token
that gh holds and your own Kaneo key. It ends with how to remove those.`,
  async run(args, vm) {
    parseArgs({ args, options: {} });
    return run(vm);
  },
};
