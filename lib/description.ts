// A card description's `## <heading>` section, up to the next heading of its level or above.
export function sectionOf(description: string, heading: string) {
  const lines = description.split('\n');
  const start = lines.findIndex((l: string) => new RegExp(`^##\\s+${heading}\\s*$`, 'i').test(l));
  if (start < 0) return { lines, start, end: -1 };
  const next = lines.findIndex((l: string, i: number) => i > start && /^#{1,2}\s/.test(l));
  return { lines, start, end: next < 0 ? lines.length : next };
}

export function sectionText(description: string, heading: string) {
  const { lines, start, end } = sectionOf(description, heading);
  return start < 0 ? '' : lines.slice(start + 1, end).join('\n').trim();
}

export function withSection(description: string, heading: string, text: string): string {
  const section = [`## ${heading}`, '', ...text.split('\n')];
  const { lines, start, end } = sectionOf(description, heading);
  if (start < 0) return [...(description.trim() ? [description.trimEnd(), ''] : []), ...section].join('\n');
  const after = lines.slice(end);
  return [...lines.slice(0, start), ...section, ...(after.length > 0 ? ['', ...after] : [])].join('\n');
}
