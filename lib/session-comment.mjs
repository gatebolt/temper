import { MARKER } from './board.mjs';
import { sessionFigures } from './time-cost.mjs';

const FILES_SHOWN = 20;
const iso = (ms) => new Date(ms).toISOString();

function filesLine(files) {
  const more = files.length - FILES_SHOWN;
  return `Files changed: ${files.length}${files.length ? `: ${files.slice(0, FILES_SHOWN).join(', ')}` : ''}`
    + (more > 0 ? ` and ${more} more` : '');
}

function keyLine(k) {
  return `Keys: ${k.name} (id ${k.id}, starts ${k.start}) ${iso(k.createdAt)} → ${k.deletedAt == null ? 'not deleted' : iso(k.deletedAt)}`;
}

function transcriptLine(transcript) {
  if (transcript?.links?.length) return `Transcript: ${transcript.links.map((l) => `[${l.name}](${l.url})`).join(', ')}`;
  return `Transcript: ${transcript?.note ?? 'none found'}`;
}

// The Result line of a `## Check verdict` comment temper posted, or null for any other comment: a session always
// comments check's verdict, but need not print a `check: verdict` progress line.
export function checkResult(content) {
  const text = String(content ?? '');
  if (!text.startsWith(MARKER)) return null;
  const verdict = /^#+ *Check verdict *$([\s\S]*)/m.exec(text.slice(MARKER.length).trimStart());
  return verdict ? /^\s*- Result: *(.+?)\s*$/m.exec(verdict[1])?.[1] ?? null : null;
}

export function sessionComment({ sessionId, outcome, ms, usage, fixRound, fixRounds, commits = [], files = [],
  verdictLine, keys = [], transcript }) {
  const { tokens, cost } = sessionFigures(usage);
  return [
    `Session ${sessionId} — ${outcome}`,
    `Time ${Math.round(ms / 60_000)} min · ${tokens} · cost ${cost} · fix round ${fixRound} of ${fixRounds}`,
    ...(commits.length ? ['Commits:', ...commits.map((c) => `${c.sha} ${c.title}`)] : ['Commits: none']),
    filesLine(files),
    `Check: ${verdictLine || 'not run'}`,
    ...(keys.length ? keys.map(keyLine) : ['Keys: none']),
    transcriptLine(transcript),
  ].join('\n');
}
