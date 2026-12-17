// A card description's `## <heading>` section, up to the next heading of its level or above.
export function sectionOf(description, heading) {
  const lines = description.split('\n');
  const start = lines.findIndex((l) => new RegExp(`^##\\s+${heading}\\s*$`, 'i').test(l));
  if (start < 0) return { lines, start, end: -1 };
  const next = lines.findIndex((l, i) => i > start && /^#{1,2}\s/.test(l));
  return { lines, start, end: next < 0 ? lines.length : next };
}
