// Never holds the Kaneo token.
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SECRET_PATHS, LOOP_CONFIG_FILES } from './guard.mjs';
import { eventLogPath } from './events.mjs';
import { cacheDir, pinnedPath, runHomeEnv } from './run-home.mjs';

const BASH_DENIES = [
  'Bash(git push *)', 'Bash(git -C * push *)', 'Bash(git remote add *)', 'Bash(git remote set-url *)',
  'Bash(gh pr *)', 'Bash(gh api *)', 'Bash(gh repo create *)', 'Bash(gh repo delete *)',
];
const DIRECTORY_SECRETS = new Set(['.ssh', '.aws', '.config/gcloud', '.azure', '.kube', '.gnupg', '.config/gh']);

export const HOOK_MATCHER = 'Bash|Read|Write|Edit|MultiEdit|NotebookEdit';

// Agent and bus sockets in the environment. Card sessions and gates inherit the rest of it, but a
// process that reaches one of these acts outside the sandbox (an ssh key, a systemd unit, a keyring).
export const AGENT_SOCKET_VARS = ['SSH_AUTH_SOCK', 'SSH_AGENT_PID', 'DBUS_SESSION_BUS_ADDRESS', 'GPG_AGENT_INFO'];
export function withoutAgentSockets(env) {
  const out = { ...env };
  for (const name of AGENT_SOCKET_VARS) delete out[name];
  return out;
}

// The same sockets as paths, read-denied in the Linux sandbox, where allowAllUnixSockets (needed for
// Docker) would otherwise let a command connect to them. Exact paths, never /run/user/<uid> itself:
// rootless Docker's socket lives there too. Only those that exist; never the Docker socket.
export function agentSocketPaths({ platform = process.platform, uid = process.getuid?.(), env = process.env, dockerSocket, exists = existsSync } = {}) {
  if (platform !== 'linux') return [];
  const run = uid === undefined ? null : `/run/user/${uid}`;
  const candidates = [
    ...(run ? [`${run}/bus`, `${run}/systemd`, `${run}/gnupg`, `${run}/keyring`] : []),
    ...(env.SSH_AUTH_SOCK && path.isAbsolute(env.SSH_AUTH_SOCK) ? [env.SSH_AUTH_SOCK] : []),
    '/run/dbus/system_bus_socket',
  ];
  const docker = dockerSocket ? path.resolve(dockerSocket) : null;
  return [...new Set(candidates)].filter((p) => exists(p) && (!docker || (p !== docker && !docker.startsWith(`${p}/`))));
}

// The package registries a card installs from: npm, and PyPI for uv and pip. HTTPS only.
export const REGISTRY_HOSTS = ['registry.npmjs.org:443', 'pypi.org:443', 'files.pythonhosted.org:443'];

// The Docker socket, the only Unix socket a card or a gate needs. macOS allows it by path
// (allowUnixSockets). Linux can't: srt's seccomp filter blocks socket(AF_UNIX) outright, as it can't read
// a socket's path, and srt never passes allowUnixSockets to its Linux sandbox at all (srt 0.0.83,
// linux-sandbox-utils.js; settings-reference, sandbox.network.*). allowAllUnixSockets, which drops that
// filter, is the only way to Docker there, so it alone is set; the other sockets are read-denied instead
// (agentSocketPaths). Without a Docker socket, neither key: no Unix sockets at all.
export function dockerSocketRules(dockerSocket, platform = process.platform) {
  if (!dockerSocket) return {};
  return platform === 'linux' ? { allowAllUnixSockets: true } : { allowUnixSockets: [dockerSocket] };
}

// The Kaneo host as sandbox.network.allowedDomains takes it: host or IP literal (IPv6 bracketed) and
// port. The proxy refuses a name that resolves to loopback unless that address is listed beside it.
export function kaneoHosts(kaneoUrl) {
  const u = new URL(kaneoUrl);
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  const hosts = [`${u.hostname}:${port}`];
  if (u.hostname === 'localhost' || u.hostname.endsWith('.localhost')) hosts.push(`127.0.0.1:${port}`);
  return hosts;
}

