import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Puts an executable called `name` in `dir`. By default it records its argv to `<dir>/<name>.calls`
// and exits 0; pass `body` to give it a script of its own instead.
export function fakeBin(dir, name, body = `#!/bin/sh\necho "$@" >> "${join(dir, name)}.calls"\n`) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, body);
  chmodSync(file, 0o755);
  return file;
}
