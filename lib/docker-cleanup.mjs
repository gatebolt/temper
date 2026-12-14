// Removes what one gate run or card session left in Docker: every container, network, volume and image labelled
// with its compose project. Only the docker CLI's own commands, never a compose plugin. Finds nothing without a daemon.
// Build cache isn't per project, so it is left alone.
import { spawnSync } from 'node:child_process';

export const PROJECT_NAME = /^[a-z0-9][a-z0-9_-]{0,62}$/;

// A compose project name for a ticket's runs: lowercase, as compose requires.
export const composeProjectFor = (ticket, what = 'card') => `temper-${String(ticket).toLowerCase().replace(/[^a-z0-9_-]/g, '-')}-${what}`;

export function removeComposeProject(project, { env = process.env, run = spawnSync } = {}) {
  if (!PROJECT_NAME.test(project ?? '')) return null;
  const docker = (args) => run('docker', args, { env, encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] });
  const filter = ['--filter', `label=com.docker.compose.project=${project}`];
  const ids = (args) => {
    const r = docker([...args, ...filter]);
    return r.error || r.status !== 0 ? [] : [...new Set(r.stdout.split(/\s+/).filter(Boolean))];
  };
  const removed = {};
  for (const [kind, list, rm] of [
    ['containers', ['ps', '-aq'], ['rm', '-f', '-v']],
    ['networks', ['network', 'ls', '-q'], ['network', 'rm']],
    ['volumes', ['volume', 'ls', '-q'], ['volume', 'rm', '-f']],
    ['images', ['image', 'ls', '-q'], ['image', 'rm', '-f']],
  ]) {
    const found = ids(list);
    if (found.length) docker([...rm, ...found]);
    removed[kind] = found.length;
  }
  return removed;
}
