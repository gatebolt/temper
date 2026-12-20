import { agentLine, readEvents, readTree, type AgentNode, type SessionEvent } from './agent-tree.ts';
import { redact } from './events.ts';
import { partSize, withJsonForms } from './transcripts.ts';

export type RecordLine = { at: number | null; agent: string; text: string }; // agent: node id; text: mark and raw text
export type Section = { agent: AgentNode; heading: string; lines: RecordLine[] }; // heading: the node's tree line
export type Summary = {
  // agent: its short name; noResult: the call never got one, so ms runs to its log's last event
  slowest: { call: string; ms: number; agent: string; noResult?: true }[];
  silences: { from: number; ms: number; agent: string }[];
  timeline: { at: number; text: string }[];
};
export type SessionRecord = { sessionId: string; summary: Summary; sections: Section[] }; // main session first, then tree order

const CUT = 200;
const SUMMARY_CALL = 80;
const SLOWEST = 5;
const SILENCE_MS = 3 * 60 * 1000;
const MAX_PARTS = 5;
const PROGRESS = /^[a-z][a-z-]*: .+ — .+$/;
const COMMIT = /^\[[^\]\s]+(?: \([^)]*\))? ([0-9a-f]{7,40})\] (.+)$/m;
// Longest first, so an error result is told from a plain one.
const MARKS = ['↳ ✗', '💬', '🧠', '▶', '↳'] as const;
type Mark = (typeof MARKS)[number];

export function buildRecord(sessionFile: string, opts: { now: number }): SessionRecord {
  const tree = readTree(sessionFile);
  const nodes = [tree.root, ...tree.root.children.flatMap(depthFirst)];
  const slowest: Summary['slowest'] = [];
  const silences: Summary['silences'] = [];
  const timeline: Summary['timeline'] = [];
  const sections = nodes.map((node): Section => {
    const events = readEvents(sessionFile, node.id);
    const agent = shortName(node);
    const calls = new Map<string, Extract<SessionEvent, { kind: 'call' }>>();
    // A call that never gets a result (hung, or killed) keeps no gap from being a silence.
    const answered = new Set(events.flatMap((e) => (e.kind === 'result' ? [e.id] : [])));
    const unanswered: Extract<SessionEvent, { kind: 'call' }>[] = [];
    let last: number | null = null;
    for (const event of events) {
      if (event.at !== null) {
        // A gap with a call open is time spent on that call, which the slowest commands show.
        if (calls.size === 0 && last !== null && event.at - last > SILENCE_MS) {
          silences.push({ from: last, ms: event.at - last, agent });
        }
        last = event.at;
      }
      if (event.kind === 'say') timeline.push(...progress(event.text, event.at));
      if (event.kind === 'call') {
        if (answered.has(event.id)) calls.set(event.id, event);
        else unanswered.push(event);
      }
      if (event.kind !== 'result') continue;
      const call = calls.get(event.id);
      calls.delete(event.id);
      if (!call) continue;
      if (call.name !== 'Agent' && call.at !== null && event.at !== null) {
        slowest.push({ call: call.text, ms: event.at - call.at, agent });
      }
      if (call.name !== 'Bash') continue;
      timeline.push(...progress(event.text, event.at));
      const commit = /\bgit\b[\s\S]*\bcommit\b/.test(call.text) ? COMMIT.exec(event.text) : null;
      if (commit && event.at !== null) timeline.push({ at: event.at, text: `commit ${commit[1]} ${commit[2]}` });
    }
    for (const call of unanswered) {
      if (call.name !== 'Agent' && call.at !== null && last !== null) {
        slowest.push({ call: call.text, ms: last - call.at, agent, noResult: true });
      }
    }
    const heading = node === tree.root ? `main session ${node.name}` : agentLine(node, { now: opts.now });
    const lines = events.flatMap((event) => {
      const text = lineText(event);
      return text === null ? [] : [{ at: event.at, agent: node.id, text }];
    });
    return { agent: node, heading, lines };
  });
  slowest.sort((a, b) => b.ms - a.ms);
  silences.sort((a, b) => a.from - b.from);
  timeline.sort((a, b) => a.at - b.at);
  return { sessionId: tree.root.name, summary: { slowest: slowest.slice(0, SLOWEST), silences, timeline }, sections };
}

function depthFirst(node: AgentNode): AgentNode[] {
  return [node, ...node.children.flatMap(depthFirst)];
}

// The first word of an agent's name, at most 12 characters; `main` for the session itself.
function shortName(node: AgentNode): string {
  if (node.depth === 0) return 'main';
  return [...(node.name.trim().split(/\s+/)[0] || '?')].slice(0, 12).join('');
}

