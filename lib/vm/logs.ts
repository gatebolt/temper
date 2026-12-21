import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { UsageError } from '../cli.ts';
import { statePaths } from '../paths.ts';
import type { RunResult, Vm } from './context.ts';
import { readSession } from '../session-log.ts';
import type { SessionRecord } from '../session-log.ts';
import { recentEvents, recentLines } from './events.ts';
import type { Command } from './main.ts';
import { SECRETS } from './secrets.ts';
import { UNIT, WATCHDOG, firstLine, unitPath } from './service.ts';

const LINES = 50;
// The watcher says some things both in its log and on stderr, which the journal keeps. The two come at most this far apart.
const REPEAT_MS = 2000;
// What a line that is followed waits for one of the other source with an earlier time.
const SETTLE_MS = 200;

// `at` is in milliseconds, with a fraction for the journal's.
type Line = { at: number; text: string; isService: boolean; cursor?: string };

const TICKET = /^[a-z0-9]+(-[a-z0-9]+)*-\d+$/i;
// Works in journalctl's --grep too. A dash before it makes it the end of another board's ticket.
const ticketPattern = (ticket: string) => `(?<![\\w-])${ticket}(?!\\w)`;

const JOURNAL = ['--user', '-u', UNIT, '-u', WATCHDOG, '--no-pager', '-a', '-o', 'json', '--output-fields=MESSAGE'];

// A line without a time is the rest of the one before it, which was at `before`.
function eventLine(line: string, before: number): Line {
  const [, time, text] = /^(\d{4}-\d\d-\d\dT\S+Z) (.*)$/.exec(line) ?? [];
  const at = Date.parse(time ?? '');
  return Number.isNaN(at) ? { at: before, text: line, isService: false } : { at, text, isService: false };
}

// Null for what isn't an entry with a text.
function journalLine(json: string): Line | null {
  try {
    const { MESSAGE, __REALTIME_TIMESTAMP, __CURSOR } = JSON.parse(json);
    // Bytes when it isn't valid text.
    const message = Array.isArray(MESSAGE) ? Buffer.from(MESSAGE).toString() : MESSAGE;
    const at = Number(__REALTIME_TIMESTAMP) / 1000;
    if (typeof message !== 'string' || !message.trim() || Number.isNaN(at)) return null;
    // On one line: the rest of it could pass for an event.
    return { at, text: message.trim().replace(/\s*\n\s*/g, ' '), isService: true, cursor: __CURSOR };
  } catch {
    return null;
  }
}

const PREFIX = /^temper(-watch)?: /;

// Whether the service line says what the event says. The log has its own words before it, as in
// `watch: stopped — Kaneo rejected the token` for `temper: Kaneo rejected the token`.
function repeats(service: Line, event: Line) {
  if (Math.abs(service.at - event.at) > REPEAT_MS) return false;
  const said = service.text.replace(PREFIX, '');
  const text = event.text.replace(/^watch: /, '');
  return [event.text, text, text.replace(/^stopped — /, '')].includes(said);
}

// Prints lines, with the date where the day changes. The first day is today, which goes without saying.
function printer(vm: Vm) {
  let day = new Date(vm.now()).toDateString();
  return ({ at, text, isService }: Line) => {
    const date = new Date(at);
    if (date.toDateString() !== day) {
      day = date.toDateString();
      vm.out(`— ${date.getDate()} ${date.toLocaleString('en-GB', { month: 'long' })} —`);
    }
    vm.out(`${date.toTimeString().slice(0, 5)}  ${isService ? '[service] ' : ''}${text}`);
  };
}