export function tempDir() {
  return realpathSync(os.tmpdir());
}

// Absolute secret paths for sandbox lists; `loopFolder`'s own .env is listed too, since other
// .env files can't be named before the card's worktree exists (the guard covers those).
export function secretPaths(home, loopFolder) {
  const paths = SECRET_PATHS.map((s) => path.join(home, s));
  return loopFolder ? [...paths, path.join(loopFolder, '.env')] : paths;
}

// One sh word in double quotes, whatever the path holds (spaces, quotes, $).
export const shellWord = (s) => `"${String(s).replace(/[\\"$`]/g, '\\$&')}"`;

// How temper starts one of its own scripts: the Node it is running on, by absolute path, never a `node`
// or `#!/usr/bin/env node` looked up on PATH, which a version manager (fnm, nvm, volta) may not provide.
export const nodeCommand = (script, nodePath = process.execPath) => `${shellWord(nodePath)} ${shellWord(script)}`;

// Where Node and other tools live: the running Node's dir and install root, and the usual version
// managers' dirs. Sandbox reads are allowed by default; these are listed so a broader denyRead (the
// user's own, say) can't hide them. Never writable. A dir that holds home or a secret is left out.
export function toolReadPaths({ home = os.homedir(), env = process.env, execPath = process.execPath } = {}) {
  const out = [];
  const secrets = [home, ...secretPaths(home)];
  const add = (p) => {
    if (!p || !path.isAbsolute(p) || !existsSync(p) || out.includes(p)) return;
    if (secrets.some((s) => s === p || s.startsWith(`${p}${path.sep}`))) return;
    out.push(p);
  };
  const withReal = (p) => {
    if (!p) return;
    add(p);
    try { add(realpathSync(p)); } catch { /* missing */ }
  };
  withReal(path.dirname(execPath));
  try {
    const bin = path.dirname(realpathSync(execPath));
    add(path.basename(bin) === 'bin' ? path.dirname(bin) : bin);
  } catch { /* missing */ }
  withReal(env.FNM_DIR);
  withReal(path.join(home, '.local', 'share', 'fnm'));
  if (env.FNM_MULTISHELL_PATH) {
    withReal(env.FNM_MULTISHELL_PATH);
    withReal(path.dirname(env.FNM_MULTISHELL_PATH));
  }
  withReal(path.join(env.XDG_STATE_HOME || path.join(home, '.local', 'state'), 'fnm_multishells'));
  for (const d of ['.nvm', '.volta', '.asdf', path.join('.local', 'share', 'mise')]) withReal(path.join(home, d));
  for (const d of ['/opt/homebrew', '/usr/local']) withReal(d);
  return out;
}

// Sandboxes (Claude Code's, srt, SBPL) let denyWrite win over a nested allowWrite, so denying the
// loop folder would also deny what must stay writable inside it. Instead deny every existing entry
// off the paths to `keep`, plus the config files a later session there would load, even if missing.
// New top-level files stay to the guard and the runner's clean check.
export function loopWriteDenies(loopFolder, keep) {
  const loop = realpathSync(loopFolder);
  const rels = keep.map((k) => path.relative(loop, realish(k))).filter((r) => r && !r.startsWith('..') && !path.isAbsolute(r));
  if (!rels.length) return [loop];
  const denies = [];
  const walk = (dir, paths) => {
    const next = new Map();
    for (const parts of paths) {
      if (!next.has(parts[0])) next.set(parts[0], []);
      if (parts.length > 1) next.get(parts[0]).push(parts.slice(1));
      else next.get(parts[0]).whole = true;
    }
    let entries = [];
    try { entries = readdirSync(dir); } catch {}
    for (const e of entries) {
      const kept = next.get(e);
      if (!kept) denies.push(path.join(dir, e));
      else if (!kept.whole) walk(path.join(dir, e), kept);
    }
  };
  walk(loop, rels.map((r) => r.split(path.sep)));
  for (const f of LOOP_CONFIG_FILES) {
    const p = path.join(loop, f);
    if (!denies.some((d) => p === d || p.startsWith(`${d}${path.sep}`))) denies.push(p);
  }
  return denies;
}

