import { parseArgs } from 'node:util';
import { SANDBOX_OFF, sandboxChecks } from '../sandbox.ts';
import { readVersion, versionText } from '../version.ts';
import { readWatchSettings } from '../watch.ts';
import type { CurrentCard, StatusFile } from '../watch.ts';
import {
  LOGOUT_FIX,
  VERSION_CHANGED,
  githubChecks,
  incompleteChecks,
  kaneoCheck,
  keyringChecks,
  otherVersion,
  pluginChecks,
  printChecks,
  serviceChecks,
  serviceFacts,
  storedToken,
  toolChecks,
  watcherChecks,
} from './checks.ts';
import type { Check, ServiceFacts } from './checks.ts';
import type { Vm } from './context.ts';
import { localTime } from './control.ts';
import { eventText, lastEvents } from './events.ts';
import { holderName, lockHolder } from './lock.ts';
import type { Command } from './main.ts';
import { isLeftBy, readPause } from './pause.ts';
import { asService, readStatus, serviceGroups } from './service.ts';
import type { ServiceState } from './service.ts';
import { Cancelled } from './terminal.ts';

const EVENTS = 10;

const PR_STATES: Record<StatusFile['prs'][number]['phase'], string> = {
  ci: 'waiting for CI',
  review: 'waiting for your review',
  fixing: 'being fixed',
  blocked: 'needs you: its card is Blocked',
};

async function webChecks(vm: Vm, facts: Promise<ServiceFacts>) {
  const token = storedToken(vm);
  const keyring = keyringChecks(vm, LOGOUT_FIX.install);
  const kaneo = await kaneoCheck(vm);
  return [
    kaneo,
    ...watcherChecks(vm, await facts, kaneo),
    ...(await githubChecks(vm, kaneo.projects, await token)),
    ...(await keyring),
  ];
}

// A watch.json that can't be read is a broken check, and sandboxing is taken as off.
function sandboxSetting(vm: Vm): { sandbox: boolean; problem: Check[] } {
  try {
    return { sandbox: readWatchSettings({ home: vm.home }).sandbox, problem: [] };
  } catch (err) {
    const found = (err as Error).message;
    return {
      sandbox: false,
      problem: [{ name: 'settings', result: 'broken', found, fix: 'correct ~/.config/temper/watch.json' }],
    };
  }
}

function stateText(vm: Vm, { state, active, exit, since }: ServiceFacts) {
  if (state === 'missing') return 'not installed';
  const pause = readPause(vm.home);
  const by = pause && pause.by !== 'user' && !isLeftBy(vm.home, pause.by) ? ` by temper ${pause.by}` : '';
  const paused = pause && `paused since ${localTime(vm, pause.since)}${by}`;
  // systemd starts it again every 30 s, so when it last started says nothing.
  if (active === 'activating') {
    const now = exit === VERSION_CHANGED ? 'restarting' : 'failing';
    return paused ? `${now}, and ${paused}` : now;
  }
  if (state === 'running') return paused ?? `running${since ? ` since ${localTime(vm, since)}` : ''}`;
  const off = state === 'stopped' ? 'stopped' : 'state unknown';
  return paused ? `${off}, and ${paused}` : off;
}

function minutesSince(vm: Vm, startedAt: string | undefined) {
  const minutes = Math.max(0, Math.floor((vm.now() - Date.parse(startedAt ?? '')) / 60_000));
  if (Number.isNaN(minutes)) return '';
  return minutes < 60 ? `, ${minutes} min` : `, ${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

// A watcher from before 0.19.0 may have written it, without the newer fields.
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
  // One line each, whatever the report holds.
  const line = (label: string, text: string) => vm.out(`  ${label.padEnd(11)}${text.replace(/\s+/g, ' ')}`);
  const { queue = [], prs = [], blocked = [], paused = [] } = report;
  line('Building:', building(vm, report.current, state));
  line('Next:', queue.join(', ') || 'nothing');
  if (!prs.length) line('Open PRs:', 'none');
  prs.forEach((pr, n) => line(n ? '' : 'Open PRs:', `${pr.ticket ?? pr.url}, ${PR_STATES[pr.phase] ?? pr.phase}`));
  line('Blocked:', blocked.join(', ') || 'none');
  if (paused.length) line('Paused:', paused.join(', '));
}

function printEvents(vm: Vm) {
  vm.out('Last events');
  const lines = lastEvents(vm.home).slice(-EVENTS).reverse();
  if (!lines.length) vm.out('  none yet');
  for (const line of lines) vm.out(`  ${eventText(vm, line)}`);
}

export const status: Command = {
  name: 'status',
  summary: "Show whether everything is OK, and how to fix what isn't.",
  help: `Usage: temper status

Show whether everything is OK, and how to fix what isn't.

It checks the tools, the service, who the watcher acts as in Kaneo, the
GitHub token, each linked repo and any board the watcher skips. Then it
shows what the watcher is doing. It changes nothing. The exit code
is 1 when something is broken; warnings alone leave it 0.`,
  async run(args, vm) {
    parseArgs({ args, options: {} });
    const { sandbox, problem } = sandboxSetting(vm);
    const asking = serviceFacts(vm);
    const web = webChecks(vm, asking);
    const [facts, ...groups] = await Promise.all([
      asking,
      toolChecks(vm, { sandbox }),
      sandbox ? serviceGroups(vm).then((groups) => sandboxChecks(asService(vm).run, vm.env, groups)) : [SANDBOX_OFF],
      pluginChecks(vm),
      asking.then((known) => serviceChecks(vm, known)),
      web,
    ]).finally(() => web.catch(() => {})); // it may have a session in Kaneo to end
    // What was asked after Ctrl-C has no answer, and would be told as broken.
    if (vm.signal.aborted) throw new Cancelled();
    const checks = [...incompleteChecks(vm), ...problem, ...groups.flat()];
    const { state } = facts;

    const installed = versionText(readVersion(vm.pluginDir));
    const other = otherVersion(vm, facts);
    const versions = other ? `${installed} installed, ${other} in use` : installed;
    vm.out(`temper ${versions}   ${stateText(vm, facts)}`);
    const holder = lockHolder(vm.home);
    if (holder) vm.out(`At work: ${holderName(holder)} (pid ${holder.pid})`);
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
