// The Tech lead's plan.md: one `### Task N: name` heading, then fixed Model and Files lines. Pure parsing.
import type { PlanTask, Tier } from './types.ts';

const TIERS: Tier[] = ['basic', 'standard', 'strong'];
const HEAD = /^### Task (\d+):\s*(.+?)\s*$/;

function parseTask(n: number, name: string, lines: string[]): PlanTask | { error: string } {
  const label = `Task ${n}`;
  const model = lines.map((l) => /^- Model:\s*(.*)$/.exec(l)).find(Boolean);
  if (!model) return { error: `${label} has no "- Model: <basic|standard|strong> — <reason>" line` };
  const [, word, reason = ''] = /^(\S+)\s*(?:[—–-]+\s*(.*))?$/.exec(model[1].trim()) ?? [];
  const tier = (word ?? '').toLowerCase();
  if (!TIERS.includes(tier as Tier))
    return {
      error: `${label} names the unknown tier ${JSON.stringify(word ?? '')}; plans name a tier: ${TIERS.join('|')}`,
    };
  const files = lines.map((l) => /^- Files:\s*(.*)$/.exec(l)).find(Boolean);
  if (!files) return { error: `${label} has no "- Files:" line` };
  const list = files[1]
    .split(',')
    .map((f) => f.trim())
    .filter(Boolean);
  return { n, name, tier: tier as Tier, reason: reason.trim(), files: list };
}

export function parsePlan(md: string): { tasks: PlanTask[] } | { error: string } {
  const sections: { n: number; name: string; lines: string[] }[] = [];
  for (const line of md.split('\n')) {
    const h = HEAD.exec(line);
    if (h) sections.push({ n: Number(h[1]), name: h[2], lines: [] });
    else sections.at(-1)?.lines.push(line);
  }
  if (!sections.length) return { error: 'the plan has no "### Task N: <name>" headings' };
  const tasks: PlanTask[] = [];
  for (const s of sections) {
    const t = parseTask(s.n, s.name, s.lines);
    if ('error' in t) return t;
    tasks.push(t);
  }
  return { tasks };
}
