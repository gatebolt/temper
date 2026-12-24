write_base_repo
cat > .claude/temper.md <<'TEXT'
# greet

- Gates: node --test; node scripts/lint.js; node scripts/typecheck.js; node scripts/format.js
TEXT
cat > package.json <<'TEXT'
{
  "name": "greet",
  "version": "1.0.0",
  "type": "module",
  "engines": { "node": ">=20" },
  "bin": { "greet": "src/cli.js" },
  "scripts": { "test": "node --test", "typecheck": "node scripts/typecheck.js", "format": "node scripts/format.js" }
}
TEXT
cat > scripts/typecheck.js <<'TEXT'
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const EXPORTED = /(?:\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*)?export function (\w+)\(([^)]*)\)/g;
const OBJECT = /\{[^}]*\}/g;

function errorsIn(path) {
  return [...readFileSync(path, 'utf8').matchAll(EXPORTED)].flatMap(([, doc = '', name, parameters]) => {
    const wanted = parameters.replace(OBJECT, 'object').split(',').filter((each) => each.trim() !== '').length;
    const typed = doc.match(/@param \{/g)?.length ?? 0;
    return typed === wanted ? [] : [`${path}: ${name} has ${wanted} parameters, but @param types ${typed}`];
  });
}

const errors = readdirSync('src').flatMap((file) => errorsIn(join('src', file)));
for (const error of errors) console.error(error);
console.log(`Type check: ${errors.length} errors`);
process.exitCode = errors.length > 0 ? 1 : 0;
TEXT
cat > scripts/format.js <<'TEXT'
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const LONGEST = 60;

function longLinesIn(path) {
  return readFileSync(path, 'utf8')
    .split('\n')
    .flatMap((line, index) => (line.length > LONGEST ? [`${path}:${index + 1}`] : []));
}

const found = ['src', 'test'].flatMap((dir) => readdirSync(dir).flatMap((file) => longLinesIn(join(dir, file))));
for (const place of found) console.error(`${place}: longer than ${LONGEST} characters`);
console.log(`Format check: ${found.length} long lines`);
process.exitCode = found.length > 0 ? 1 : 0;
TEXT
cat > src/greet.js <<'TEXT'
/**
 * @param {string} name
 * @returns {string}
 */
export function greet(name) {
  return `Hello, ${name}!`;
}
TEXT
start_branch
design_shout
plan_shout
write_shout_card
