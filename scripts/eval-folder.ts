import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { caseDirs, writeCaseFiles } from './eval-files.ts';

type InstalledPlugin = { id: string; version: string; installPath: string };

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEPENDENCIES = 'dependencies';

function fail(message: string, status = 1): never {
  console.error(message);
  process.exit(status);
}

function dependencyIds(): string[] {
  const manifest = JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
  return manifest.dependencies.map(
    ({ name, marketplace }: { name: string; marketplace: string }) => `${name}@${marketplace}`,
  );
}

function installedPlugins(): InstalledPlugin[] {
  return JSON.parse(execFileSync('claude', ['plugin', 'list', '--json'], { encoding: 'utf8' }));
}

function copyTrackedFiles(folder: string): void {
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' });
  for (const file of tracked.split('\0').filter(Boolean)) {
    cpSync(join(ROOT, file), join(folder, file), { verbatimSymlinks: true });
  }
}

function copyDependencies(plugins: InstalledPlugin[], folder: string): string[] {
  return plugins.map(({ id, installPath }) => {
    const [name] = id.split('@');
    cpSync(installPath, join(folder, DEPENDENCIES, name), { recursive: true, verbatimSymlinks: true });
    return name;
  });
}

function addPluginsToCases(folder: string, names: string[]): void {
  const plugins = ['../..', ...names.map((name) => `../../${DEPENDENCIES}/${name}`)];
  for (const dir of caseDirs(join(folder, 'evals'))) {
    appendFileSync(join(dir, 'case.yaml'), `plugins: ${JSON.stringify(plugins)}\n`);
  }
}

const [folder, ...extra] = process.argv.slice(2);
if (folder === undefined || extra.length > 0) fail('usage: node scripts/eval-folder.ts <folder>', 2);
if (existsSync(folder)) fail(`already exists: ${folder}`);

const ids = dependencyIds();
const installed = installedPlugins();
const plugins = ids.flatMap((id) => installed.find((plugin) => plugin.id === id) ?? []);
const missing = ids.filter((id) => !plugins.some((plugin) => plugin.id === id));
if (missing.length > 0) {
  fail(`not installed: ${missing.join(', ')}. The README's "Load it for one session" has the commands.`);
}

copyTrackedFiles(folder);
writeCaseFiles(join(folder, 'evals'));
addPluginsToCases(folder, copyDependencies(plugins, folder));
for (const { id, version } of plugins) console.log(`${id} ${version}`);
