import path from 'node:path';
import { sessionBytes, TREE_LIMIT_BYTES, TreeFormatError } from '../agent-tree.ts';
import { createBoard, isTemperComment, MARKER } from '../board.ts';
import type { Comment } from '../board.ts';
import { UsageError } from '../cli.ts';
import { redact } from '../events.ts';
import { createClient } from '../kaneo.ts';
import { readKaneoKey } from '../keyfile.ts';
import { buildRecord, recordText, redactRecord } from '../session-record.ts';
import type { SessionRecord } from '../session-record.ts';
import { withJsonForms } from '../transcripts.ts';
import { readWatchSettings } from '../watch.ts';
import { resolveWatchList } from '../watch-list.ts';
import {
  chooseBuild,
  mayPass,
  parseAsk,
  placeBuilds,
  READS_IN_A_ROW,
  recentBuilds,
  startedText,
  stillRunning,
  ticketBuilds,
} from './builds.ts';
import type { Ask, Build } from './builds.ts';
import { kaneoCheck, printChecks } from './checks.ts';
import type { Vm } from './context.ts';
import type { Command } from './main.ts';
import { SECRETS } from './secrets.ts';
import { Cancelled } from './terminal.ts';

const POLL_MS = 2000;
const AGENT_USAGE = "give --agent the agent's line in temper tree, counted from 1";
const NUMBER = /^[1-9]\d*$/;

type Clean = (text: string) => string;

// `--agent <n>` or `--agent=<n>` anywhere; the rest chooses the build as temper tree's arguments do.
function parse(args: string[]): { ask: Ask; agent: number | null } {
  const rest: string[] = [];
  let agent: number | null = null;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg !== '--agent' && !arg.startsWith('--agent=')) {
      rest.push(arg);
      continue;
    }
    const value = arg === '--agent' ? args[++i] : arg.slice('--agent='.length);
    if (agent !== null || value === undefined || !NUMBER.test(value) || !Number.isSafeInteger(Number(value))) {
      throw new UsageError(AGENT_USAGE);
    }
    agent = Number(value);
  }
  return { ask: parseAsk(rest, 'session'), agent };
}

// On the VM, what the watcher keeps secret becomes [redacted], also as JSON escapes it. The Mac's sessions are the
// user's own, shown as they are.
async function cleaner(vm: Vm): Promise<Clean> {
  if (vm.platform === 'darwin') return (text) => text;
  const secrets = [(await SECRETS.kaneo.stored(vm))?.password, await SECRETS.github.stored(vm), ownKey(vm)];
  const forms = withJsonForms(secrets.filter((s): s is string => Boolean(s))).toSorted((a, b) => b.length - a.length);
  return (text) => redact(text, forms, '[redacted]');
}

function ownKey(vm: Vm) {
  try {
    return readKaneoKey({ home: vm.home }).key;
  } catch {
    return null;
  }
}

