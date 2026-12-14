import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Puts an executable called `name` in `dir` that records its argv to `<dir>/<name>.calls` and exits 0.
export function fakeBin(dir, name) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, `#!/bin/sh\necho "$@" >> "${join(dir, name)}.calls"\n`);
  chmodSync(file, 0o755);
  return file;
}