function realish(p) {
  let head = path.resolve(p);
  const tail = [];
  for (;;) {
    try { return path.join(realpathSync(head), ...tail.reverse()); } catch {}
    const parent = path.dirname(head);
    if (parent === head) return path.join(head, ...tail.reverse());
    tail.push(path.basename(head));
    head = parent;
  }
}

// The tool dirs stay read-only even where they sit inside a writable place (the temp dir, say). One that
// holds a writable place is left to the default deny: denyWrite would win there and stop the card.
export function toolWriteDenies(tools, writable) {
  return tools.filter((t) => !writable.some((w) => w === t || w.startsWith(`${t}${path.sep}`)));
}

// The one sandbox policy behind both a card session's settings and a gate run, so the checks a card
// meets are the checks its land meets.
//   role 'gate': { cwd }       role 'card': { gitCommonDir, projectId, kaneoUrl }
//   runHome: the run's own fresh home (run-home.mjs); cache: the project's cache folder.
export function sandboxPolicy({ role, loopFolder, originPath, runHome, cache, networkHosts: extraHosts = [], cwd, gitCommonDir, projectId, kaneoUrl,
  home = os.homedir(), dockerSocket, nodePath = process.execPath, env = process.env, platform = process.platform, uid = process.getuid?.(), exists = existsSync }) {
  if (role !== 'gate' && role !== 'card') throw new Error(`sandboxPolicy: unknown role ${role}`);
  if (!runHome) throw new Error('sandboxPolicy: runHome is missing');
  const card = role === 'card';
  cache ??= cacheDir({ home, env, projectId });
  const runEnv = runHomeEnv(runHome, cache, { home, env });
  const tools = toolReadPaths({ home, env, execPath: nodePath });
  const worktrees = path.join(loopFolder, '.claude', 'worktrees');
  // The run home and the cache are named as they are, never through a link a sandbox swapped in (pinnedPath).
  const pinned = [pinnedPath(runHome), pinnedPath(cache)];
  const allowWrite = [tempDir(), ...pinned,
    ...(card ? [worktrees, gitCommonDir, ...(projectId ? [eventLogPath(projectId, home)] : [])] : [cwd])];
  return {
    pinned,
    env: {
      // Node's fetch ignores the sandbox proxy's HTTPS_PROXY unless NODE_USE_ENV_PROXY is set (Node 22.21+).
      set: { ...runEnv.set, NODE_USE_ENV_PROXY: '1', ...(dockerSocket ? { DOCKER_HOST: `unix://${dockerSocket}` } : {}) },
      unset: [...runEnv.unset, ...AGENT_SOCKET_VARS, ...(card ? [] : ['TEMPER_KANEO_TOKEN'])],
    },
    filesystem: {
      allowWrite,
      denyWrite: [originPath,
        ...(card
          // Commits, `git worktree add` and EnterWorktree never write the repo config (checked: a denied
          // config only loses an upstream setting); a key planted there would run in the user's own shell.
          // A commondir or gitdir file would point the user's git at a config and hooks the card wrote. On Linux
          // srt denies a missing path by mounting /dev/null there, and git dies reading a commondir it can't
          // read: so there they are denied only if present, and the runner's distrustedConfig refuses one a card
          // creates.
          ? [...loopWriteDenies(loopFolder, [path.join(loopFolder, '.git'), worktrees]), ...['hooks', 'config'].map((f) => path.join(gitCommonDir, f)),
            ...['commondir', 'gitdir'].map((f) => path.join(gitCommonDir, f)).filter((p) => platform !== 'linux' || exists(p))]
          // The land's scratch clone's .git: written, it would make the land's own git, which runs after the
          // gates unsandboxed, run what the gate put there.
          : [...loopWriteDenies(loopFolder, [cwd]), path.join(cwd, '.git')]),
        ...toolWriteDenies(tools, allowWrite)],
      denyRead: [...secretPaths(home, loopFolder), ...agentSocketPaths({ platform, uid, env, dockerSocket, exists })],
      allowRead: tools,
    },
    network: {
      allowedDomains: [...(card && kaneoUrl ? kaneoHosts(kaneoUrl) : []), ...REGISTRY_HOSTS, ...extraHosts.filter((h) => !REGISTRY_HOSTS.includes(h))],
      ...dockerSocketRules(dockerSocket, platform),
    },
  };
}