// Puts the lines of both sources in order as they come. Each waits a moment for an earlier one of the other source, and a
// service line that may repeat an event until that event would have come.
function merger(vm: Vm, print: (line: Line) => void, events: Line[]) {
  let recent = events;
  let held: { line: Line; due: number }[] = [];
  let timer: NodeJS.Timeout | undefined;
  const release = () => {
    clearTimeout(timer);
    while (held.length && held[0].due <= Date.now()) print(held.shift()!.line);
    if (held.length) timer = setTimeout(release, held[0].due - Date.now());
  };
  const waitMs = ({ at, text, isService }: Line) => {
    if (!isService || !PREFIX.test(text)) return SETTLE_MS;
    return Math.min(REPEAT_MS, Math.max(SETTLE_MS, at + REPEAT_MS - vm.now()));
  };
  return {
    add(line: Line) {
      if (line.isService && recent.some((event) => repeats(line, event))) return;
      if (!line.isService) {
        recent = [...recent.slice(1 - LINES), line];
        held = held.filter((h) => !h.line.isService || !repeats(h.line, line));
      }
      held.push({ line, due: Date.now() + waitMs(line) });
      held.sort((a, b) => a.line.at - b.line.at);
      release();
    },
    flush() {
      clearTimeout(timer);
      for (const { line } of held) print(line);
      held = [];
    },
  };
}

// Why the journal can't be read, or null. No entry that matches --grep is status 1, without a word.
function journalProblem({ status, stderr }: RunResult): string | null {
  if (/^No journal files were/m.test(stderr)) return firstLine(stderr);
  if (status === 0 || (status === 1 && !stderr.trim())) return null;
  return firstLine(stderr) || `journalctl ended with ${status}`;
}

const count = (n: number) => n.toLocaleString('en-US');

export function sessionRow(r: SessionRecord): string {
  const models = Object.entries(r.tokens ?? {});
  const tokens = models.length
    ? models.map(([model, t]) => `${model} in ${count(t.in)} / out ${count(t.out)}`).join(' · ')
    : 'tokens unknown';
  const cost = typeof r.costUsd === 'number' ? `$${r.costUsd.toFixed(2)}` : 'cost unknown';
  return `${r.ticket}  ${r.type ?? '—'}  ${r.minutes} min  ${r.outcome}  ${tokens}  ${cost}`;
}

function parse(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    options: { 'no-follow': { type: 'boolean' }, sessions: { type: 'boolean' } },
    allowPositionals: true,
  });
  const [ticket, ...more] = positionals;
  if (more.length) throw new UsageError('one ticket at a time');
  if (ticket !== undefined && !TICKET.test(ticket)) throw new UsageError(`${ticket} isn't a ticket, such as LINK-20`);
  return { ticket, isFollowing: !values['no-follow'], isSessions: !!values.sessions };
}

// The session log's rows, then the new ones: no journal.
async function sessions(vm: Vm, ticket: string | undefined, isFollowing: boolean): Promise<number> {
  const file = statePaths(vm.home).sessions;
  let isNoted = false;
  // A row, or null for what isn't wanted; a line that can't be read is noted once.
  const row = (line: string): Line | null => {
    const record = readSession(line);
    if (!record) {
      if (!isNoted) vm.err("temper: skipped a line of sessions.jsonl it can't read");
      isNoted = true;
      return null;
    }
    if (ticket && record.ticket.toLowerCase() !== ticket.toLowerCase()) return null;
    return { at: Date.parse(record.at), text: sessionRow(record), isService: false };
  };
  const { lines, end } = recentLines(file, LINES, (line) => {
    const record = readSession(line);
    return !record || !ticket || record.ticket.toLowerCase() === ticket.toLowerCase();
  });
  const rows = lines.map(row).filter((r): r is Line => r !== null);
  if (!rows.length) vm.out(`no sessions logged yet${ticket ? ` about ${ticket}` : ''}`);
  const print = printer(vm);
  rows.forEach(print);
  if (!isFollowing) return 0;
  const { status, stderr } = await vm.spawn('tail', ['-c', `+${end + 1}`, '-F', file], (text) => {
    const line = text && row(text);
    if (line) print(line);
  });
  if (vm.signal.aborted) return 0;
  const why = status === 126 || status === 127 ? firstLine(stderr) : `tail ended with ${status}`;
  vm.err(`temper: can't follow the sessions log any longer: ${why}`);
  return 1;
}

