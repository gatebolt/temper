// The handoff file: how a role session tells the watcher what it did. Pure parsing.
import type { Handoff, Role, TaskRef } from './types.ts';

export const REQUIRED: Record<Role, string[]> = {
  'tech-lead': ['points', 'plan'],
  engineer: ['commit', 'tests'],
  reviewer: ['verdict', 'findings'],
  qa: ['level', 'result', 'criteria', 'screenshots'],
  check: ['verdict', 'findings'],
  investigator: ['path', 'affects', 'cause', 'evidence'],
};

// Keys whose value must be one of a fixed set, per role.
const CHOICES: Partial<Record<Role, Record<string, string[]>>> = {
  reviewer: { verdict: ['clean', 'blocking'] },
  check: { verdict: ['clean', 'blocking'] },
  qa: { level: ['1', '2', '3'], result: ['pass', 'fail'] },
  investigator: { path: ['A', 'B', 'C'], affects: ['this card', 'every card'] },
};

// Keys a role may leave out, whose value must be one of a fixed set when given: an Investigator of a quiet session
// says whether that session is still working.
const OPTIONAL: Partial<Record<Role, Record<string, string[]>>> = {
  investigator: { look: ['working', 'stuck'] },
};

type NameParts = { task: TaskRef; role: Role; round: number; sessionId: string };

const isRole = (s: string): s is Role => s in REQUIRED;

export const handoffName = (task: TaskRef, role: Role, round: number, sessionId: string) =>
  `${task}.${role}.r${round}.${sessionId}.md`;

export function parseHandoffName(file: string): NameParts | null {
  const name = file.split('/').pop() ?? file;
  const m = /^(\d+|card)\.([a-z-]+)\.r(\d+)\.(.+)\.md$/.exec(name);
  if (!m || !isRole(m[2])) return null;
  const task = m[1] === 'card' ? 'card' : Number(m[1]);
  const round = Number(m[3]);
  if (task === 0 || round < 1) return null;
  return { task, role: m[2], round, sessionId: m[4] };
}

type Body = Pick<Handoff, 'fields' | 'questions' | 'stuck'>;

function addItem(body: Body, key: string, item: string) {
  if (key === 'question') body.questions.push(item);
  else if (key === 'stuck') body.stuck = body.stuck ? `${body.stuck}\n${item}` : item;
  else {
    const cur = body.fields[key];
    const head = Array.isArray(cur) ? cur : cur ? [cur] : [];
    body.fields[key] = [...head, item];
  }
}

function readBody(lines: string[]): Body {
  const body: Body = { fields: {}, questions: [], stuck: null };
  let key: string | null = null;
  for (const line of lines) {
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && key) {
      addItem(body, key, item[1].trim());
      continue;
    }
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (!kv) continue;
    key = kv[1];
    const value = kv[2].trim();
    if (key === 'question') {
      if (value) body.questions.push(value);
    } else if (key === 'stuck') body.stuck = value;
    else body.fields[key] = value;
  }
  return body;
}

function check(role: Role, fields: Body['fields']): string | null {
  const missing = REQUIRED[role].filter((k) => {
    const v = fields[k];
    return v === undefined || (Array.isArray(v) ? v.length === 0 : v === '');
  });
  if (missing.length) return `a ${role} handoff is missing ${missing.join(', ')}`;
  const given = Object.entries(OPTIONAL[role] ?? {}).filter(([k]) => fields[k] !== undefined);
  for (const [k, allowed] of [...Object.entries(CHOICES[role] ?? {}), ...given]) {
    const v = fields[k];
    if (typeof v !== 'string' || !allowed.includes(v))
      return `${k} must be one of ${allowed.join('|')}, got ${JSON.stringify(v)}`;
  }
  return null;
}

export function parseHandoff(file: string, text: string): Handoff | { error: string } {
  const parts = parseHandoffName(file);
  if (!parts) return { error: `${file} is not a handoff file name` };
  const lines = text.split('\n').map((l) => l.trimEnd());
  while (lines.length && !lines.at(-1)) lines.pop();
  if (lines.at(-1)?.trim() !== 'done') return { error: `${file} has no done line at the end` };
  const body = readBody(lines.slice(0, -1));
  const bad = check(parts.role, body.fields);
  return bad ? { error: bad } : { ...parts, ...body };
}

export const handoffFor = (handoffs: Handoff[], sessionId: string): Handoff | null =>
  handoffs.find((h) => h.sessionId === sessionId) ?? null;
