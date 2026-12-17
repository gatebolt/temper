// The one reader of the Kaneo credentials file. Messages never hold the key.
import { readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const KEY_FILE_REL = '.config/temper/kaneo';

export class KeyFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KeyFileError';
  }
}

export const keyFilePath = (home = os.homedir()) => path.join(home, KEY_FILE_REL);

const CREATE = [
  'Create it in a shell (the key prompt is hidden):',
  '',
  '  umask 077; mkdir -p ~/.config/temper',
  '  read -rs KEY && printf \'url=<your Kaneo URL>\\nkey=%s\\n\' "$KEY" > ~/.config/temper/kaneo; unset KEY',
].join('\n');

export function readKaneoKey({ home = os.homedir() } = {}) {
  const file = keyFilePath(home);
  let mode;
  try {
    mode = statSync(file).mode; // follows a symlink, so the mode is the target's
  } catch {
    throw new KeyFileError(`temper needs the Kaneo key file ~/${KEY_FILE_REL}, and it is missing.\n${CREATE}`);
  }
  if (mode & 0o077) {
    throw new KeyFileError(`~/${KEY_FILE_REL} is mode 0${(mode & 0o777).toString(8)}, and anyone else on this machine `
      + `could read the key. Run: chmod 600 ~/${KEY_FILE_REL}`);
  }
  const values: Record<string, string> = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const text = line.trim();
    if (!text || text.startsWith('#')) continue;
    const eq = text.indexOf('=');
    if (eq > 0) values[text.slice(0, eq).trim()] = text.slice(eq + 1).trim();
  }
  for (const name of ['url', 'key']) {
    if (!values[name]) throw new KeyFileError(`~/${KEY_FILE_REL} has no ${name}= line.\n${CREATE}`);
  }
  return { url: values.url.replace(/\/+$/, ''), key: values.key };
}

// The watcher hands a card session both variables; anywhere else the file is the source.
export function kaneoCredentials({ env = process.env, home = os.homedir() } = {}) {
  if (env.TEMPER_KANEO_URL && env.TEMPER_KANEO_TOKEN) {
    return { url: env.TEMPER_KANEO_URL, key: env.TEMPER_KANEO_TOKEN };
  }
  return readKaneoKey({ home });
}