// The Kaneo token is kept out of a card's commands' environment, so `env` and child processes don't get it:
// it is kept in an unexported shell variable and handed only to temper-board, by a function. The shell
// itself still holds it (`set` would print it). bash and zsh allow the
// function's name; a POSIX sh refuses it, and temper-board there gets no token.
const CARD_TOKEN_LINES = [
  'if [ -n "${TEMPER_KANEO_TOKEN:-}" ]; then __temper_kaneo_token=$TEMPER_KANEO_TOKEN; fi',
  'unset TEMPER_KANEO_TOKEN',
  // Tried in a subshell first: a POSIX sh refusing the name inside eval exits the whole shell.
  `if (eval 'temper-board() { :; }') 2>/dev/null; then eval 'temper-board() { TEMPER_KANEO_TOKEN="\${__temper_kaneo_token:-}" command temper-board "$@"; }'; fi`,
];

// The policy's environment as the script CLAUDE_ENV_FILE names: Claude Code runs it before each Bash
// command of a card session, so the commands get the run home while Claude Code itself keeps the real one.
export function envFileText({ set, unset }, { role } = {}) {
  return [...unset.filter((n) => !(n in set)).map((n) => `unset ${n}`), ...Object.entries(set).map(([k, v]) => `export ${k}=${shellWord(v)}`),
    ...(role === 'card' ? CARD_TOKEN_LINES : [])].join('\n') + '\n';
}

export function buildSettings({ loopFolder, gitCommonDir, originPath, guardScript, contextFile, runHome, cache, networkHosts: extraHosts = [], home = os.homedir(), dockerSocket, projectId, kaneoUrl, nodePath = process.execPath, env = process.env, platform = process.platform, uid = process.getuid?.(), exists = existsSync }) {
  const policy = sandboxPolicy({ role: 'card', loopFolder, originPath, runHome, cache, networkHosts: extraHosts, gitCommonDir, projectId, kaneoUrl, home, dockerSocket, nodePath, env, platform, uid, exists });
  const secrets = secretPaths(home, loopFolder);
  const readRules = [
    ...SECRET_PATHS.map((s) => `Read(~/${s}${DIRECTORY_SECRETS.has(s) ? '/**' : ''})`),
    `Read(/${path.join(loopFolder, '.env')})`,
  ];
  // Claude Code's own environment gets only what its own tools need (temper-board's fetch, Docker's
  // socket); the run home reaches the session's commands through CLAUDE_ENV_FILE (envFileText).
  const sessionEnv = { NODE_USE_ENV_PROXY: '1', ...(dockerSocket ? { DOCKER_HOST: `unix://${dockerSocket}` } : {}) };
  return {
    env: sessionEnv,
    permissions: { deny: [...BASH_DENIES, ...readRules] },
    sandbox: {
      enabled: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      failIfUnavailable: true,
      filesystem: policy.filesystem,
      credentials: { files: secrets.map((p) => ({ path: p, mode: 'deny' })) },
      // Under bypassPermissions an unlisted host would connect with no prompt: strictAllowlist makes the
      // list binding. allowLocalBinding lets a card run and test a local server on macOS (it opens every
      // localhost port there); Linux gives each command its own loopback and ignores it.
      network: {
        allowedDomains: policy.network.allowedDomains,
        strictAllowlist: true,
        allowLocalBinding: true,
        ...dockerSocketRules(dockerSocket, platform),
      },
    },
    hooks: {
      PreToolUse: [{ matcher: HOOK_MATCHER, hooks: [{ type: 'command', command: `${nodeCommand(guardScript, nodePath)} --context ${shellWord(contextFile)}` }] }],
    },
  };
}
