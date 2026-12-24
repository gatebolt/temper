// The one place that knows each secret: what to ask, how to test it, where it is kept and how the old one is revoked.
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { botEmailProblem, botFilePath, botTempOf, readKaneoKey } from '../keyfile.ts';
import { isRepo } from '../paths.ts';
import {
  LOGOUT_FIX,
  NO_BOARD,
  TOKENS_URL,
  TOKEN_PERMISSIONS,
  githubChecks,
  kaneoCheck,
  watchedBoards,
  publicNote,
  repoAccess,
  savedLogin,
  storedToken,
} from './checks.ts';
import type { BotLogin, Check, LinkedProject } from './checks.ts';
import type { Vm } from './context.ts';
import { writeWhole } from './disk.ts';
import { asService, whyFailed } from './service.ts';

// `installing`: as temper install asks for it, and with the programs that the unit it writes will find.
type Options = { installing?: boolean };
// `last` is an answer that was no good, and `problem` why: only what can be wrong is asked again.
type AskOptions<T> = Options & { last?: T; problem?: Check };
export interface Secret<T> {
  id: 'github' | 'kaneo';
  // Whether a running watcher has to start again to use a new one.
  restart: boolean;
  // How to end the old one, and what to say when the new one is no other, or wasn't saved.
  revoke: string;
  same: string;
  unsaved: string;
  ask(vm: Vm, options?: AskOptions<T>): Promise<T>;
  // The first check is the secret's own: unless it is ok, the secret must not be saved. The others are what it lacks.
  // `projects` are the linked ones, when Kaneo was asked for them already: null when it couldn't say.
  test(vm: Vm, value: T, projects?: LinkedProject[] | null): Promise<Check[]>;
  save(vm: Vm, value: T, options?: Options): Promise<void>;
  // Null when there is none, or it can't be read.
  stored(vm: Vm): Promise<T | null>;
  isSame(a: T, b: T): boolean;
}

const ok = (name: string, found: string): Check => ({ name, result: 'ok', found });

async function askSecret(vm: Vm, question: string, options?: { orNone: boolean }) {
  const secret = await vm.term.secret(question, options);
  if (secret) vm.secrets.push(secret);
  return secret;
}

async function storedGithub(vm: Vm, options?: Options) {
  const found = await storedToken(vm, options);
  return 'token' in found ? found.token : null;
}

const github: Secret<string> = {
  id: 'github',
  restart: false,
  revoke: `Now delete the old token: ${TOKENS_URL}`,
  same: "It is the one that was stored already, so don't delete it.",
  unsaved: 'Nothing was saved: the old one stays in use.',
  ask(vm, { installing = false, last } = {}) {
    if (installing && last !== undefined) return askSecret(vm, '  GitHub token:');
    if (installing) {
      vm.out(`  Make a token at ${TOKENS_URL}`);
      vm.out(`  with ${TOKEN_PERMISSIONS} on each linked repo.`);
      vm.out('  Only reading can be tested, so check that it may write.');
      return askSecret(vm, '  GitHub token:');
    }
    vm.out(`The token needs ${TOKEN_PERMISSIONS} on each linked repo.`);
    vm.out('Only reading can be tested, so check that it may write.');
    return askSecret(vm, 'Paste the new GitHub token:');
  },
  async test(vm, token, known) {
    const projects = known === undefined ? watchedBoards(vm, await kaneoCheck(vm)).boards : known;
    // A project's wrong GitHub: line says nothing about the token.
    const linked = projects && projects.filter((p) => isRepo(p.github));
    const [own, ...others] = await githubChecks(vm, linked, { token });
    if (own.result !== 'ok') return [own];
    const works = (found: string): Check => ({ ...ok('github', found), account: own.account });
    const lacking = others.filter((c) => c.result !== 'ok' && (c.access === 'none' || c.access === 'unknown'));
    const rest = [...others.filter((c) => c.name === 'github expiry'), ...lacking];
    if (!linked) {
      return [works("works, but the linked repos weren't checked: Kaneo couldn't be read"), ...rest];
    }
    const access = repoAccess(others);
    if (!access.linked) return [works('works. No repo is linked yet, so none was checked'), ...rest];
    if (!access.confirmed && others.some((c) => c.access === 'unknown')) {
      const none = "it works, but GitHub didn't say whether it can read the linked repos";
      return [{ name: 'github', result: 'warning', found: none }, ...rest];
    }
    if (!access.confirmed && access.linked > access.public) {
      const none = `it can read none of the linked repos${access.public ? ' but the public ones' : ''}`;
      return [{ name: 'github', result: 'broken', found: none, refused: true }, ...rest];
    }
    const one = access.linked === 1 ? 'can read the linked repo' : `can read all ${access.linked} linked repos`;
    const all = access.confirmed === access.linked;
    const some = access.confirmed ? `can read ${access.confirmed} of ${access.linked} linked repos` : 'works';
    return [works(`${all ? one : some}${publicNote(others)}`), ...rest];
  },
  async save(vm, token, options) {
    // Not gh's own keyring, which the watcher's service can't open.
    const args = ['auth', 'login', '--hostname', 'github.com', '--with-token', '--insecure-storage'];
    const r = await asService(vm, options).run('gh', args, { input: `${token}\n`, timeoutMs: 30_000 });
    if (r.status !== 0) {
      throw new Error(`gh couldn't store the token: ${whyFailed(r)}`);
    }
    if ((await storedGithub(vm, options)) !== token) {
      const fix = options?.installing ? LOGOUT_FIX.install : LOGOUT_FIX.rotate;
      throw new Error(`gh took the token but still gives another one: ${fix}`);
    }
  },
  stored: (vm) => storedGithub(vm),
  isSame: (a, b) => a === b,
};