export const logs: Command = {
  name: 'logs',
  summary: 'Follow what the watcher is doing.',
  help: `Usage: temper logs [--sessions] [<ticket>] [--no-follow]

Follow what the watcher is doing.

It prints the last ${LINES} lines of the watcher's events log and of the journal
of its service and the watchdog's, whose lines are marked [service], then each
new one until Ctrl-C.
With a ticket, such as LINK-20, only the lines that name it. --no-follow ends
after the last line there is.

--sessions shows the watcher's session log instead, one row per card session:
ticket, type, minutes, outcome, tokens per model and cost. It takes a ticket
and --no-follow the same way, and leaves out the service's journal.`,
  async run(args, vm) {
    const { ticket, isFollowing, isSessions } = parse(args);
    if (isSessions) return sessions(vm, ticket, isFollowing);
    const pattern = ticket && ticketPattern(ticket);
    const matcher = pattern ? new RegExp(pattern, 'i') : null;
    const isWanted = (text: string) => !matcher || matcher.test(text);

    const began = vm.now();
    const { lines, end } = recentEvents(vm.home, LINES, isWanted);
    const events: Line[] = [];
    for (const line of lines) events.push(eventLine(line, events.at(-1)?.at ?? began));

    const hasService = existsSync(unitPath(vm.home));
    const grep = pattern ? ['--grep', pattern, '--case-sensitive=no'] : [];
    // Older journalctls look for a match only among the last lines, unless they go backwards.
    const asked = hasService ? vm.run('journalctl', [...JOURNAL, '-r', '-n', String(LINES), ...grep]) : null;
    // Each adds what it finds to vm.secrets.
    const [journal] = await Promise.all([asked, SECRETS.kaneo.stored(vm), SECRETS.github.stored(vm)]);
    if (vm.signal.aborted) return 0;

    const problem = journal && journalProblem(journal);
    if (problem) vm.err(`temper: can't read the service's journal, so only the events log is shown: ${problem}`);
    const entries = (journal?.stdout ?? '')
      .split('\n')
      .reverse()
      .map(journalLine)
      .filter((line): line is Line => line !== null && isWanted(line.text));
    const history = [...events, ...entries.filter((entry) => !events.some((event) => repeats(entry, event)))]
      .sort((a, b) => a.at - b.at)
      .slice(-LINES);
    if (!history.length) vm.out(`nothing logged yet${ticket ? ` about ${ticket}` : ''}`);

    const print = printer(vm);
    if (!isFollowing) {
      history.forEach(print);
      return 0;
    }

    const stream = merger(vm, print, events);
    // The event that a new service line repeats may still come. The last line waits too: a reader that has gone away, as
    // `head` does, only shows once something more is written.
    for (const line of history) {
      if (line === history.at(-1) || line.at > began - REPEAT_MS) stream.add(line);
      else print(line);
    }
    const follow = async (what: string, cmd: string, cmdArgs: string[], onLine: (line: string) => void) => {
      const { status, stderr } = await vm.spawn(cmd, cmdArgs, onLine);
      if (vm.signal.aborted) return;
      const why = status === 126 || status === 127 ? firstLine(stderr) : `${cmd} ended with ${status}`;
      vm.err(`temper: can't follow ${what} any longer: ${why}`);
    };
    // Both start from where the reading began or ended, not from the end as it is by then: what was written in between
    // would be lost.
    let last = events.at(-1)?.at ?? began;
    const tail = ['-c', `+${end + 1}`, '-F', statePaths(vm.home).events];
    const following = [
      follow('the events log', 'tail', tail, (text) => {
        const line = eventLine(text, last);
        last = line.at;
        if (text && isWanted(line.text)) stream.add(line);
      }),
    ];
    if (hasService && !problem) {
      const seen = new Set(entries.map((entry) => entry.cursor));
      const since = ['-f', '--no-tail', '--since', `@${Math.floor(began / 1000)}`];
      following.push(
        follow("the service's journal", 'journalctl', [...JOURNAL, ...since], (json) => {
          const line = journalLine(json);
          if (line && !seen.has(line.cursor) && isWanted(line.text)) stream.add(line);
        }),
      );
    }
    await Promise.all(following);
    stream.flush();
    return vm.signal.aborted ? 0 : 1;
  },
};