const zoneOf = (vm: Vm) => (vm.platform === 'darwin' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC');

// The lines of `record` not yet printed, by how many of each agent's lines were; `printed` is brought up to date.
function unprinted(record: SessionRecord, printed: Map<string, number>): SessionRecord {
  return {
    ...record,
    sections: record.sections.map((section) => {
      const done = printed.get(section.agent.id) ?? 0;
      printed.set(section.agent.id, section.lines.length);
      return { ...section, lines: section.lines.slice(done) };
    }),
  };
}

// Prints the record once, or on a terminal while the build runs, then every 2 s the lines written since, until it
// ends or Ctrl-C. A running build is shown interleaved, a finished one as the card's file lays it out. `ref` is how
// temper tree is told the build. A session past `limitBytes` is refused before each read, as the watcher refuses it;
// --agent too, as numbering the agents reads every file.
async function show(
  vm: Vm,
  build: Build,
  agentN: number | null,
  ref: string,
  clean: Clean,
  limitBytes: number,
): Promise<number> {
  const isLive = vm.screen.isTTY && build.running;
  const interleaved = build.running;
  const timeZone = zoneOf(vm);
  const printed = new Map<string, number>();
  let running = build.running;
  let agent: string | undefined;
  let first = true;
  let failed = 0;
  for (;;) {
    let record: SessionRecord | null = null;
    const bytes = sessionBytes(build.sessionFile);
    if (bytes > limitBytes) {
      vm.err(
        `session too large to read (${Math.round(bytes / 1024 / 1024)} MB): its raw transcript is ${build.sessionFile}`,
      );
      return 1;
    }
    try {
      record = redactRecord(buildRecord(build.sessionFile, { now: vm.now() }), clean);
      failed = 0;
    } catch (err) {
      const retry = isLive && !first && mayPass(err);
      if (!retry && !(err instanceof TreeFormatError)) throw err;
      failed += 1;
      if (!retry || failed >= READS_IN_A_ROW) {
        vm.err((err as Error).message);
        return 1;
      }
    }
    if (record) {
      if (first && agentN !== null) {
        // Sections are the main session, then the agents in temper tree's order.
        agent = record.sections[agentN]?.agent.id;
        if (agent === undefined) {
          vm.err(`there is no agent ${agentN}: temper tree ${ref} numbers them`);
          return 1;
        }
      }
      const fresh = unprinted(record, printed);
      const lines = recordText(fresh, { timeZone, agent, interleaved: interleaved && !agent, head: first });
      lines.forEach((line) => vm.out(clean(line)));
      first = false;
      if (!isLive || !running) return 0;
    }
    try {
      await vm.sleep(POLL_MS);
    } catch (err) {
      if (err instanceof Cancelled) return 0;
      throw err;
    }
    running = stillRunning(vm, build);
  }
}

const sessionOf = (build: Build) => path.basename(build.sessionFile, '.jsonl');

// The card's other sessions, by their numbers in --list.
function otherSessions(vm: Vm, all: Build[], ticket: string) {
  const recent = recentBuilds(all);
  const others = ticketBuilds(all, ticket)
    .slice(1)
    .map((build) => ({ build, n: recent.indexOf(build) + 1 }))
    .filter(({ n }) => n > 0);
  if (!others.length) return;
  const now = vm.now();
  const listed = others.map(({ build, n }) => `${n} ${sessionOf(build)} ${startedText(build.startedAt, now)}`);
  vm.out(`other sessions: ${listed.join(', ')}`);
  vm.out('temper session <number> opens one.');
}

// `links`: the readable record's, in part order; `why`: why it is not attached, when it is not.
type Attached = { id: string; links: { name: string; url: string }[]; why: string | null };

const NOT_YET = 'it ended before temper attached readable records';
const CUT_NOTE = /^\(lines \d+–\d+ were cut /;

// Every session's comment on the card, oldest first.
function cardSessions(comments: Comment[]): Attached[] {
  return comments
    .filter((c) => isTemperComment(c.content))
    .map((c) => ({ text: c.content.slice(MARKER.length).trimStart(), at: Date.parse(c.createdAt ?? '') }))
    .map((c) => ({ ...c, id: /^Session (\S+) — /.exec(c.text)?.[1] }))
    .filter((c): c is typeof c & { id: string } => c.id !== undefined)
    .sort((a, b) => (a.at || 0) - (b.at || 0))
    .map(({ id, text }) => {
      const line = text.split('\n').findLast((l) => l.startsWith('Transcript: ')) ?? '';
      const links = [...line.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)]
        .map(([, name, url]) => ({ name, url, part: partOf(id, name) }))
        .filter((link) => link.part !== null)
        .sort((a, b) => a.part! - b.part!);
      const why = links.length ? null : (/; readable record not attached — (.+)$/.exec(line)?.[1] ?? NOT_YET);
      return { id, links, why };
    });
}

// 0 for `<id>.log.md`, i for `<id>.log.part<i>of<n>.md`, else null.
function partOf(id: string, name: string): number | null {
  if (!name.startsWith(`${id}.log.`)) return null;
  const rest = name.slice(`${id}.log.`.length);
  if (rest === 'md') return 0;
  const part = /^part(\d+)of\d+\.md$/.exec(rest);
  return part ? Number(part[1]) : null;
}

// Agent n's `## ` section of the record's file: n 0 is the main session.
function agentSection(lines: string[], n: number): string[] | null {
  const starts = lines.flatMap((line, i) => (line.startsWith('## ') && line !== '## Summary' ? [i] : []));
  const start = starts[n];
  if (start === undefined) return null;
  const section = lines.slice(start, starts[n + 1] ?? lines.length);
  while (section.length && section[section.length - 1] === '') section.pop();
  return section;
}

// With the session's files gone from the VM, the readable record the watcher attached to the card.
async function fromCard(vm: Vm, ticket: string, agentN: number | null, clean: Clean): Promise<number> {
  const prefix = ticket.slice(0, ticket.lastIndexOf('-')).toUpperCase();
  const none = () => {
    vm.err(`no build of ${ticket} found`);
    return 1;
  };
  let code = 1;
  const check = await kaneoCheck(vm, undefined, async (session, _projects, seen) => {
    const { boards } = resolveWatchList(readWatchSettings({ home: vm.home }).watch, seen);
    const board = boards.find((b) => b.slug.toUpperCase() === prefix);
    if (!board) return void none();
    const fetch: typeof vm.fetch = (input, init) =>
      vm.fetch(input, { ...init, signal: AbortSignal.any([vm.signal, ...(init?.signal ? [init.signal] : [])]) });
    const client = createClient({ ...session, fetch, sleep: vm.sleep });
    const kaneo = createBoard({ client, projectId: board.id, workspaceId: board.workspaceId, fetch, session });
    const card = await kaneo.getCard(ticket).catch(() => null);
    const sessions = card ? cardSessions(await kaneo.comments(card)) : [];
    if (!sessions.length) return void none();
    const attached = sessions.findLast((s) => s.why === null);
    const listed = sessions.map(
      (s) => `${s.id} (${s.why === null ? 'readable record' : `no readable record: ${s.why}`})`,
    );
    if (sessions.length > 1) vm.out(clean(`sessions on the card, oldest first: ${listed.join(', ')}`));
    if (!attached) {
      const [only] = sessions;
      vm.err(
        sessions.length === 1
          ? `${only.id} has no readable record on the card (${only.why})`
          : `no session of ${ticket} has a readable record on the card`,
      );
      return;
    }
    if (sessions.length > 1) vm.out(`showing ${attached.id}, the latest with a readable record`);
    const parts: Buffer[] = [];
    for (const link of attached.links) parts.push(await kaneo.download(link.url));
    let lines = Buffer.concat(parts).toString('utf8').split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    if (agentN !== null && lines.some((line) => CUT_NOTE.test(line))) {
      vm.err(`${attached.id}'s record on the card was cut to fit Kaneo, so its agents can't be numbered`);
      return;
    }
    if (agentN !== null) {
      const section = agentSection(lines, agentN);
      if (!section) {
        vm.err(`there is no agent ${agentN} in ${attached.id}'s record`);
        return;
      }
      lines = section;
    }
    lines.forEach((line) => vm.out(clean(line)));
    code = 0;
  });
  if (!check.seen) {
    none();
    printChecks(vm, [check]);
  }
  return code;
}

// `treeLimitBytes`: the size past which a session is not read, the watcher's.
export function sessionCommand({ treeLimitBytes = TREE_LIMIT_BYTES } = {}): Command {
  return {
    name: 'session',
    summary: "Show a build's readable record, live.",
    runsOnMac: true,
    help: `Usage: temper session [<ticket> | --list | <number>] [--agent <n>]

Show what a build's agents said and did, one line per message, tool call and
result, as the readable record the watcher attaches to the card.

  temper session           The build that is running. With several, lists them to pick from.
  temper session <ticket>  That card's latest session, such as temper session LINK-20.
                           When the card has others, it lists them by number first.
  temper session --list    Numbers the 20 most recent builds, as temper tree --list does.
  temper session <number>  Opens that build from the list.
  --agent <n>              Only agent <n>, counted as temper tree draws them, from 1.

A running build shows every agent's lines in time order, each named by its agent.
In a terminal it then prints the new lines every 2 s until the build ends; Ctrl-C
stops watching. A finished build, or output that isn't a terminal, is printed once.
A finished build comes with its summary first, then each agent's lines.

On the VM, the watcher's secrets are redacted from every line: AI Snr Dev's
password, the Kaneo key in ~/.config/temper/kaneo and the GitHub token. The keys
the watcher makes for each card live only in its memory and are deleted when the
card's session ends, so they can't be redacted here. When a card's session files
are gone from the VM, it prints the readable record the watcher attached to the
card instead: the latest session's that has one, after listing every session on
the card and saying which have none.

A session over the watcher's size limit (200 MB of logs) is not read.

It also runs on a Mac, from inside a git repo: there it shows the builds of that
repo and its worktrees, unredacted. Card builds run on the watcher VM, so a ticket
works only there.`,
    async run(args, vm) {
      const { ask, agent } = parse(args);
      if (ask.kind === 'ticket' && vm.platform === 'darwin') {
        vm.err(`card builds run on the watcher VM: run temper session ${ask.ticket} there`);
        return 1;
      }
      const all = await placeBuilds(vm, 'session');
      if (typeof all === 'string') {
        vm.err(all);
        return 1;
      }
      if (ask.kind === 'ticket' && !ticketBuilds(all, ask.ticket).length) {
        return fromCard(vm, ask.ticket, agent, await cleaner(vm));
      }
      const build = await chooseBuild(vm, ask, all, 'session');
      if (typeof build === 'number') return build;
      if (ask.kind === 'ticket') otherSessions(vm, all, ask.ticket);
      const ref = ask.kind === 'ticket' ? ask.ticket : String(recentBuilds(all).indexOf(build) + 1);
      return show(vm, build, agent, ref, await cleaner(vm), treeLimitBytes);
    },
  };
}

export const session = sessionCommand();
