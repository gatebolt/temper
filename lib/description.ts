// A card description's `## <heading>` section, up to the next heading of its level or above.
export function sectionOf(description: string, heading: string) {
  const lines = description.split('\n');
  const start = lines.findIndex((l: string) => new RegExp(`^##\\s+${heading}\\s*$`, 'i').test(l));
  if (start < 0) return { lines, start, end: -1 };
  const next = lines.findIndex((l: string, i: number) => i > start && /^#{1,2}\s/.test(l));
  return { lines, start, end: next < 0 ? lines.length : next };
}

// The description with its `## <heading>` section's body set to `body`: replaced where it is, else added at the end.
export function withSection(description: string, heading: string, body: string) {
  const { lines, start, end } = sectionOf(description, heading);
  if (start < 0) return [...(description.trim() ? [description.trimEnd(), ''] : []), `## ${heading}`, '', body].join('\n');
  const rest = lines.slice(end);
  return [...lines.slice(0, start + 1), '', body, ...(rest.length ? ['', ...rest] : [])].join('\n');
}
