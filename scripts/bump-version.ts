import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function fail(message: string, status = 1): never {
  console.error(message);
  process.exit(status);
}

function raise(version: string, kind: string) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!m) fail(`bump-version: can not raise the version ${version}`);
  const [major, minor, patch] = m.slice(1).map(Number);
  if (kind === 'major') return `${major + 1}.0.0`;
  if (kind === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

const [kind, ...extra] = process.argv.slice(2);
if (!['patch', 'minor', 'major'].includes(kind) || extra.length > 0) {
  fail('usage: node scripts/bump-version.ts <patch|minor|major>', 2);
}

const manifests = ['package.json', '.claude-plugin/plugin.json'].map((name) => {
  const text = readFileSync(join(root, name), 'utf8');
  return { name, text, version: String(JSON.parse(text).version) };
});
const [npm, plugin] = manifests;
if (npm.version !== plugin.version) {
  fail(`bump-version: ${npm.name} is at ${npm.version} but ${plugin.name} is at ${plugin.version}`);
}

const next = raise(npm.version, kind);
// The text is edited, not written back from JSON, to keep its formatting.
const raised = manifests.map(({ name, text }) => {
  const out = text.replace(/("version"\s*:\s*")[^"]*/, (_, key: string) => key + next);
  if (JSON.parse(out).version !== next) fail(`bump-version: the first "version" in ${name} is not the file's own`);
  return { name, out };
});
for (const { name, out } of raised) writeFileSync(join(root, name), out);
console.log(next);