function progress(text: string, at: number | null): Summary['timeline'] {
  if (at === null) return [];
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => PROGRESS.test(line))
    .map((line) => ({ at, text: line }));
}

function lineText(event: SessionEvent): string | null {
  switch (event.kind) {
    case 'say':
      return event.text.trim() === '' ? null : `💬 ${event.text}`;
    case 'think':
      return `🧠 ${event.text}`;
    case 'call':
      return `▶ ${event.text}`;
    case 'result':
      return `${event.isError ? '↳ ✗' : '↳'} ${event.text}`;
  }
}

export function summaryLines(
  summary: Summary,
  opts: { timeZone?: string; maxTimeline?: number; maxSilences?: number },
): string[] {
  const zone = opts.timeZone ?? 'UTC';
  let silences = summary.silences;
  let more = 0;
  if (opts.maxSilences !== undefined && silences.length > opts.maxSilences) {
    const kept = new Set([...silences].sort((a, b) => b.ms - a.ms).slice(0, opts.maxSilences));
    silences = silences.filter((s) => kept.has(s));
    more = summary.silences.length - silences.length;
  }
  let timeline = summary.timeline;
  let earlier = 0;
  if (opts.maxTimeline !== undefined && timeline.length > opts.maxTimeline) {
    timeline = timeline.slice(timeline.length - opts.maxTimeline);
    earlier = summary.timeline.length - timeline.length;
  }
  const list = (items: string[]) => (items.length ? items.map((item) => `- ${item}`) : ['- none']);
  return [
    '## Summary',
    'Slowest commands:',
    ...list(
      summary.slowest.map(
        (s) => `${duration(s.ms)}${s.noResult ? ' (no result)' : ''} · ${cut(oneLine(s.call), SUMMARY_CALL)} · ${s.agent}`,
      ),
    ),
    'Silences over 3 min:',
    ...list([
      ...silences.map((s) => `${clock(s.from, zone)} · ${duration(s.ms)} · ${s.agent}`),
      ...(more ? [`… ${more} shorter`] : []),
    ]),
    'Timeline:',
    ...list([...(earlier ? [`… ${earlier} earlier`] : []), ...timeline.map((t) => `${clock(t.at, zone)} ${t.text}`)]),
  ];
}

// The record as lines: by default the file's layout, the summary and then each section under its heading.
// `interleaved` merges every section's lines by time, each named by its agent; `agent` keeps one node's lines alone.
// `head: false` leaves out the title and summary, for lines that follow ones already shown.
export function recordText(
  record: SessionRecord,
  opts: { timeZone?: string; agent?: string; interleaved?: boolean; head?: boolean },
): string[] {
  const { head, body } = textBlocks(record, opts);
  return [...head, ...body.flat()];
}

// The head is the title and summary; each body block is a heading or one event with its continuation lines, which
// a split never parts.
function textBlocks(
  record: SessionRecord,
  opts: { timeZone?: string; agent?: string; interleaved?: boolean; head?: boolean },
): { head: string[]; body: string[][] } {
  const zone = opts.timeZone ?? 'UTC';
  const head =
    opts.agent === undefined && opts.head !== false
      ? [`# Session ${record.sessionId}`, ...summaryLines(record.summary, { timeZone: zone })]
      : [];
  const sections = record.sections.filter((s) => opts.agent === undefined || s.agent.id === opts.agent);
  const body: string[][] = [];
  if (opts.interleaved) {
    const merged = sections.flatMap((section, order) => {
      let at = -Infinity; // a line with no time sorts with the line before it
      return section.lines.map((line, i) => {
        at = line.at ?? at;
        return { line, name: shortName(section.agent), key: at, order, i };
      });
    });
    merged.sort((a, b) => a.key - b.key || a.order - b.order || a.i - b.i);
    if (head.length && merged.length) body.push(['']);
    for (const { line, name } of merged) body.push(eventLines(line, zone, `${name.padEnd(12)} `));
    return { head, body };
  }
  for (const section of sections) {
    body.push([...(head.length || body.length ? [''] : []), `## ${section.heading}`]);
    for (const line of section.lines) body.push(eventLines(line, zone, ''));
  }
  return { head, body };
}

function eventLines(line: RecordLine, zone: string, name: string): string[] {
  const mark: Mark = MARKS.find((m) => line.text.startsWith(`${m} `)) ?? '💬';
  const raw = line.text.startsWith(`${mark} `) ? line.text.slice(mark.length + 1) : line.text;
  const start = `${clock(line.at, zone)} ${name}${mark} `;
  if (mark === '▶') return [start + cut(oneLine(raw), CUT)];
  if (mark === '↳' || mark === '↳ ✗') {
    const first = raw.split('\n').find((l) => l.trim() !== '');
    return [start + (first === undefined ? '(no output)' : cut(first.trimEnd(), CUT))];
  }
  const [first, ...rest] = raw.trimEnd().split('\n');
  return [start + first, ...rest.map((l) => `  ${l}`)];
}