// As it is saved, or null when it isn't one to send a password to.
function kaneoUrl(text: string): string | null {
  if (!URL.canParse(text)) return null;
  const { protocol, username, password, origin, pathname } = new URL(text);
  if (!['http:', 'https:'].includes(protocol) || username || password) return null;
  return `${origin}${pathname}`.replace(/\/+$/, '');
}

// The user's own key, which the watcher used before it had a sign-in. It can still be in the logs.
function ownKey(vm: Vm) {
  try {
    const own = readKaneoKey({ home: vm.home });
    vm.secrets.push(own.key);
    return own;
  } catch {
    return null;
  }
}

async function storedKaneo(vm: Vm): Promise<BotLogin | null> {
  ownKey(vm);
  const saved = savedLogin(vm);
  if ('result' in saved) return null;
  vm.secrets.push(saved.password);
  return saved;
}

// Asks until `read` takes the answer, which is `known` for an empty one.
async function askFor(vm: Vm, what: string, known: string, read: (answer: string) => { value: string } | string) {
  for (;;) {
    const given = read((await vm.term.ask(`  ${what}${known ? ` [${known}]` : ''}:`)) || known);
    if (typeof given !== 'string') return given.value;
    vm.err(`  ${given}`);
  }
}

// Each role signs in when it starts.
const CHANGE_PASSWORD_IN_ORDER = `Change AI Snr Dev's password in this order, or the card being built stops and goes to Blocked:
  1. temper pause
  2. Wait until temper status says "Building: nothing".
  3. Change the password in Kaneo.
  4. Type it here.
  5. temper resume`;

const kaneo: Secret<BotLogin> = {
  id: 'kaneo',
  restart: true,
  revoke: 'The old password no longer works: Kaneo keeps only one.',
  same: 'It is the one that was stored already.',
  unsaved: "Nothing was saved. If the password was changed in Kaneo, the watcher can't sign in until this succeeds.",
  async ask(vm, { installing = false, last, problem } = {}) {
    const stored = await storedKaneo(vm);
    if (!installing) {
      if (!stored) throw new Error("there is no sign-in to change AI Snr Dev's password in: run temper install");
      vm.out(CHANGE_PASSWORD_IN_ORDER);
      return { ...stored, password: await askSecret(vm, "AI Snr Dev's new password:") };
    }
    if (!last) {
      vm.out("  The watcher signs in to Kaneo as an account of its own, AI Snr Dev. Make it in Kaneo's");
      vm.out('  admin panel, with an email address of its own that is marked verified there.');
    }
    // Whoever waits for the hidden question again would type the password at one that shows it.
    if (last && !problem?.isAddress) {
      const question = "  AI Snr Dev's password, or press Enter to change the email or URL:";
      const password = await askSecret(vm, question, { orNone: true });
      if (password) return { ...last, password };
    }
    const known = last ?? stored;
    const url = await askFor(vm, 'Kaneo URL', kaneoUrl((known ?? ownKey(vm))?.url ?? '') ?? '', (answer) => {
      const value = kaneoUrl(answer);
      return value ? { value } : 'Give a URL that starts with https:// or http://, without a password in it.';
    });
    const email = await askFor(
      vm,
      "AI Snr Dev's email",
      known?.email ?? '',
      (value) => botEmailProblem(value) ?? { value },
    );
    return { url, email, password: await askSecret(vm, "  AI Snr Dev's password:") };
  },
  async test(vm, value) {
    const check = await kaneoCheck(vm, value);
    const { projects, bot } = check;
    if (!projects || !bot) return [check];
    const boards = `, ${projects.length || 'no'} linked board${projects.length === 1 ? '' : 's'}`;
    return [
      { ...ok('kaneo', `signed in as ${bot.name}${bot.isMember ? boards : NO_BOARD}`), projects, seen: check.seen },
    ];
  },
  async save(vm, { url, email, password }) {
    const file = botFilePath(vm.home);
    const folder = dirname(file);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    chmodSync(folder, 0o700);
    // A killed run can have left its own, with a secret in it. One name for all, so that this clears it.
    const options = { temp: botTempOf(file), mode: 0o600, flush: true };
    writeWhole(file, `url=${url}\nemail=${email}\npassword=${password}\n`, options);
  },
  stored: storedKaneo,
  isSame: (a, b) => a.password === b.password,
};

export const SECRETS = { github, kaneo };
