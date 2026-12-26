const USUAL_MARKER_SIZE = 7;
const MARKER_LINE = /^(<+(?= )|=+(?=\r?$)|>+(?= ))( (?:HEAD|ours)\b)?/gm;

// The repo can ask for markers of any size, and the merge itself can change that or rename the file it was asked for.
// So a short marker is known by its label or by the line between the two sides, never by the size asked for now.
export function hasConflictMarkers(text: string): boolean {
  const opened = new Set<number>();
  const inConflict = new Set<number>();
  for (const [, marker, label] of asciiOf(text).matchAll(MARKER_LINE)) {
    const size = marker.length;
    if (marker.startsWith('<')) {
      opened.add(size);
      if (size >= USUAL_MARKER_SIZE || label !== undefined) inConflict.add(size);
    } else if (marker.startsWith('=')) {
      if (opened.has(size)) inConflict.add(size);
    } else if (inConflict.has(size)) return true;
  }
  return false;
}

// UTF-16 read as UTF-8 has a NUL beside each of git's characters, and starts with bytes that are no character.
const asciiOf = (text: string) => text.replaceAll('\0', '').replaceAll('\uFFFD', '');
