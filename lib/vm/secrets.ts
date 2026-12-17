// The one place that knows each secret: what to ask, how to test it, where it is kept and how the old one is revoked.
import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { keyFilePath, readKaneoKey } from '../keyfile.ts';
import { isRepo } from '../paths.ts';
import {
  TOKENS_URL,
  TOKEN_PERMISSIONS,
  githubChecks,
  kaneoCheck,
  publicNote,
  repoAccess,
  storedToken,
} from './checks.ts';
import type { Check } from './checks.ts';
import type { Vm } from './context.ts';
import { asService, firstLine } from './service.ts';

// `installing`: as temper install asks for it, and with the programs that the unit it writes will find.
type Options = { installing?: boolean };
// `again`: the question alone, after an answer that was no good.
type AskOptions = Options & { again?: boolean };
export interface Secret<T> {
  id: 'github' | 'kaneo';
  // Whether a running watcher has to start again to use a new one.
  restart: boolean;
  // How to end the old one.
  revoke: string;
  ask(vm: Vm, options?: AskOptions): Promise<T>;
  // The first check is the secret's own: unless it is ok, the secret must not be saved. The others are what it lacks.
  // `kaneo` is the key that gives the linked repos, when that isn't the saved one.
  test(vm: Vm, value: T, kaneo?: KaneoKey): Promise<Check[]>;
  save(vm: Vm, value: T, options?: Options): Promise<void>;
  // Null when there is none, or it can't be read.
  stored(vm: Vm): Promise<T | null>;
  isSame(a: T, b: T): boolean;
}

const ok = (name: string, found: string): Check => ({ name, result: 'ok', found });

async function askSecret(vm: Vm, question: string) {
  const secret = await vm.term.secret(question);
  vm.secrets.push(secret);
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
  ask(vm, { installing = false, again = false } = {}) {
    if (installing && again) return askSecret(vm, '  GitHub token:');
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
  async test(vm, token, kaneo) {
    const { projects } = await kaneoCheck(vm, kaneo);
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
      throw new Error(`gh couldn't store the token: ${firstLine(r.stderr) || `it ended with ${r.status}`}`);
    }
    if ((await storedGithub(vm, options)) !== token) {
      throw new Error('gh took the token but still gives another one: temper status shows whether that works');
    }
  },
  stored: (vm) => storedGithub(vm),
  isSame: (a, b) => a === b,
};

// As it is saved, or null when it isn't one to send a key to.
function kaneoUrl(text: string): string | null {
  if (!URL.canParse(text)) return null;
  const { protocol, username, password, origin, pathname } = new URL(text);
  if (!['http:', 'https:'].includes(protocol) || username || password) return null;
  return `${origin}${pathname}`.replace(/\/+$/, '');
}

export type KaneoKey = { url: string; key: string };

async function storedKaneo(vm: Vm): Promise<KaneoKey | null> {
  try {
    const saved = readKaneoKey({ home: vm.home });
    vm.secrets.push(saved.key);
    return saved;
  } catch {
    return null;
  }
}

const kaneo: Secret<KaneoKey> = {
  id: 'kaneo',
  restart: true,
  revoke: "Now delete the old key in Kaneo's settings.",
  async ask(vm, { installing = false } = {}) {
    const indent = installing ? '  ' : '';
    const known = kaneoUrl((await storedKaneo(vm))?.url ?? '');
    for (;;) {
      const url = kaneoUrl((await vm.term.ask(`${indent}Kaneo URL${known ? ` [${known}]` : ''}:`)) || (known ?? ''));
      if (url) return { url, key: await askSecret(vm, installing ? '  Kaneo key:' : 'Paste the new Kaneo key:') };
      vm.err(`${indent}Give a URL that starts with https:// or http://, without a password in it.`);
    }
  },
  async test(vm, value) {
    const { projects, ...check } = await kaneoCheck(vm, value);
    if (!projects) return [check];
    const count = projects.length || 'no';
    return [ok('kaneo', `works, ${count} linked board${count === 1 ? '' : 's'}`)];
  },
  async save(vm, { url, key }) {
    const file = keyFilePath(vm.home);
    const folder = dirname(file);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    chmodSync(folder, 0o700);
    const temp = `${file}.tmp`;
    try {
      // A killed run can have left its own, with a secret in it. One name for all, so that this clears it.
      rmSync(temp, { force: true });
      writeFileSync(temp, `url=${url}\nkey=${key}\n`, { mode: 0o600, flag: 'wx', flush: true });
      renameSync(temp, file);
    } finally {
      rmSync(temp, { force: true });
    }
  },
  stored: storedKaneo,
  isSame: (a, b) => a.key === b.key,
};

// Whether gh keeps its sign-in in the system's keyring, which opens for a login and not for a service. By its text: the
// oldest gh that temper takes can't give it as JSON.
export async function isInKeyring(vm: Vm): Promise<boolean> {
  const r = await asService(vm, { installing: true }).run('gh', ['auth', 'status', '--hostname', 'github.com']);
  return /Logged in to \S+ account \S+ \(keyring\)\s+- Active account: true/.test(`${r.stdout}\n${r.stderr}`);
}

export const SECRETS = { github, kaneo };