// The record as Kaneo uploads: redacted, split into parts of at most `partSize(limit)` bytes. A split falls between
// events; only an event bigger than a part is split between its lines, and only a line bigger than a part is cut
// inside it, at a character boundary. Past MAX_PARTS only the first and last parts are kept, and the first says
// which lines were cut.
export function recordParts(
  record: SessionRecord,
  opts: { secrets: string[]; limit: number; timeZone?: string },
): { name: string; bytes: Buffer }[] {
  const forms = withJsonForms(opts.secrets);
  const clean = (text: string) => redact(text, forms, '[redacted]');
  // Raw texts are redacted before a cut can leave part of a secret behind, the rendered lines once more after.
  const { head, body } = textBlocks(redactRecord(record, clean), { timeZone: opts.timeZone });
  const blocks = [head, ...body].map((block) => block.map((line) => `${clean(line)}\n`));
  const all = blocks.flat().join('');
  const size = partSize(opts.limit);
  const id = record.sessionId;
  if (Buffer.byteLength(all) <= size) return [{ name: `${id}.log.md`, bytes: Buffer.from(all) }];

  // Part 1 keeps room for the cut note, whatever line numbers it ends up naming; so no piece is bigger than that.
  const lineCount = blocks.reduce((n, block) => n + block.length, 0);
  const room = Math.max(1, size - Buffer.byteLength(cutNote(lineCount, lineCount)));
  const pieces = blocks.flatMap((block) => {
    const text = block.join('');
    return Buffer.byteLength(text) <= room ? [text] : block.flatMap((line) => byteChunks(line, room));
  });
  const parts: string[] = [];
  let part = '';
  let used = 0;
  let cap = room;
  for (const piece of pieces) {
    const bytes = Buffer.byteLength(piece);
    if (part && used + bytes > cap) {
      parts.push(part);
      [part, used, cap] = ['', 0, size];
    }
    part += piece;
    used += bytes;
  }
  parts.push(part);

  let kept = parts;
  if (parts.length > MAX_PARTS) {
    const [first, last] = [parts[0], parts[parts.length - 1]];
    // The lines the dropped bytes touch, counted in the whole text, 1-based.
    const from = newlines(first) + 1;
    const to = newlines(all.slice(0, all.length - last.length - 1)) + 1;
    const headText = blocks[0].join('');
    const at = first.startsWith(headText) ? headText.length : first.lastIndexOf('\n') + 1;
    kept = [first.slice(0, at) + cutNote(from, to) + first.slice(at), last];
  }
  return kept.map((text, i) => ({ name: `${id}.log.part${i + 1}of${kept.length}.md`, bytes: Buffer.from(text) }));
}

function cutNote(from: number, to: number): string {
  return `(lines ${from}–${to} were cut to fit Kaneo's upload limit; the raw transcript has everything)\n`;
}

function newlines(text: string): number {
  let n = 0;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) n++;
  return n;
}

// `text` in pieces of at most `max` bytes, each cut before a UTF-8 continuation byte so no character is split.
function byteChunks(text: string, max: number): string[] {
  const bytes = Buffer.from(text);
  const chunks: string[] = [];
  for (let start = 0; start < bytes.length; ) {
    let end = Math.min(start + max, bytes.length);
    while (end > start && end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--;
    if (end === start) {
      // A character wider than `max`: it goes whole.
      end = start + 1;
      while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end++;
    }
    chunks.push(bytes.toString('utf8', start, end));
    start = end;
  }
  return chunks;
}

// The record with `clean` applied to every text in it, before any of it is cut.
export function redactRecord(record: SessionRecord, clean: (text: string) => string): SessionRecord {
  const { slowest, silences, timeline } = record.summary;
  return {
    sessionId: record.sessionId,
    summary: {
      slowest: slowest.map((s) => ({ ...s, call: clean(s.call) })),
      silences,
      timeline: timeline.map((t) => ({ ...t, text: clean(t.text) })),
    },
    sections: record.sections.map((s) => ({
      agent: s.agent,
      heading: clean(s.heading),
      lines: s.lines.map((l) => ({ ...l, text: clean(l.text) })),
    })),
  };
}

function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, ' ').trim();
}

// At most `max` characters, the last an ellipsis when anything was cut.
function cut(text: string, max: number): string {
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : text;
}

function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
}

const clocks = new Map<string, Intl.DateTimeFormat>();

function clock(at: number | null, zone: string): string {
  if (at === null) return '--:--:--';
  let format = clocks.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    clocks.set(zone, format);
  }
  return format.format(at);
}
