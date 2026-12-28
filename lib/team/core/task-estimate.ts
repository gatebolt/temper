import { percentOf } from './memory-limit.ts';
import type { PlanTask } from './plan.ts';

// What the smallest Engineer sessions used on practice cards.
const SMALLEST_SESSION = 45_000;
const BYTES_PER_TOKEN = 4;

export function estimatedTokens(bytesOfFiles: number): number {
  return SMALLEST_SESSION + bytesOfFiles / BYTES_PER_TOKEN;
}

export function estimateInWords(task: number, tokens: number, limit: number): string {
  const size = `Task ${task}: ~${Math.round(tokens / 1000)}k, ${percentOf(limit, tokens)}%`;
  return tokens > limit ? `${size}, more than one session holds` : size;
}

// `sizes` in bytes, by path. A file that is not there yet counts as nothing. Null without a task.
export function estimatesInWords(
  tasks: readonly PlanTask[],
  sizes: ReadonlyMap<string, number>,
  limit: number,
): string | null {
  if (tasks.length === 0) return null;
  const estimates = tasks.map(({ n, files }) => {
    const bytes = files.reduce((sum, file) => sum + (sizes.get(file) ?? 0), 0);
    return estimateInWords(n, estimatedTokens(bytes), limit);
  });
  return [`Estimated size of each task, in percent of the limit of ${limit} tokens`, ...estimates].join('\n  - ');
}
