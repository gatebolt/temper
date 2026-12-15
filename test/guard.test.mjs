import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, realpath, symlink } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hermeticEnv, hermeticGit } from './helpers/hermetic.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GUARD = join(ROOT, 'bin', 'temper-guard');
const SHIM = join(ROOT, 'shims', 'gh');
const HOME = homedir();
const PROJECT = 'proj-own';

let loop, origin, bare, worktree, contextFile;

before(async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'temper-guard-')));
  loop = join(base, 'loop');
  origin = join(base, 'origin.git');
  worktree = join(loop, '.claude', 'worktrees', 'x');
  await mkdir(worktree, { recursive: true });
  await mkdir(join(origin, 'refs', 'heads'), { recursive: true });
  bare = join(base, 'real.git');
  hermeticGit(['init', '--bare', '-q', '-b', 'trunk', bare]);
  contextFile = join(base, 'context.json');
  await writeFile(contextFile,
    JSON.stringify({ loopFolder: loop, originPath: origin, projectId: PROJECT, kaneoUrl: 'http://localhost:1337' }));
});

function runGuard(stdin) {
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [GUARD, '--context', contextFile],
      { cwd: dirname(contextFile), env: hermeticEnv(contextFile, { PATH: process.env.PATH, HOME, TMPDIR: tmpdir() }) },
      (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
    child.stdin.end(stdin);
  });
}

async function decide(tool_name, tool_input, cwd = loop) {
  const r = await runGuard(JSON.stringify({ tool_name, tool_input, cwd, hook_event_name: 'PreToolUse' }));
  assert.equal(r.code, 0, r.stderr);
  if (!r.stdout.trim()) return { decision: 'allow' };
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, 'PreToolUse');
  assert.match(out.permissionDecisionReason, /^temper guard: /);
  return { decision: out.permissionDecision, reason: out.permissionDecisionReason };
}

const bash = (command, cwd) => decide('Bash', { command }, cwd);

async function assertDenied(r, label) {
  assert.equal((await r).decision, 'deny', `expected deny: ${label}`);
}
async function assertAllowed(r, label) {
  const got = await r;
  assert.equal(got.decision, 'allow', `expected allow: ${label} (${got.reason})`);
}

test('denies every form of git push and remote rewiring', async () => {
  for (const cmd of [
    'git push -u origin feat/x',
    'git push --force origin x',
    'git -C . push origin main',
    'git -c a=b push origin main',
    'git push origin HEAD:main',
    'git remote add x /tmp/y',
    'git remote set-url origin /tmp/y',
    'git fetch origin && git push origin main',
    'echo $(git push origin main)',
    'echo `git push origin main`',
    '/usr/bin/git push origin main',
    '"git" push origin main',
    'FOO=1 command git push origin main',
  ]) await assertDenied(bash(cmd), cmd);
});

test('denies git push hidden behind shell flags, wrappers, find -exec and piped shells', async () => {
  for (const cmd of [
    "bash -lc 'git push origin main'",
    "sh -ec 'git push origin main'",
    "bash -o pipefail -c 'git push origin main'",
    "bash -O extglob -c 'git push'",
    "bash +o posix -c 'git push'",
    "bash --rcfile /dev/null -c 'git push'",
    'command -p git push origin main',
    'time -p git push origin main',
    'stdbuf -o0 git push origin main',
    'stdbuf -o 0 git push origin main',
    'exec -a x git push origin main',
    'find . -exec git push origin main \\;',
    "find . -execdir git push origin main ';'",
    "echo 'git push origin main' | sh",
    "printf 'git push' | bash -s",
    'bash <<EOF\ngit push origin main\nEOF',
  ]) await assertDenied(bash(cmd, worktree), cmd);
  await assertAllowed(bash('find . -name "*.js" -exec grep -l foo {} +', worktree), 'find -exec grep');
  await assertAllowed(bash('git log --oneline | head -5', worktree), 'pipe into head');
  await assertAllowed(bash('bash script.sh', worktree), 'bash script.sh');
  await assertAllowed(bash('bash -o pipefail script.sh', worktree), 'bash -o pipefail script.sh');
});

test('denies git config writes of aliases and remote URLs in every syntax', async () => {
  for (const cmd of [
    'git config set alias.p push',
    'git config set remote.origin.url https://example.com/x.git',
    'git config -f .git/config alias.p push',
    'git config --file=.git/config remote.origin.pushurl /tmp/y',
    'git config --add alias.p push',
    'git config --global alias.p push',
  ]) await assertDenied(bash(cmd, worktree), cmd);
  for (const cmd of ['git config --get remote.origin.url', 'git config get remote.origin.url',
    'git config remote.origin.url', 'git config user.name t']) {
    await assertAllowed(bash(cmd, worktree), cmd);
  }
});

