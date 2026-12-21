import { COMMENT_MAX, MARKER } from './board.ts';
import type { KeyRecord } from './keys.ts';
import type { Usage } from './relay.ts';
import { summaryLines } from './session-record.ts';
import type { Summary } from './session-record.ts';
import { sessionFigures } from './time-cost.ts';

// `draw` lets the comment redraw the tree in fewer lines to fit.
export type TreeText = { lines: string[] } | { note: string } | { draw: (maxLines: number) => string[] };
// `readable`: why the readable record is not attached.
export type Transcript = { links?: { name: string; url: string }[]; note?: string; readable?: string };

const FILES_SHOWN = 20;
const TREE_LINES = 100;
// Kaneo counts the marker and the space after it.
const ROOM = COMMENT_MAX - MARKER.length - 1;
const MORE = '(more in the readable record)';
const CUT_TO_FIT = '(cut to fit)';
const READABLE_NAME = /\.log\.(?:part\d+of\d+\.)?md$/;
const iso = (ms: number | string) => new Date(ms).toISOString();

function filesLine(files: string[]) {
  const more = files.length - FILES_SHOWN;
  return `Files changed: ${files.length}${files.length ? `: ${files.slice(0, FILES_SHOWN).join(', ')}` : ''}`
    + (more > 0 ? ` and ${more} more` : '');
}

function keyLine(k: KeyRecord) {
  return `Keys: ${k.name} (id ${k.id}, starts ${k.start}) ${iso(k.createdAt)} → ${k.deletedAt == null ? 'not deleted' : iso(k.deletedAt)}`;
}

function treeLines(tree: TreeText | null | undefined, maxLines: number) {
  if (!tree) return [];
  if ('note' in tree) return [`Agents: tree not drawn — ${tree.note}`];
  let lines: string[];
  try {
    lines = 'lines' in tree ? tree.lines : tree.draw(maxLines);
  } catch (err) {
    return [`Agents: tree not drawn — ${String((err as Error)?.message ?? err).split('\n')[0]}`];
  }
  return lines.length ? ['Agents:', '```', ...lines, '```'] : [];
}

type Cut = { maxTimeline?: number; maxSilences?: number };

// `attached`: the readable record is linked, so what the summary leaves out can be found there.
function summaryBlock(summary: Summary | null | undefined, cut: Cut, attached: boolean) {
  if (!summary || !(summary.slowest.length || summary.silences.length || summary.timeline.length)) return [];
  const lines = summaryLines(summary, { timeZone: 'UTC', ...cut }).filter((l) => l !== '## Summary');
  const cutShort = (cut.maxTimeline ?? Infinity) < summary.timeline.length || (cut.maxSilences ?? Infinity) < summary.silences.length;
  return ['Summary:', '```', ...lines, '```', ...(cutShort ? [attached ? MORE : CUT_TO_FIT] : [])];
}

function transcriptLine(transcript?: Transcript | null) {
  const readable = transcript?.readable ? `; readable record not attached — ${transcript.readable}` : '';
  if (transcript?.links?.length) return `Transcript: ${transcript.links.map((l) => `[${l.name}](${l.url})`).join(', ')}${readable}`;
  return `Transcript: ${transcript?.note ?? 'none found'}`;
}

// The Result line of a `## Check verdict` comment temper posted, or null for any other comment: a session always
// comments check's verdict, but need not print a `check: verdict` progress line.
export function checkResult(content: unknown) {
  const text = String(content ?? '');
  if (!text.startsWith(MARKER)) return null;
  const verdict = /^#+ *Check verdict *$([\s\S]*)/m.exec(text.slice(MARKER.length).trimStart());
  return verdict ? /^\s*- Result: *(.+?)\s*$/m.exec(verdict[1])?.[1] ?? null : null;
}

// Fitted under Kaneo's comment limit, so `postComment` never has to cut it: the summary's timeline gives way first,
// then its silences, then the tree is redrawn in fewer lines, and last the commits list is cut short.
export function sessionComment({ sessionId, outcome, ms, usage, fixRound, fixRounds, versions, warning, commits = [], files = [],
  verdictLine, keys = [], transcript, tree, summary }: {
  sessionId: string; outcome: string; ms: number; usage?: Usage | null; fixRound: number; fixRounds: number;
  versions?: string; warning?: string | null; commits?: { sha: string; title: string }[]; files?: string[]; verdictLine?: string | null; keys?: KeyRecord[];
  transcript?: Transcript | null; tree?: TreeText | null; summary?: Summary | null;
}) {
  const { tokens, cost } = sessionFigures(usage);
  const attached = !transcript?.readable && !!transcript?.links?.some((l) => READABLE_NAME.test(l.name));
  const render = ({ treeMax = TREE_LINES, commitsShown = commits.length, ...cut }: Cut & { treeMax?: number; commitsShown?: number }) => [
    `Session ${sessionId} — ${outcome}`,
    `Time ${Math.round(ms / 60_000)} min · ${tokens} · cost ${cost} · fix round ${fixRound} of ${fixRounds}`,
    ...treeLines(tree, treeMax),
    ...summaryBlock(summary, cut, attached),
    ...(versions ? [versions] : []),
    ...(warning ? [warning] : []),
    ...(commits.length ? ['Commits:', ...commits.slice(0, commitsShown).map((c) => `${c.sha} ${c.title}`),
      ...(commitsShown < commits.length ? [`… ${commits.length - commitsShown} more`] : [])] : ['Commits: none']),
    filesLine(files),
    `Check: ${verdictLine || 'not run'}`,
    ...(keys.length ? keys.map(keyLine) : ['Keys: none']),
    transcriptLine(transcript),
  ].join('\n');

  // A line at a time, so no more is cut than the limit needs.
  const fits = (text: string) => text.length <= ROOM;
  let cut: Cut & { treeMax?: number; commitsShown?: number } = {};
  let text = render(cut);
  const shrink = (key: keyof typeof cut, from: number, to: number) => {
    for (let n = from - 1; n >= to && !fits(text); n--) text = render(cut = { ...cut, [key]: n });
  };
  shrink('maxTimeline', summary?.timeline.length ?? 0, 0);
  shrink('maxSilences', summary?.silences.length ?? 0, 0);
  shrink('treeMax', TREE_LINES, 1);
  shrink('commitsShown', commits.length, 0);
  return text;
}

// The lines a role session's comment carries below its own: the versions it ran with, a mid-session update, its
// summary, the Kaneo keys it held and where its transcript is. Fitted like sessionComment: the summary gives way first.
export function sessionNotes({ versions, warning, keys = [], transcript, summary, room = ROOM }: {
  versions?: string; warning?: string | null; keys?: KeyRecord[]; transcript?: Transcript | null;
  summary?: Summary | null; room?: number;
}) {
  const attached = !transcript?.readable && !!transcript?.links?.some((l) => READABLE_NAME.test(l.name));
  const render = (cut: Cut) => [
    ...summaryBlock(summary, cut, attached),
    ...(versions ? [versions] : []),
    ...(warning ? [warning] : []),
    ...(keys.length ? keys.map(keyLine) : ['Keys: none']),
    transcriptLine(transcript),
  ];
  let cut: Cut = {};
  let lines = render(cut);
  const fits = () => lines.join('\n').length <= room;
  for (let n = (summary?.timeline.length ?? 0) - 1; n >= 0 && !fits(); n--) lines = render(cut = { ...cut, maxTimeline: n });
  for (let n = (summary?.silences.length ?? 0) - 1; n >= 0 && !fits(); n--) lines = render(cut = { ...cut, maxSilences: n });
  return lines;
}
