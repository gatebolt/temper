import type { Card } from '../board.ts';
import { clearTreeCache, readTree, sessionBytes } from '../agent-tree.ts';
import type { AgentNode, NowCall } from '../agent-tree.ts';
import { findTranscript } from '../transcripts.ts';
import type { CardRun, Options } from './types.ts';

// The line the watcher posts while a session is quiet: the deepest running agent's open call, or `still working`.
// Never throws, and leaves no tree cache behind: it runs inside supervise.
export function quietLine(o: Options, card: Card, run: CardRun): string {
  const step = run.lastLine?.slice(card.ticket.length + 1).split(' — ')[0] ?? 'card: session';
  const minutes = (since: number) => Math.max(0, Math.round((o.now() - since) / 60000));
  const working = `${card.ticket} ${step} — still working (${minutes(run.lastLineAt as number)} min since last line)`;
  try {
    const file = findTranscript(o.env.HOME ?? o.home, run.sessionId, o.env);
    if (!file || sessionBytes(file) > o.limits.treeLimitBytes) return working;
    const now = deepestCall(readTree(file).root)?.now;
    if (!now) return working;
    let call = now.call.split('\n')[0] ?? '';
    if (call.length > 60) call = `${call.slice(0, 59)}…`;
    return `${card.ticket} ${step} — still running: ${call} (${minutes(now.since)} min)`;
  } catch {
    return working;
  } finally {
    clearTreeCache();
  }
}

// An `Agent …` call only waits on its child, so the child's own call is the one named.
function deepestCall(node: AgentNode): { now: NowCall; depth: number } | null {
  if (node.depth > 0 && node.status !== 'running') return null;
  let best = node.now && !node.now.call.startsWith('Agent ') ? { now: node.now, depth: node.depth } : null;
  for (const child of node.children) {
    const found = deepestCall(child);
    if (found && (!best || found.depth > best.depth)) best = found;
  }
  return best;
}
