type WrittenHeader = { from: string; to?: string; about?: string };

export function handoffText(
  { from, to = 'watcher', about = 'the whole card, round 1' }: WrittenHeader,
  lines: readonly string[],
): string {
  return [`from: ${from}`, `to: ${to}`, `about: ${about}`, ...lines, 'done'].join('\n');
}
