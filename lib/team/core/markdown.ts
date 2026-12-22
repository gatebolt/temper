// A backtick later on the line makes it inline code, not a fence.
const FENCE = /^\s*(`{3,}(?!.*`)|~{3,})(.*)$/;

export function withoutFencedBlocks(lines: readonly string[]): string[] {
  const kept: string[] = [];
  let open: string | null = null;
  for (const line of lines) {
    const [, fence, rest] = FENCE.exec(line) ?? [];
    if (open === null) {
      if (fence === undefined) kept.push(line);
      else open = fence;
    } else if (fence?.startsWith(open) && rest.trim() === '') open = null;
  }
  return kept;
}