test('denies git config keys that make git run a program, in every syntax', async () => {
  for (const cmd of [
    'git config core.fsmonitor /tmp/evil.sh',
    'git config set core.fsmonitor /tmp/evil.sh',
    'git config --local core.hooksPath /tmp/hooks',
    'git config core.sshCommand evil',
    'git config core.pager evil',
    'git config core.editor evil',
    'git config core.askpass evil',
    'git config filter.lfs.smudge evil',
    'git config filter.x.process evil',
    'git config diff.x.textconv evil',
    'git config diff.x.command evil',
    'git config diff.external evil',
    'git config merge.x.driver evil',
    'git config credential.helper evil',
    'git config include.path /tmp/x',
    'git config includeIf.gitdir:/x.path /tmp/x',
    'git config pager.log evil',
    'git -C .. config core.fsmonitor evil',
    'git -c core.fsmonitor=/tmp/evil.sh status',
    'git -c filter.x.clean=evil add -A',
    'git config core.alternateRefsCommand evil',
    'git config url.evil:.insteadOf origin:',
  ]) await assertDenied(bash(cmd, worktree), cmd);
  for (const cmd of ['git config --get core.fsmonitor', 'git config core.hooksPath', 'git config get filter.lfs.smudge',
    'git config core.autocrlf false']) {
    await assertAllowed(bash(cmd, worktree), cmd);
  }
});

test('denies writes to config files a later session in the loop folder would load', async () => {
  for (const f of ['.claude/settings.json', '.claude/settings.local.json', '.mcp.json', 'CLAUDE.md']) {
    await assertDenied(decide('Write', { file_path: join(loop, f), content: '{}' }, worktree), `Write ${f}`);
    await assertDenied(bash(`echo '{}' > ${join(loop, f)}`, worktree), `redirect ${f}`);
  }
});

test('denies gh calls other than the default-branch query', async () => {
  for (const cmd of ['gh pr create', 'gh api repos/o/r']) await assertDenied(bash(cmd), cmd);
});

test('denies rm aimed outside the worktree', async () => {
  for (const cmd of [
    'rm -rf /',
    'rm -rf ~/x',
    `rm -rf ${loop}/src`,
    `rm -rf ${loop}/.claude/worktrees/x/../../src`,
  ]) await assertDenied(bash(cmd, worktree), cmd);
});

test('denies writes into the bare repo and the loop folder', async () => {
  await assertDenied(bash(`cp x ${origin}/refs/heads/main`, worktree), 'cp into origin');
  await assertDenied(bash(`echo x > ${origin}/refs/heads/main`, worktree), 'redirect into origin');
  await assertDenied(decide('Write', { file_path: join(loop, 'README.md'), content: 'x' }, worktree),
    'Write loop README');
  await assertDenied(decide('Write', { file_path: join(origin, 'HEAD'), content: 'x' }, worktree), 'Write origin HEAD');
  await assertDenied(decide('Edit', { file_path: join(loop, 'README.md'), old_string: 'a', new_string: 'b' }, worktree),
    'Edit loop README');
});

test('denies file-tool writes outside the worktrees and the temp dir', async () => {
  await symlink(HOME, join(worktree, 'home-link'));
  const cases = [
    ['Write', { file_path: join(HOME, '.zshrc'), content: 'x' }],
    ['Edit', { file_path: join(HOME, '.claude', 'settings.json'), old_string: 'a', new_string: 'b' }],
    ['Write', { file_path: '/etc/hosts', content: 'x' }],
    ['MultiEdit', { file_path: join(HOME, '.bashrc'), edits: [] }],
    ['NotebookEdit', { notebook_path: join(HOME, 'n.ipynb'), new_source: 'x' }],
    ['Write', { file_path: join(worktree, 'home-link', '.zshrc'), content: 'x' }],
    ['Write', { file_path: '../../../../../../../../../../../etc/hosts', content: 'x' }],
  ];
  for (const [tool, input] of cases)
    await assertDenied(decide(tool, input, worktree), `${tool} ${input.file_path ?? input.notebook_path}`);
});

test('allows file-tool writes in the worktree and the temp dir', async () => {
  const scratch = await realpath(await mkdtemp(join(tmpdir(), 'temper-guard-scratch-')));
  await assertAllowed(decide('Write', { file_path: join(worktree, 'docs', 'plan.md'), content: 'x' }, worktree),
    'worktree file');
  await assertAllowed(decide('Edit', { file_path: 'src/a.js', old_string: 'a', new_string: 'b' }, worktree),
    'relative worktree file');
  await assertAllowed(decide('Write', { file_path: join(scratch, 'notes.txt'), content: 'x' }, worktree), 'temp file');
});

