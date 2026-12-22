type WrittenHeader = { from: string; to?: string; about?: string };

export const SUMMARY = 'The work is finished as asked.';
export const SUMMARY_LINE = `summary: ${SUMMARY}`;

export function handoffText(
  { from, to = 'watcher', about = 'the whole card, round 1' }: WrittenHeader,
  lines: readonly string[],
): string {
  return [`from: ${from}`, `to: ${to}`, `about: ${about}`, SUMMARY_LINE, ...lines, 'done'].join('\n');
}
