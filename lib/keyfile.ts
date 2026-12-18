// The one reader of the Kaneo credentials file. Messages never hold the key.
import { existsSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const KEY_FILE_REL = '.config/temper/kaneo';

export class KeyFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KeyFileError';
  }
}

export const BOT_FILE_REL = '.config/temper/kaneo-bot';

export const keyFilePath = (home = os.homedir()) => path.join(home, KEY_FILE_REL);
export const botFilePath = (home = os.homedir()) => path.join(home, BOT_FILE_REL);
// What a new login is written to before it takes the file's place. A killed command can leave it, with the password.
export const botTempOf = (botFile: string) => `${botFile}.tmp`;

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
  '  read -rs PW && printf \'url=<your Kaneo URL>\\nemail=<bot email>\\npassword=%s\\n\' "$PW" > ~/.config/temper/kaneo-bot; unset PW',
].join('\n');

function readValues(file: string, shownName: string, create?: string) {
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
  const values: Record<string, string> = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const text = line.trim();
    if (!text || text.startsWith('#')) continue;
    const eq = text.indexOf('=');
    if (eq > 0) values[text.slice(0, eq).trim()] = text.slice(eq + 1).trim();
  }
  return values;
}

function requireLines(values: Record<string, string>, names: string[], shownName: string, create?: string) {
  for (const name of names) {
    if (!values[name]) throw new KeyFileError(`${shownName} has no ${name}= line.${create ? `\n${create}` : ''}`);
  }
}

const trimUrl = (url: string) => url.replace(/\/+$/, '');

function readKeyAt(file: string, shownName: string, create?: string) {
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

// Why an address can't be the bot's, or null. example.com, .net and .org are reserved placeholders: no account
// there gets mail.
export function botEmailProblem(email: unknown) {
  const at = /^[^\s@]+@([^\s@]+\.[^\s@]+)$/.exec(String(email ?? ''));
  if (!at) return `${JSON.stringify(email)} is not an email address`;
  if (/(^|\.)example\.(com|net|org)$/i.test(at[1])) return `${email} is a placeholder address, not AI Snr Dev's own`;
  return null;
}

// Null when the key file has no bot= line; a bot= line that isn't a real address is refused.
export function readBotEmail({ home = os.homedir() } = {}) {
  if (!existsSync(keyFilePath(home))) return null;
  const email = readValues(keyFilePath(home), `~/${KEY_FILE_REL}`, CREATE).bot || null;
  const problem = email && botEmailProblem(email);
  if (problem) throw new KeyFileError(`~/${KEY_FILE_REL}: bot=${problem}. Put AI Snr Dev's real email on that line.`);
  return email;
}

// A card session's own key file wins, then the hand-off variables, then the user's file.
export function kaneoCredentials({ env = process.env, home = os.homedir() }: { env?: NodeJS.ProcessEnv; home?: string } = {}) {
  if (env.TEMPER_KANEO_KEY_FILE) return readKeyAt(env.TEMPER_KANEO_KEY_FILE, env.TEMPER_KANEO_KEY_FILE);
  if (env.TEMPER_KANEO_URL && env.TEMPER_KANEO_TOKEN) {
    return { url: env.TEMPER_KANEO_URL, key: env.TEMPER_KANEO_TOKEN };
  }
  if (env.TEMPER_CARD) {
    throw new KeyFileError('a card session uses only its own key file (TEMPER_KANEO_KEY_FILE), never the user\'s.');
  }
  return readKaneoKey({ home });
}