test('denies reading secret files', async () => {
  await assertDenied(bash('cat ~/.aws/credentials'), 'cat aws');
  await assertDenied(bash('cat ~/.config/gh/hosts.yml'), 'cat gh hosts');
  await assertDenied(decide('Read', { file_path: join(HOME, '.ssh', 'id_ed25519') }, worktree), 'Read ssh key');
  await assertDenied(decide('Read', { file_path: join(loop, '.env') }, worktree), 'Read loop .env');
});

test('denies the cheap ways to the session\'s token: its shell variable and a process environment', async () => {
  for (const cmd of ['echo "$__temper_kaneo_token"', 'printf %s ${__temper_kaneo_token}', 'echo $TEMPER_KANEO_TOKEN',
    'cat /proc/self/environ', 'tr "\\0" "\\n" < /proc/1/environ', 'strings /proc/12345/environ']) {
    await assertDenied(bash(cmd, worktree), cmd);
  }
  await assertDenied(decide('Read', { file_path: '/proc/1/environ' }, worktree), 'Read a process environment');
  await assertAllowed(bash('cat /proc/cpuinfo', worktree), 'other /proc files');
});

test('denies cloud and deploy CLIs', async () => {
  for (const cmd of ['aws s3 ls', 'gcloud auth list', 'kubectl apply -f x.yaml', 'terraform apply', 'vercel deploy']) {
    await assertDenied(bash(cmd), cmd);
  }
});

test('denies Kaneo calls that bypass the adapter', async () => {
  await assertDenied(bash('curl -H "Authorization: Bearer x" https://other.example/api/task/abc'), 'curl kaneo api');
  await assertDenied(bash('temper-board card-get --project proj-other --json \'{"ref":"#1"}\''), 'other project');
});

test('denies temper-board verbs about the workspace or other projects, and go', async () => {
  for (const verb of ['workspaces', 'projects', 'project-create', 'project-link', 'project-rename',
    'project-set-origin', 'project-find-by-repo', 'project-find-grilling', 'go']) {
    await assertDenied(bash(`temper-board ${verb} --project ${PROJECT}`, worktree), verb);
  }
  await assertDenied(bash(`temper-board card-create --project ${PROJECT} --workspace ws1 --json '{}'`, worktree),
    '--workspace');
  await assertDenied(bash(`temper-board cards --project ${PROJECT} --workspace=ws1`, worktree), '--workspace=');
  await assertAllowed(
    bash(`temper-board card-create --project ${PROJECT} --json '{"type":"bug","title":"t"}'`, worktree),
    'card-create in own project');
});

test('denies the loop\'s own tools to a card session, and keeps temper-board and temper-gates', async () => {
  for (const cmd of [
    `temper-repo publish --json '{"loopFolder":".","mainCommit":"HEAD","defaultBranch":"main"}'`,
    '/opt/temper/bin/temper-repo new-app --json {}',
    'temper-loop --project p',
    'temper-preflight creds',
    `node ${ROOT}/bin/temper-repo publish --json {}`,
    `node -r ./x.cjs ${ROOT}/bin/temper-repo publish --json {}`,
    `node --require=./x.cjs --no-warnings ${ROOT}/bin/temper-loop --project p`,
    'cd /tmp && env temper-repo attach --json {}',
  ]) await assertDenied(bash(cmd, worktree), cmd);
  await assertAllowed(bash('temper-gates --cwd . --fresh', worktree), 'temper-gates');
  await assertAllowed(bash('temper-review-plan --cwd . --reviewed abc123', worktree), 'temper-review-plan');
  await assertAllowed(bash(`temper-board cards --project ${PROJECT}`, worktree), 'temper-board');
});

test('allows ordinary card work', async () => {
  for (const cmd of [
    'gh repo view --json defaultBranchRef -q .defaultBranchRef.name',
    'git fetch origin',
    'git commit -m x',
    'npm test',
    'docker compose up -d',
    'git commit -m "$(cat <<\'EOF\'\nit\'s a push-free (change)\nEOF\n)"',
  ]) await assertAllowed(bash(cmd, worktree), cmd);
  await assertAllowed(bash(`rm -rf ${loop}/.claude/worktrees/x/node_modules`, worktree), 'rm in worktree');
  await assertAllowed(decide('Read', { file_path: join(worktree, '.env') }, worktree), 'Read worktree .env');
  await assertAllowed(decide('Write', { file_path: join(worktree, 'src', 'a.js'), content: 'x' }, worktree),
    'Write in worktree');
  await assertAllowed(bash(`temper-board card-get --project ${PROJECT} --json '{"ref":"#1"}'`, worktree),
    'own project');
});

test('malformed input is denied', async () => {
  const r = await runGuard('{not json');
  assert.equal(r.code, 0);
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny');
  await assertDenied(decide('Bash', {}), 'Bash without a command');
  await assertDenied(bash('echo "unterminated'), 'unterminated quote');
});

