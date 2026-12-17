import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { statePaths } from '../paths.ts';
import { readVersion, versionText } from '../version.ts';
import type { CurrentCard, StatusFile } from '../watch.ts';
import {
  githubChecks,
  kaneoCheck,
  limited,
  otherVersion,
  pluginChecks,
  printChecks,
  serviceChecks,
  storedToken,
  toolChecks,
} from './checks.ts';
import type { Vm } from './context.ts';
import { localTime } from './control.ts';
import type { Command } from './main.ts';
import { heldBy, readPause } from './pause.ts';
import { readStatus, runningSince, serviceState } from './service.ts';
import type { ServiceState } from './service.ts';
import { Cancelled } from './terminal.ts';

const EVENTS = 10;
// Far more than ten events take: the log itself only grows.
const TAIL_BYTES = 64 * 1024;

const PR_STATES: Record<StatusFile['prs'][number]['phase'], string> = {
  ci: 'waiting for CI',
  review: 'waiting for your review',
  fixing: 'being fixed',
  blocked: 'needs you: its card is Blocked',
};

// Null when systemd can't be asked: the service's own check says why.
async function stateNow(vm: Vm): Promise<ServiceState | null> {
  try {
    return await serviceState(vm);
  } catch (err) {
    if (err instanceof Cancelled) throw err;
    return null;
  }
}

async function webChecks(vm: Vm) {
  const token = storedToken(vm);
  const { projects, ...kaneo } = await kaneoCheck(vm);
  return [kaneo, ...(await githubChecks(vm, projects, await token))];
}

function stateText(vm: Vm, state: ServiceState | null, since: string | null) {
  if (state === 'missing') return 'not installed';
  const pause = readPause(vm.home);
  const by = heldBy(vm.home);
  const paused = pause && `paused since ${localTime(vm, pause.since)}${by && by !== 'user' ? ` by temper ${by}` : ''}`;
  if (state === 'running') return paused ?? `running${since ? ` since ${localTime(vm, since)}` : ''}`;
  const off = state === 'stopped' ? 'stopped' : 'state unknown';
  return paused ? `${off}, and ${paused}` : off;
}

function minutesSince(vm: Vm, startedAt: string | undefined) {
  const minutes = Math.max(0, Math.floor((vm.now() - Date.parse(startedAt ?? '')) / 60_000));
  if (Number.isNaN(minutes)) return '';
  return minutes < 60 ? `, ${minutes} min` : `, ${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

// A watcher from before 0.17.0 may have written it, without the newer fields.
function building(vm: Vm, current: Partial<CurrentCard> | null | undefined, state: ServiceState | null) {
  if (!current?.ticket) return 'nothing';
  if (state === 'stopped') return `nothing; ${current.ticket} is picked up again after temper start`;
  const phase = current.phase === 'land' ? 'opening its pull request' : current.phase;
  return `${current.ticket}${phase ? ` (${phase})` : ''}${minutesSince(vm, current.startedAt)}`;
}

function printNow(vm: Vm, state: ServiceState | null) {
  const report: Partial<StatusFile> | null = readStatus(vm);
  const at = state !== 'running' && report?.updatedAt;
  vm.out(at ? `Now, as the watcher last reported at ${localTime(vm, at)}` : 'Now');
  if (!report) {
    vm.out('  no report from the watcher yet');
    return;
  }
  const line = (label: string, text: string) => vm.out(`  ${label.padEnd(11)}${text}`);
  const { queue = [], prs = [], blocked = [], paused = [] } = report;
  line('Building:', building(vm, report.current, state));
  line('Next:', queue.join(', ') || 'nothing');
  if (!prs.length) line('Open PRs:', 'none');
  prs.forEach((pr, n) => line(n ? '' : 'Open PRs:', `${pr.ticket ?? pr.url}, ${PR_STATES[pr.phase] ?? pr.phase}`));
  line('Blocked:', blocked.join(', ') || 'none');
  if (paused.length) line('Paused:', paused.join(', '));
}

function lastLines(file: string): string[] {
  let fd: number;
  try {
    fd = openSync(file, 'r');
  } catch {
    return [];
  }
  try {
    const { size } = fstatSync(fd);
    const start = Math.max(0, size - TAIL_BYTES);
    const tail = Buffer.alloc(size - start);
    const read = readSync(fd, tail, 0, tail.length, start);
    const lines = tail.subarray(0, read).toString().split('\n');
    // The first one was cut by where the reading began.
    return (start ? lines.slice(1) : lines).filter(Boolean);
  } finally {
    closeSync(fd);
  }
}

function printEvents(vm: Vm) {
  vm.out('Last events');
  const lines = lastLines(statePaths(vm.home).events).slice(-EVENTS).reverse();
  if (!lines.length) vm.out('  none yet');
  for (const line of lines) {
    const [, at, text] = /^(\S+) (.*)$/.exec(line) ?? [];
    // A card session's words are in it, and could hold a terminal's control codes.
    vm.out(`  ${at ? `${localTime(vm, at)}  ${text}` : line}`.replace(/\p{Cc}/gu, ''));
  }
}

export const status: Command = {
  name: 'status',
  summary: "Show whether everything is OK, and how to fix what isn't.",
  help: `Usage: temper status

Show whether everything is OK, and how to fix what isn't.

It checks the tools, the service, Kaneo, the GitHub token and each linked
repo, then shows what the watcher is doing. It changes nothing. The exit code
is 1 when something is broken; warnings alone leave it 0.`,
  async run(args, given) {
    parseArgs({ args, options: {} });
    const vm = limited(given);
    const [state, since, ...groups] = await Promise.all([
      stateNow(vm),
      runningSince(vm),
      toolChecks(vm),
      pluginChecks(vm),
      serviceChecks(vm),
      webChecks(vm),
    ]);
    // What was asked after Ctrl-C has no answer, and would be told as broken.
    if (vm.signal.aborted) throw new Cancelled();
    const checks = groups.flat();

    const installed = versionText(readVersion(vm.pluginDir));
    const other = state === 'running' ? otherVersion(vm) : null;
    const versions = other ? `${installed} installed, ${other} in use` : installed;
    vm.out(`temper ${versions}   ${stateText(vm, state, since)}`);
    vm.out('');
    vm.out('Checks');
    // That npm is there goes without saying here, and it would lengthen the line.
    printChecks(
      vm,
      checks.filter((c) => c.name !== 'npm' || c.result !== 'ok'),
    );
    vm.out('');
    printNow(vm, state);
    vm.out('');
    printEvents(vm);
    return checks.some((c) => c.result === 'broken') ? 1 : 0;
  },
};
