import { MARKER } from './board.ts';
import type { KeyRecord } from './keys.ts';
import type { Usage } from './relay.ts';
import { sessionFigures } from './time-cost.ts';

export type TreeText = { lines: string[] } | { note: string };
export type Transcript = { links?: { name: string; url: string }[]; note?: string };

const FILES_SHOWN = 20;
const iso = (ms: number | string) => new Date(ms).toISOString();

function filesLine(files: string[]) {
  const more = files.length - FILES_SHOWN;
  return `Files changed: ${files.length}${files.length ? `: ${files.slice(0, FILES_SHOWN).join(', ')}` : ''}`
    + (more > 0 ? ` and ${more} more` : '');
}

function keyLine(k: KeyRecord) {
  return `Keys: ${k.name} (id ${k.id}, starts ${k.start}) ${iso(k.createdAt)} → ${k.deletedAt == null ? 'not deleted' : iso(k.deletedAt)}`;
}

function treeLines(tree?: TreeText | null) {
  if (!tree) return [];
  // A session that ran no agents has nothing to draw.
  if ('lines' in tree && !tree.lines.length) return [];
  if ('note' in tree) return [`Agents: tree not drawn — ${tree.note}`];
  return ['Agents:', '```', ...tree.lines, '```'];
}

function transcriptLine(transcript?: Transcript | null) {
  if (transcript?.links?.length) return `Transcript: ${transcript.links.map((l) => `[${l.name}](${l.url})`).join(', ')}`;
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

export function sessionComment({ sessionId, outcome, ms, usage, fixRound, fixRounds, versions, warning, commits = [], files = [],
  verdictLine, keys = [], transcript, tree }: {
  sessionId: string; outcome: string; ms: number; usage?: Usage | null; fixRound: number; fixRounds: number;
  versions?: string; warning?: string | null; commits?: { sha: string; title: string }[]; files?: string[]; verdictLine?: string | null; keys?: KeyRecord[];
  transcript?: Transcript | null; tree?: TreeText | null;
}) {
  const { tokens, cost } = sessionFigures(usage);
  return [
    `Session ${sessionId} — ${outcome}`,
    `Time ${Math.round(ms / 60_000)} min · ${tokens} · cost ${cost} · fix round ${fixRound} of ${fixRounds}`,
    ...treeLines(tree),
    ...(versions ? [versions] : []),
    ...(warning ? [warning] : []),
    ...(commits.length ? ['Commits:', ...commits.map((c) => `${c.sha} ${c.title}`)] : ['Commits: none']),
    filesLine(files),
    `Check: ${verdictLine || 'not run'}`,
    ...(keys.length ? keys.map(keyLine) : ['Keys: none']),
    transcriptLine(transcript),
  ].join('\n');
}