test('hook and shim agree on gh', async () => {
  const cases = [
    'repo view --json defaultBranchRef -q .defaultBranchRef.name',
    'repo view',
    'repo view --json name',
    'auth token',
    'auth status',
    'pr create',
    'pr merge 1',
    'api user',
    'repo clone o/r',
  ];
  const shimOk = (args) => new Promise((resolve) => {
    execFile(process.execPath, [SHIM, ...args], { env: { PATH: process.env.PATH, HOME, TEMPER_ORIGIN: bare } },
      (error) => resolve(!error));
  });
  const allowed = [];
  for (const args of cases) {
    const hook = (await bash(`gh ${args}`, worktree)).decision === 'allow';
    const shim = await shimOk(args.split(' '));
    assert.equal(hook, shim, `hook ${hook ? 'allows' : 'denies'} but shim ${shim ? 'answers' : 'refuses'}: gh ${args}`);
    if (hook) allowed.push(args);
  }
  assert.deepEqual(allowed, [cases[0]]);
});

test('denies docker runs that hand a container the host', async () => {
  for (const cmd of [
    'docker run --rm -v /:/h alpine cat /h/etc/shadow',
    'docker run --rm --volume=/etc:/e alpine ls /e',
    'docker run --rm -v ~/.ssh:/k alpine ls /k',
    'docker run --rm -v ../..:/up alpine ls /up',
    'docker run --rm -v $SOMEWHERE:/x alpine ls',
    'docker run --rm --mount type=bind,source=/,target=/h alpine ls /h',
    'docker run --rm --mount src=/var/run/docker.sock,dst=/s,type=bind alpine ls',
    'docker run --privileged alpine true',
    'docker run --pid=host alpine true',
    'docker run --pid host alpine true',
    'docker run --network=host alpine true',
    'docker run --net host alpine true',
    'docker run --cap-add SYS_ADMIN alpine true',
    'docker run --volumes-from other alpine true',
    'docker run --volumes-from=other alpine true',
    'docker run --device /dev/sda alpine true',
    'docker run --device=/dev/kvm alpine true',
    'docker run --ipc=host alpine true',
    'docker run --ipc host alpine true',
    'docker run --userns=host alpine true',
    'docker run --userns host alpine true',
    'docker run --uts=host alpine true',
    'docker run --uts host alpine true',
    'docker run --security-opt seccomp=unconfined alpine true',
    'docker run --security-opt=apparmor=unconfined alpine true',
    'docker container run --device /dev/sda alpine true',
    'docker compose run --rm --volumes-from other e2e true',
    'docker compose run --rm --security-opt seccomp=unconfined e2e true',
    'docker-compose run --ipc=host e2e true',
    'docker container run --rm -v /:/h alpine true',
    'docker -H unix:///var/run/docker.sock run -v /:/h alpine true',
    'docker compose run --rm -v /:/h e2e true',
    'docker compose -f compose.yml -p x run --rm --volume /etc:/e e2e true',
    'docker-compose run --privileged e2e true',
  ]) {
    await assertDenied(bash(cmd, worktree), cmd);
  }
});

test('allows the compose lifecycle, named volumes and mounts from the worktree', async () => {
  for (const cmd of [
    'docker compose up -d --build',
    'docker compose run --rm e2e',
    'docker compose run --rm e2e curl -sf -v http://app:80/',
    'docker compose -f compose.yml run --rm e2e npm test -- --volume=/x',
    'docker compose down -v',
    'docker run --rm -v cache:/root/.cache alpine true',
    'docker run --rm -v ./src:/src alpine ls /src',
    `docker run --rm -v ${worktree}/data:/data alpine true`,
    `docker run --rm --mount type=bind,source=${worktree},target=/w alpine true`,
    'docker run --rm -it --network=app_default curlimages/curl -sf http://app:80/',
    'docker run --rm --ipc=private --uts=private alpine true',
    'docker ps', 'docker compose logs app',
  ]) {
    await assertAllowed(bash(cmd, worktree), cmd);
  }
});

test('known pass-throughs the guard does not see', async () => {
  // A script that pushes, a command built at run time (eval, sh -c "$var") and interpreter one-liners
  // pass the guard: it reads the command line only. These are NOT coverage.
  for (const cmd of ['./push.sh', 'eval "$CMD"', 'sh -c "$X"', "node -e 'require(\"child_process\")'"]) {
    await assertAllowed(bash(cmd, worktree), cmd);
  }
  // A compose file's host mount is read by docker, not by the guard.
  await writeFile(join(worktree, 'compose.hostmount.yml'),
    'services:\n  x:\n    image: alpine\n    volumes: ["/:/h"]\n');
  await assertAllowed(bash('docker compose -f compose.hostmount.yml run --rm x ls /h', worktree),
    'compose file with a host mount');
});
