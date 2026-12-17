// The one reader of the Kaneo credentials file. Messages never hold the key.
import { existsSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const KEY_FILE_REL = '.config/temper/kaneo';

export class KeyFileError extends Error {
  constructor(message) {
    super(message);
    this.name = 'KeyFileError';
  }
}

export const BOT_FILE_REL = '.config/temper/kaneo-bot';

export const keyFilePath = (home = os.homedir()) => path.join(home, KEY_FILE_REL);
export const botFilePath = (home = os.homedir()) => path.join(home, BOT_FILE_REL);

const CREATE = [
  'Create it in a shell (the key prompt is hidden):',
  '',
  '  umask 077; mkdir -p ~/.config/temper',
  '  read -rs KEY && printf \'url=<your Kaneo URL>\\nkey=%s\\n\' "$KEY" > ~/.config/temper/kaneo; unset KEY',
].join('\n');

const CREATE_BOT = [
  'Create it in a shell (the password prompt is hidden):',
  '',
  '  umask 077; mkdir -p ~/.config/temper',
  '  read -rs PW && printf \'url=<your Kaneo URL>\\nemail=ai-snr-dev@gatebolt.com\\npassword=%s\\n\' "$PW" > ~/.config/temper/kaneo-bot; unset PW',
].join('\n');

// shownName is how messages name the file; create is the how-to appended when it is missing.
function readValues(file, shownName, create) {
  let mode;
  try {
    mode = statSync(file).mode; // follows a symlink, so the mode is the target's
  } catch {
    throw new KeyFileError(`temper needs the Kaneo file ${shownName}, and it is missing.${create ? `\n${create}` : ''}`);
  }
  if (mode & 0o077) {
    throw new KeyFileError(`${shownName} is mode 0${(mode & 0o777).toString(8)}, and anyone else on this machine `
      + `could read it. Run: chmod 600 ${shownName}`);
  }
  const values = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const text = line.trim();
    if (!text || text.startsWith('#')) continue;
    const eq = text.indexOf('=');
    if (eq > 0) values[text.slice(0, eq).trim()] = text.slice(eq + 1).trim();
  }
  return values;
}

function requireLines(values, names, shownName, create) {
  for (const name of names) {
    if (!values[name]) throw new KeyFileError(`${shownName} has no ${name}= line.${create ? `\n${create}` : ''}`);
  }
}

const trimUrl = (url) => url.replace(/\/+$/, '');

function readKeyAt(file, shownName, create) {
  const values = readValues(file, shownName, create);
  requireLines(values, ['url', 'key'], shownName, create);
  return { url: trimUrl(values.url), key: values.key };
}

export function readKaneoKey({ home = os.homedir() } = {}) {
  return readKeyAt(keyFilePath(home), `~/${KEY_FILE_REL}`, CREATE);
}

export function readBotLogin({ home = os.homedir() } = {}) {
  const shown = `~/${BOT_FILE_REL}`;
  const values = readValues(botFilePath(home), shown, CREATE_BOT);
  requireLines(values, ['url', 'email', 'password'], shown, CREATE_BOT);
  return { url: trimUrl(values.url), email: values.email, password: values.password };
}

// The bot= line of the user's key file names the bot account; null when there is none.
export function readBotEmail({ home = os.homedir() } = {}) {
  if (!existsSync(keyFilePath(home))) return null;
  return readValues(keyFilePath(home), `~/${KEY_FILE_REL}`, CREATE).bot || null;
}

// A card session's own key file wins, then the hand-off variables, then the user's file.
export function kaneoCredentials({ env = process.env, home = os.homedir() } = {}) {
  if (env.TEMPER_KANEO_KEY_FILE) return readKeyAt(env.TEMPER_KANEO_KEY_FILE, env.TEMPER_KANEO_KEY_FILE);
  if (env.TEMPER_KANEO_URL && env.TEMPER_KANEO_TOKEN) {
    return { url: env.TEMPER_KANEO_URL, key: env.TEMPER_KANEO_TOKEN };
  }
  return readKaneoKey({ home });
}
