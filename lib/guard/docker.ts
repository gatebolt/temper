// docker runs that hand a container the host, and compose aimed at another project than the card's own
// (COMPOSE_PROJECT_NAME is set per card). A compose file's own host mounts aren't seen here (known pass-through).
import { deny } from './deny.ts';
import { inside, resolveWord, worktreeOf } from './paths.ts';
import type { Env } from './paths.ts';

// docker global flags, and docker/compose run flags, that take a separate value. Anything else that
// starts with '-' is a boolean, so the first other word is the image or service.
const DOCKER_GLOBAL_VALUE_FLAGS = new Set(['-H', '--host', '-c', '--context', '--config', '-l', '--log-level',
  '--tlscacert', '--tlscert', '--tlskey']);
const COMPOSE_VALUE_FLAGS = new Set(['-f', '--file', '-p', '--project-name', '--project-directory', '--env-file',
  '--profile', '--ansi', '--progress', '--parallel']);
const RUN_BOOLEAN_FLAGS = new Set(['-d', '--detach', '-i', '--interactive', '-t', '--tty', '--rm', '--privileged',
  '--init', '-P', '--publish-all', '--read-only', '--sig-proxy', '--no-healthcheck', '--oom-kill-disable',
  '--disable-content-trust', '-q', '--quiet', '--no-deps', '-T', '--no-TTY',
  '--service-ports', '--use-aliases', '--remove-orphans', '--build', '--quiet-pull']);

const isProjectFlag = (flag: string) => /^(-p|--project-name)(=|$)/.test(flag) || /^-p./.test(flag);

export function checkComposeAssignments(assignments: string[][]) {
  if (assignments.some(([name]) => name === 'COMPOSE_PROJECT_NAME')) deny('compose is limited to the card\'s project');
}

export function checkDocker(program: string, args: string[], env: Env, cwd: string) {
  const rest = [...args];
  const skip = (valueFlags: Set<string>, compose = false) => {
    while (rest.length && rest[0].startsWith('-')) {
      const flag = rest.shift() as string;
      if (compose && isProjectFlag(flag)) deny('compose is limited to the card\'s project');
      if (!flag.includes('=') && valueFlags.has(flag)) rest.shift();
    }
  };
  if (program === 'docker') {
    skip(DOCKER_GLOBAL_VALUE_FLAGS);
    const sub = rest.shift();
    if (sub === 'container') { if (rest.shift() !== 'run') return; }
    else if (sub === 'compose') { skip(COMPOSE_VALUE_FLAGS, true); if (rest.shift() !== 'run') return; }
    else if (sub !== 'run') return;
  } else {
    skip(COMPOSE_VALUE_FLAGS, true);
    if (rest.shift() !== 'run') return;
  }
  const own = worktreeOf(cwd, env);
  const checkHostPath = (source: string, flag: string) => {
    if (!/^[/.~$]/.test(source)) return;
    const p = resolveWord(source, env, cwd);
    if (!p) deny(`docker run ${flag} ${source} can't be resolved before it runs`);
    if (own ? !inside(p, own) : worktreeOf(p, env) === null) {
      deny(`docker run ${flag}: ${p} is outside the card's worktree`);
    }
  };
  while (rest.length && rest[0].startsWith('-') && rest[0] !== '-') {
    const word = rest.shift() as string;
    if (word === '--') break;
    const eq = word.indexOf('=');
    const flag = eq >= 0 ? word.slice(0, eq) : word;
    const takesValue = eq < 0 && !RUN_BOOLEAN_FLAGS.has(flag) && !/^-[a-zA-Z]{2,}$/.test(flag);
    const value = eq >= 0 ? word.slice(eq + 1) : takesValue ? rest.shift() ?? '' : '';
    if (flag === '--privileged' && value !== 'false') deny('docker run --privileged hands the container the host');
    if (flag === '--cap-add') deny('docker run --cap-add widens the container');
    if (flag === '--volumes-from') deny('docker run --volumes-from takes another container\'s mounts');
    if (flag === '--device') deny('docker run --device hands the container a host device');
    if (flag === '--security-opt') deny('docker run --security-opt can lift the container\'s confinement');
    if (['--ipc', '--userns', '--uts'].includes(flag) && value === 'host') {
      deny(`docker run ${flag}=host shares the host's namespace`);
    }
    if (flag === '--pid' && value === 'host') deny('docker run --pid=host shares the host\'s processes');
    if ((flag === '--network' || flag === '--net') && value === 'host') {
      deny(`docker run ${flag}=host shares the host's network`);
    }
    if (flag === '-v' || flag === '--volume') {
      const parts = value.split(':');
      if (parts.length > 1) checkHostPath(parts[0], flag);
    }
    if (flag === '--mount') {
      const kv = Object.fromEntries(value.split(',').map((f) => [f.split('=')[0], f.slice(f.indexOf('=') + 1)]));
      const source = kv.source ?? kv.src;
      if (source && (kv.type === 'bind' || /^[/.~$]/.test(source))) checkHostPath(source, flag);
    }
  }
}
