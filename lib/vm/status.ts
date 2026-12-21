import { parseArgs } from 'node:util';
import { SANDBOX_OFF } from '../sandbox.ts';
import { isNewer, readVersion, versionText } from '../version.ts';
import { readWatchSettings } from '../watch/settings.ts';
import type { CurrentCard, StatusFile } from '../watch/options.ts';
import type { AutoUpdate } from '../watch/settings.ts';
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
  warning,
  watchedBoards,
  watcherChecks,
} from './checks.ts';
import type { Check, ServiceFacts } from './checks.ts';
import type { Vm } from './context.ts';
import { localTime } from './control.ts';
import { eventText, lastEvents } from './events.ts';
import { holderName, lockHolder } from './lock.ts';
import type { Command } from './main.ts';
import { isLeftBy, readPause } from './pause.ts';
import { limited } from './programs.ts';
import { sandboxSetting, sandboxSurvey } from './sandbox-setting.ts';
import { readStatus, timerFacts, watchdogState } from './service.ts';
import type { ServiceState } from './service.ts';
import { WATCH_SHOWN } from './watch-file.ts';
import { Cancelled } from './terminal.ts';
import { readOutcome } from './update-outcome.ts';
import type { UpdateOutcome } from './update-outcome.ts';

const EVENTS = 10;

const PR_STATES: Record<StatusFile['prs'][number]['phase'], string> = {
  ci: 'waiting for CI',
  review: 'waiting for your review',
  fixing: 'being fixed',
  blocked: 'needs you: its card is Blocked',
};

function lastRun(vm: Vm, o: UpdateOutcome) {
  // A skipped version that is installed since, by hand, is no longer something to run temper update for.
  const installed = versionText(readVersion(vm.pluginDir));
  const installedSince = o.result === 'skipped' && o.to !== undefined && !isNewer(o.to, installed);
  const said = installedSince
    ? `${installed} is the newest`
    : {
        updated: `updated ${o.from} → ${o.to}`,
        newest: `${o.to} is the newest`,
        skipped: `skipped ${o.to}: run temper update`,
        failed: `failed: ${o.why}`,
      }[o.result];
  return `last ran ${localTime(vm, o.at)}, ${said}`;
}

function nextTime(vm: Vm, iso: string) {
  const when = localTime(vm, iso);
  const tomorrow = new Date(vm.now());
  tomorrow.setDate(tomorrow.getDate() + 1);
  const date = localTime({ ...vm, now: () => tomorrow.getTime() }, iso);
  return date !== when && !date.includes('-') ? `tomorrow ${when.slice(-5)}` : when;
}

// `setting` is null when watch.json can't be read.
export function autoUpdateLine(vm: Vm, setting: AutoUpdate | null, outcome: UpdateOutcome | null, next: string | null) {
  if (setting === null) return `Auto-update: unknown — ${WATCH_SHOWN} can't be read`;
  if (setting === 'off') return 'Auto-update: off — temper auto-update on switches it on';
  const last = outcome ? lastRun(vm, outcome) : "hasn't run yet";
  return `Auto-update: on — ${last}${next ? `; next run ${nextTime(vm, next)}` : ''}`;
}

type LimitSettings = { stallMinutes: number | null; cardCostLimitUsd: number | null };

// `settings` is null when watch.json can't be read.
export function limitsLine(settings: LimitSettings | null): string {
  if (settings === null) return `Limits: unknown — ${WATCH_SHOWN} can't be read`;
  const { stallMinutes, cardCostLimitUsd } = settings;
  if (stallMinutes === null && cardCostLimitUsd === null)
    return 'Limits: stall off, cost off — temper limits sets them';
  const stall = stallMinutes === null ? 'off' : `${stallMinutes} min`;
  const cost = cardCostLimitUsd === null ? 'off' : `$${cardCostLimitUsd.toFixed(2)}`;
  return `Limits: stall ${stall}, cost ${cost} — temper limits changes them`;
}

// Null when watch.json can't be read.
function readSettings(vm: Vm) {
  try {
    return readWatchSettings({ home: vm.home });
  } catch {
    return null;
  }
}

// Next to the watcher's own checks: a watchdog that isn't there leaves a frozen watcher unnoticed.
async function watchdogChecks(vm: Vm, watcher: ServiceState | null): Promise<Check[]> {
  if (watcher !== 'running') return [];
  const state = await watchdogState(limited(vm)).catch(() => 'running' as const);
  if (state === 'missing') return [warning('watchdog', "The watchdog isn't set up", 'temper install')];
  return state === 'running' ? [] : [warning('watchdog', "The watchdog isn't running", 'temper start')];
}

const askTimer = (vm: Vm) => timerFacts(limited(vm)).catch(() => null);

async function webChecks(vm: Vm, facts: Promise<ServiceFacts>) {
  const token = storedToken(vm);
  const keyring = keyringChecks(vm, LOGOUT_FIX.install);
  const kaneo = await kaneoCheck(vm);
  const watched = watchedBoards(vm, kaneo);
  return [
    kaneo,
    ...watched.checks,
    ...watcherChecks(vm, await facts, kaneo),
    ...(await githubChecks(vm, watched.boards, await token)),
    ...(await keyring),
  ];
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

// The report is read from disk unchecked, so any field may be missing.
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
    const asksTimer = askTimer(vm);
    const web = webChecks(vm, asking);
    const [facts, timer, ...groups] = await Promise.all([
      asking,
      asksTimer,
      toolChecks(vm, { sandbox }),
      sandbox !== 'off' ? sandboxSurvey(vm, sandbox) : problem.length ? [] : [SANDBOX_OFF],
      pluginChecks(vm),
      asking.then((known) => serviceChecks(vm, known)),
      web,
    ]).finally(() => web.catch(() => {})); // it may have a session in Kaneo to end
    // What was asked after Ctrl-C has no answer, and would be told as broken.
    if (vm.signal.aborted) throw new Cancelled();
    const settings = readSettings(vm);
    const setting = settings?.autoUpdate ?? null;
    const { state } = facts;
    const timerOff = setting === 'on' && state !== 'missing' && timer && !(timer.installed && timer.enabled);
    const checks = [
      ...incompleteChecks(vm),
      ...(await watchdogChecks(vm, state)),
      ...problem,
      ...groups.flat(),
      ...(timerOff
        ? [warning('auto-update', "Auto-update is on, but its timer isn't set up", 'temper auto-update on')]
        : []),
    ];

    const installed = versionText(readVersion(vm.pluginDir));
    const other = otherVersion(vm, facts);
    const versions = other ? `${installed} installed, ${other} in use` : installed;
    vm.out(`temper ${versions}   ${stateText(vm, facts)}`);
    vm.out(autoUpdateLine(vm, setting, readOutcome(vm.home), timer?.next ?? null));
    vm.out(limitsLine(settings));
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
