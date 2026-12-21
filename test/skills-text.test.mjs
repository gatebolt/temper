import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { CARD_TYPES, TYPES } from '../lib/conventional.ts';
import { parseHandoff } from '../lib/team/handoff.ts';
import { parsePlan } from '../lib/team/plan.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const skill = (name) => readFileSync(join(ROOT, 'skills', name, 'SKILL.md'), 'utf8');
const command = (name) => readFileSync(join(ROOT, 'commands', `${name}.md`), 'utf8');
const doc = (name) => (name === 'ticket' ? skill('work-kaneo') : ['feature', 'bug', 'refactor'].includes(name) ? skill(`work-${name}`) : command(name));
const ROLES = ['tech-lead', 'engineer', 'reviewer', 'qa', 'check', 'investigator'];
const role = (name) => skill(`role-${name}`).replace(/\n\s*/g, ' ');
const between = (text, from, to) => text.slice(text.indexOf(from), to ? text.indexOf(to, text.indexOf(from)) : undefined);

test('check keeps the full panel as its default and offers a light one', () => {
  const check = skill('check');
  assert.match(check, /\*\*Panel\*\* — `full`[^\n]*default/);
  assert.match(check, /not run — light panel/);
  assert.match(check, /\*\*Security sits only when the branch earns it\.\*\*/);
  assert.match(check.replace(/\n\s*/g, ' '), /`light` seats Standards, Spec, Architecture and[^.]*Quality/);
});

test('every role skill writes its handoff last and ends with done', () => {
  const rules = role('rules');
  assert.match(rules, /\.scratch\/<slug>\/handoffs\/<task>\.<role>\.r<round>\.<session>\.md/);
  assert.match(rules, /The last line of the file is `done`/);
  assert.match(rules, /commit it with the work/);
  assert.match(rules, /The last line you print is the summary/);
  for (const name of ROLES) {
    const raw = skill(`role-${name}`);
    const text = role(name);
    assert.match(raw, new RegExp(`^name: role-${name}$`, 'm'), name);
    assert.match(text, /`temper:role-rules`/, name);
    assert.match(text, /`temper:progress`/, name);
    const sections = raw.split('\n').filter((l) => /^## \d+\. /.test(l));
    assert.match(sections.at(-1), /handoff/i, name);
    const example = /^```handoff\n([\s\S]*?)^```/m.exec(raw);
    assert.ok(example, `${name}: a handoff example`);
    const task = name === 'tech-lead' || name === 'check' || name === 'qa' ? 'card' : '2';
    const parsed = parseHandoff(`${task}.${name}.r1.s-1.md`, example[1]);
    assert.ok(!('error' in parsed), `${name}: ${parsed.error}`);
    assert.equal(example[1].trimEnd().split('\n').at(-1), 'done', name);
  }
});

test('the tech lead writes the three fixed plan lines', () => {
  const raw = skill('role-tech-lead');
  const t = role('tech-lead');
  assert.match(t, /`### Task N: <name>`/);
  assert.match(t, /`- Model: <basic\|standard\|strong> — <reason>`/);
  assert.match(t, /`- Files: <paths, comma-separated>`/);
  const plan = /^```markdown\n([\s\S]*?)^```/m.exec(raw);
  assert.ok(plan, 'a plan example');
  const parsed = parsePlan(plan[1]);
  assert.ok(!('error' in parsed), parsed.error);
  assert.ok(parsed.tasks.length >= 2);
  assert.match(t, /exact code is `basic`/);
  assert.match(t, /described in words or touching several files is `standard`/);
  assert.match(t, /design or risky work is `strong`/);
  assert.match(t, /when unsure, `standard`/);
  assert.match(t, /1, 2, 3, 5, 8 or 13/);
  assert.match(t, /over 5/);
  assert.match(t, /`superpowers:systematic-debugging`/);
  assert.match(t, /`mattpocock-skills:research`/);
  assert.match(t, /`failing-test:`/);
  assert.match(t, /`options:`[^.]*`recommendation:`/);
  for (const name of ['rules', ...ROLES]) assert.doesNotMatch(role(name), /\b(Haiku|Sonnet|Opus)\b/, name);
});

test("the reviewer never reruns the engineer's tests", () => {
  const r = role('reviewer');
  assert.match(r, /never reruns them/);
  assert.match(r, /`tests:`/);
  assert.match(r, /`blocking: <id> <text>`/);
  assert.match(r, /`minor: <id> <text>`/);
  assert.match(r, /`temper:stack-skills`' Reviewing section/);
  assert.doesNotMatch(r, /`(node --test|npm test|pnpm test)/);
});

test('the investigator changes nothing', () => {
  const i = role('investigator');
  assert.match(i, /changes no file/);
  assert.match(i, /commits only its handoff/);
  assert.match(i, /`path: A\|B\|C`/);
  assert.match(i, /`affects: this card\|every card`/);
  assert.match(i, /anything outside the repo's tracked files/);
  assert.doesNotMatch(i, /Writing section|git commit -a|git add -A/);
});

test('the investigator of a quiet session writes look: working or stuck', () => {
  const i = role('investigator');
  assert.match(i, /`look: working\|stuck`/);
  assert.match(i, /quiet/);
  const example = /^```handoff\n([\s\S]*?)^```/gm;
  const looks = [...skill('role-investigator').matchAll(example)].map(([, body]) => parseHandoff('1.investigator.r1.s.md', body));
  assert.ok(looks.some((x) => !('error' in x) && x.fields.look === 'working'), 'an example with look: working');
});

test('the check role only reports', () => {
  const c = role('check');
  assert.match(c, /only reports/);
  assert.match(c, /`temper:check` in mode `review`/);
  assert.match(c, /Panel `full`/);
  assert.match(c, /quality seat yes/);
  assert.match(c, /`temper:architecture-reviewer`/);
  assert.doesNotMatch(c, /mode `build`/);
  assert.match(c, /Constraints and Out of scope are binding/);
  assert.match(c, /welcome extras/);
  assert.match(c, /the repro and expected behaviour, its Out of scope and its Constraints/);
});

test('role-rules force-add only the handoff and the plan, never shots or build output', () => {
  const r = role('rules');
  assert.match(r, /`git add -f` only your handoff, and the Tech lead its `plan\.md`/);
  assert.match(r, /Screenshots under `shots\/` and build output stay uncommitted/);
  assert.doesNotMatch(r, /anything else of yours under/);
});

test('role-rules forbid push, PR, merge and tool fixes', () => {
  const r = role('rules');
  assert.match(r, /Never push, in any form/);
  assert.match(r, /never open, approve or merge a pull request/);
  assert.match(r, /never merge into the base branch/);
  assert.match(r, /Never fix a tool/);
  assert.match(r, /write only the raw error as `stuck:` and stop/);
  assert.match(r, /A red test while you work is normal/);
  assert.match(r, /Write only inside the card's worktree and `\$TMPDIR`/);
  assert.match(r, /only through `temper-board`/);
});

test('no file mentions /temper:card', () => {
  assert.ok(!existsSync(join(ROOT, 'skills', 'card')));
  const walk = (dir) => readdirSync(join(ROOT, dir), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
  const files = [...walk('commands'), ...walk('skills'), ...walk('agents'), ...walk('lib'), ...walk('bin'), ...walk('test/helpers')];
  for (const file of files) assert.doesNotMatch(readFileSync(join(ROOT, file), 'utf8'), /temper:card\b|skills\/card\b/, file);
  assert.doesNotMatch(readFileSync(join(ROOT, 'README.md'), 'utf8'), /\/temper:card\b/);
});

test('role-rules say commit titles are conventional and the hook adds scope and trailers', () => {
  const r = role('rules');
  assert.match(r, /`<type>: <what>`/);
  assert.match(r, /feat, fix, refactor, chore, docs, test, perf, build, ci, style, revert/);
  assert.match(r, /hook adds the card's ticket as the scope and the `Temper-Card` and `Temper-Sessions` trailers/);
});

test("role-rules' branch kind for each card type is the type its PR title and commits get", () => {
  const r = role('rules');
  const m = /The \*\*kind\*\* is `feat` for a Story, an Improvement or an Epic, `fix` for a Bug and `refactor` for a Chore; a Spike's is `chore`/
    .exec(r);
  assert.ok(m, 'the kind sentence');
  const said = { story: 'feat', improvement: 'feat', epic: 'feat', bug: 'fix', chore: 'refactor', spike: 'chore' };
  for (const [type, kind] of Object.entries(said)) assert.equal(CARD_TYPES[type], kind, type);
  assert.match(r, /A commit that changes what the code does takes the card's kind/);
});

const team = () => command('team').replace(/\n\s*/g, ' ');

test('the grill writes Constraints and Out of scope on every story, bug and chore', () => {
  const a = team();
  for (const type of ['Story', 'Bug', 'Chore']) {
    const start = a.indexOf(`**${type}:**`);
    assert.ok(start >= 0, type);
    const ends = [a.indexOf('- **', start + 4), a.indexOf('. Constraints are', start)].filter((i) => i > 0);
    const entry = a.slice(start, Math.min(...ends));
    assert.match(entry, /Out of scope/, type);
    assert.match(entry, /Constraints/, type);
  }
  assert.match(a, /Constraints[^.]*copied word for word from the Initiative's grill record/);
});

test('the grill settles whether the app runs or needs a service, and docker follows it', () => {
  const a = team();
  assert.match(a, /runs a service[^.]*or needs one to run against/);
  assert.match(a, /`No Docker: <reason>` is a Constraint on every card/);
  assert.doesNotMatch(a, /Every project needs a working `docker compose` setup/);
  assert.match(a, /Docker Story[^.]*only when the app runs a service or needs one/);
});

test('the grill can rule out a standard, but never test-first or coverage', () => {
  const a = team();
  assert.match(a, /rule out any other temper standard/);
  assert.match(a, /Test-first and the 90% changed-line coverage are never ruled out/);
});

test('a card fixes a breach of its constraints or out of scope before landing', () => {
  const r = role('rules');
  assert.match(r, /breaks a Constraint or adds an Out-of-scope item is a blocking finding/);
  assert.match(r, /removed in this card before it lands/);
  assert.match(r, /never a follow-up card, never a question/);
  assert.match(r, /A card with no `## Constraints` section has no constraints/);
  assert.match(role('reviewer'), /`temper:role-rules`' Constraints/);
});

test('the welcome extras are listed, limited, and never a breach', () => {
  const r = role('rules');
  for (const extra of [/config and environment input/, /SIGINT\/SIGTERM/, /coverage thresholds/, /`--help` text/, /tests beyond the acceptance criteria/]) {
    assert.match(r, extra);
  }
  assert.match(r, /never adds a dependency, a service, a deployment or infrastructure file/);
  assert.match(r, /A card's Constraint beats an extra/);
  assert.match(r, /An extra is never a breach/);
  for (const name of ['reviewer', 'check']) assert.match(role(name), /welcome extras/, name);
});

test('a No Docker card tests the built program directly, under $TMPDIR', () => {
  const qa = role('qa');
  assert.doesNotMatch(qa, /Every project needs a working `docker compose` setup/);
  assert.match(qa, /Without a `No Docker` Constraint/);
  assert.match(qa, /With a `No Docker` Constraint on the card \(an epic included\)/);
  assert.match(qa, /throwaway folder under `\$TMPDIR`/);
  const compose = between(role('rules'), '**Docker compose.**', '**Rulings.**');
  assert.match(compose, /from a container on the compose network/);
  assert.match(compose, /never from the host's `localhost`/);
  for (const name of ['qa', 'tech-lead']) {
    assert.doesNotMatch(role(name), /host's `localhost`/, name);
    assert.match(role(name), /`temper:role-rules`' \*\*Docker compose\*\*/, name);
  }
  const standard = between(role('tech-lead'), 'The testing standard');
  assert.match(standard, /runs a service or needs one to run against/);
  assert.match(standard, /`No Docker` Constraint[^.]*call the built program directly/);
  assert.match(standard, /the shipped program works for a real user/);
  assert.match(standard, /every story with a UI, API or CLI/);
});

test('the Epic card carries Constraints, and the service decision is settled for every ask', () => {
  const a = team();
  const start = a.indexOf('**Epic:**');
  const entry = a.slice(start, a.indexOf('- **Story:**', start));
  assert.match(entry, /Constraints/);
  assert.match(a, /For every ask, a new app or an existing repo, the grill settles and records one decision first/);
  assert.match(a, /For a new app, the first epic is Foundations/);
});

test('the project grill records No Docker, and the check intent carries Constraints', () => {
  assert.match(role('check'), /its Out of scope and its Constraints/);
  assert.match(team(), /records it in the grill record as `No Docker: <reason>`/);
});

test('a breach is judged on what the branch changes, loses to no criterion, and blocks on budget', () => {
  const r = role('rules');
  assert.match(r, /Anything this branch adds or changes that breaks a Constraint/);
  assert.match(r, /If the fix rounds run out first, the Flow lead blocks the card/);
  assert.doesNotMatch(r, /A Constraint beats a conflicting acceptance criterion/);
});

test('the Gates format example is not compose-only, and compose is conditional', () => {
  const a = team();
  const e = role('engineer');
  assert.match(a, /`- Gates: npm ci; npm run build; npm test`: temper splits/);
  assert.match(e, /`- Gates: npm ci; npm run build; npm test`: temper splits/);
  assert.doesNotMatch(a, /`- Gates: [^`]*docker compose run --rm e2e`: temper splits/);
  assert.doesNotMatch(e, /`- Gates: [^`]*docker compose run --rm e2e`: temper splits/);
  assert.match(a, /When the app runs a service or needs one, it needs a working `docker compose` setup\. In that case, the Story adds an `e2e` service/);
  assert.match(a, /In that case, the `Gates:` line runs those tests with `docker compose run --rm e2e`/);
});

test('ticket and team grill in one numbered batch, each question with a recommendation', () => {
  for (const name of ['ticket', 'team']) {
    const c = doc(name).replace(/\n\s*/g, ' ');
    assert.match(c, /numbered/, name);
    assert.match(c, /recommended answer/, name);
    assert.match(c, /skipped.*recommendation/, name);
    assert.doesNotMatch(c, /one question per message/, name);
    assert.doesNotMatch(c, /one question at a time/, name);
  }
});

test('ticket and team stop on an unlinked repo, and never link it themselves', () => {
  for (const name of ['ticket', 'team']) {
    const c = doc(name).replace(/\n\s*/g, ' ');
    assert.match(c, /run \/temper:setup first/, name);
    assert.doesNotMatch(c, /project-create|project-link/, name);
  }
});

test('setup links the board and writes both link lines', () => {
  const s = command('setup');
  assert.match(s, /- Board: kaneo project/);
  assert.match(s, /- GitHub:/);
});

test('setup asks for the bot email once and saves it as bot= in the key file', () => {
  const s = command('setup');
  assert.match(s, /bot=/);
  assert.match(s, /ai-snr-dev/);
  assert.match(s, /AI Snr Dev/);
});

test('setup recommends no placeholder bot address and refuses example domains', () => {
  const s = command('setup').replace(/\n\s*/g, ' ');
  assert.doesNotMatch(command('setup'), /@example\.(com|net|org)/);
  assert.doesNotMatch(readFileSync(join(ROOT, 'README.md'), 'utf8'), /ai-snr-dev@example\.com/);
  assert.match(s, /with no recommended or default address/);
  assert.match(s, /Refuse an address at `example\.com`, `example\.net` or `example\.org`/);
  assert.match(s, /on `placeholder-bot`, say the saved address is a placeholder/);
});

test("setup says a member bot's wrong role and asks before bot-role changes it, never an owner's", () => {
  const s = command('setup').replace(/\n\s*/g, ' ');
  assert.match(s, /When `bot\.role` is set, the account is already a member/);
  assert.match(s, /temper never changes an owner's role/);
  assert.match(s, /ask once: \*Change AI Snr Dev's role from `<role>` to `ai-snr-dev`\?\*/);
  assert.match(s, /On yes, run `temper-board bot-role --workspace <workspace id>`/);
});

test('setup orders the columns and asks before deleting an empty To Do', () => {
  const s = command('setup').replace(/\n\s*/g, ' ');
  assert.doesNotMatch(s, /never renames, reorders/);
  assert.match(s, /column-delete-todo/);
  assert.match(s, /column-delete-todo[^]*If it refuses[^]*To Do is kept[^]*carry on/);
  assert.match(s, /otherFinalColumns/);
  assert.match(s, /without a status/);
  assert.match(s, /Delete the empty To Do column\?/);
});

test('ticket offers Ready at once, and the switch to a project when the ask is too big', () => {
  const t = skill('work-kaneo').replace(/\n\s*/g, ' ');
  assert.match(t, /Move it to Ready now\?/);
  assert.match(t, /Switch to \/temper:team\?/);
});

test('the engineer works from the base it is given and the note the Flow lead sends', () => {
  const e = role('engineer');
  assert.match(e, /base=/);
  assert.match(e, /CI failed:/);
  assert.match(e, /Conflict:/);
  assert.match(e, /If the merge can't be resolved, abort it and write `stuck:` with the conflicting files/);
  assert.doesNotMatch(e, new RegExp('bare repo|plain git|TEMPER_' + 'ORIGIN', 'i'));
});

test('no command or skill mentions /temper:auto', () => {
  const files = [
    ...readdirSync(join(ROOT, 'commands')).map((f) => join(ROOT, 'commands', f)),
    ...readdirSync(join(ROOT, 'skills')).map((d) => join(ROOT, 'skills', d, 'SKILL.md')),
  ];
  for (const file of files) assert.doesNotMatch(readFileSync(file, 'utf8'), /\/temper:auto/, file);
});

const readme = () => readFileSync(join(ROOT, 'README.md'), 'utf8').replace(/\n\s*/g, ' ');

test('team makes the gates card and the Docker card Stories, and Record the design a Chore', () => {
  const a = command('team').replace(/\s+/g, ' ');
  assert.match(a, /its first card is the gates Story/);
  assert.match(a, /add the gates Story first/);
  assert.match(a, /a Docker Story, only when the app runs a service or needs one/);
  assert.doesNotMatch(a, /gates Chore|Docker Chore/);
  assert.match(a, /a Chore titled `Record the design`/);
  const r = readme().replace(/\s+/g, ' ');
  assert.match(r, /An existing repo gets that Story too/);
});

const DOCS = [
  'README.md',
  ...readdirSync(join(ROOT, 'commands')).map((f) => `commands/${f}`),
  ...readdirSync(join(ROOT, 'skills')).map((d) => `skills/${d}/SKILL.md`),
  ...readdirSync(join(ROOT, 'agents')).map((f) => `agents/${f}`),
];

test('no command, skill or the README names temper-watch but as the service and its folders', () => {
  const allowed = /\.local\/(state|share)\/temper-watch\b|\btemper-watch\.service\b|`temper-watch` service\b|`temper-watchdog` service\b/g;
  for (const file of DOCS) {
    const text = readFileSync(join(ROOT, file), 'utf8').replace(/\s+/g, ' ').replace(allowed, '');
    assert.doesNotMatch(text, /.{0,60}temper-watch.{0,40}/, file);
  }
});

const temperHelp = (...args) => spawnSync(process.execPath, [join(ROOT, 'bin', 'temper'), ...args, '--help'], { encoding: 'utf8' }).stdout;
const temperCommands = () => new Map([...temperHelp().matchAll(/^  ([\w-]+) {2,}/gm)].map(([, name]) => [name, temperHelp(name)]));

// A fence can be indented, in a list or in a quote.
const FENCE = /^([> \t]*)```[^\n]*\n([\s\S]*?)^\1```/gm;

// What a text tells the reader to run and temper doesn't have: in a block, in backticks, or in plain words after a verb.
function unknownTemper(text, commands) {
  const blocks = [...text.matchAll(FENCE)].flatMap(([, , body]) => body.split('\n').map((line) => line.replace(/^[> \t]+|\s#.*$/g, '')));
  const rest = text.replace(FENCE, '').replace(/\n[> \t]*/g, ' ');
  const spans = [...rest.matchAll(/`([^`]+)`/g)].map(([, code]) => code);
  const prose = [...rest.replace(/`[^`]*`/g, '').matchAll(/\b(?:run|runs|re-run|type|try) (temper [a-z][^.,;:]*)/gi)].map(([, said]) => said);
  const found = [];
  for (const code of [...blocks, ...spans, ...prose]) {
    for (const part of code.split(/&&|\|\||[;|]/)) {
      const [, name, args] = /^\s*(?:sudo )?temper ([a-z][\w-]*)(?![\w:])(.*)$/.exec(part) ?? [];
      if (!name) continue;
      const help = commands.get(name);
      if (!help) found.push(`temper ${name}`);
      else for (const [flag] of args.matchAll(/--[a-z-]+/g)) if (flag !== '--help' && !help.includes(flag)) found.push(`temper ${name} ${flag}`);
    }
  }
  return found;
}

test('the command check catches a command or a flag that temper lacks, wherever it is written', () => {
  const commands = temperCommands();
  for (const [text, found] of [
    ['Use `temper restart`.', 'temper restart'],
    ['```sh\ntemper restart\n```', 'temper restart'],
    ['1. Do this:\n\n   ```\n   npm install -g x && temper restart --now\n   ```\n', 'temper restart'],
    ['Then run temper restart.', 'temper restart'],
    ['Then run\ntemper restart.', 'temper restart'],
    ['`temper stop --now`', 'temper stop --now'],
    ['```\ntemper logs --follow   # all\n```', 'temper logs --follow'],
  ]) assert.deepEqual(unknownTemper(text, commands), [found], text);
  for (const text of ['`temper update --now`', '```\ntemper install --paused\n```', 'temper writes a file.', '`temper: landing — landed`', '`temper <command> --help`']) {
    assert.deepEqual(unknownTemper(text, commands), [], text);
  }
});

test('every temper command and flag that the docs name exists, and the README names every command', () => {
  const commands = temperCommands();
  assert.ok(commands.size > 5);
  const r = readme();
  for (const name of commands.keys()) assert.match(r, new RegExp(`\\btemper ${name}\\b`), name);
  for (const file of DOCS) assert.deepEqual(unknownTemper(readFileSync(join(ROOT, file), 'utf8'), commands), [], file);
});

test('setup ends its board pass by naming how the watcher is installed', () => {
  const s = command('setup');
  const pass = s.slice(s.indexOf('## 5. Link the board'), s.indexOf('## 6.'));
  const last = pass.slice(pass.indexOf('\n6. '));
  assert.match(last, /`npm install -g @gatebolt\/temper`/);
  assert.match(last, /`temper install`/);
  assert.match(last.slice(last.indexOf('Done when')), /`temper install`/);
});

test("the README's links to its own sections lead somewhere", () => {
  const raw = readFileSync(join(ROOT, 'README.md'), 'utf8').replace(FENCE, '');
  const slugs = [...raw.matchAll(/^#{1,6} (.+)$/gm)].map(([, title]) => title.toLowerCase().replace(/[^\w\- ]/g, '').replaceAll(' ', '-'));
  const links = [...raw.matchAll(/\]\(#([^)]+)\)/g)].map(([, to]) => to);
  assert.ok(links.length > 0);
  for (const to of links) assert.equal(slugs.filter((slug) => slug === to).length, 1, to);
});

test('the README says how to go back from a bad version, and how to withdraw one', () => {
  const raw = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const part = (from, to) => raw.slice(raw.indexOf(from), raw.indexOf(to, raw.indexOf(from) + from.length));
  const update = part('#### Update it', '\n#### ');
  for (const t of ['npm install -g @gatebolt/temper@<', 'temper start', 'temper stop']) assert.ok(update.includes(t), t);
  const releasing = raw.slice(raw.indexOf('## Releasing'));
  for (const t of ['npm deprecate', 'git tag v', 'git push origin v']) assert.ok(releasing.includes(t), t);
});

test('the README makes the dependency install step hard to miss, and says how to see the cause', () => {
  const r = readme();
  const clone = r.slice(r.indexOf('### From a clone'), r.indexOf('### Keep it to the repos'));
  assert.match(clone, /> \*\*Install the dependencies first\.\*\*/);
  assert.match(clone, /drops temper entirely/);
  assert.match(clone, /--debug-file/);
  assert.match(clone, /is not installed/);
});

test('the README says tests skip compose under a No Docker constraint', () => {
  const r = readme();
  assert.match(r, /`No Docker` Constraint/);
});

test('the README documents ticket, team and the temper command, and how to make the key file', () => {
  const raw = readFileSync(join(ROOT, 'README.md'), 'utf8');
  for (const section of ['`/temper:work`', '`/temper:team`', 'The `temper` command']) {
    assert.match(raw, new RegExp(`^#{2,3} ${section.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}$`, 'm'), section);
  }
  const r = readme();
  for (const text of ['~/.config/temper/kaneo', 'chmod 600', 'npm install -g @gatebolt/temper', 'temper install', 'temper status']) {
    assert.ok(r.includes(text), text);
  }
});

test('the README has nothing left of /temper:auto and plain git', () => {
  const r = readme();
  assert.doesNotMatch(r, /\/temper:auto/);
  assert.doesNotMatch(r, /bare repo/i);
  assert.doesNotMatch(r, /TEMPER_KANEO_TOKEN/);
  assert.doesNotMatch(r, /one question at a time/i);
});

test('check skips its first gate run only on the main session\'s own run of HEAD', () => {
  const check = skill('check').replace(/\n\s*/g, ' ');
  const s = check.slice(check.indexOf('## 1. Gates'), check.indexOf('## 2.'));
  assert.match(s, /main session/);
  assert.match(s, /current `HEAD`/);
  assert.match(s, /clean tree/);
  assert.match(s, /subagent's report doesn't count/);
  assert.match(s, /With a baseline, compare that run's output/);
});

test("a local run's commits and PR title follow the watcher's conventional format", () => {
  const start = skill('start').replace(/\n\s*/g, ' ');
  const s = start.slice(start.indexOf('## Commits and titles'), start.indexOf('## 1.'));
  assert.match(s, /`<type>: <what>`/);
  assert.match(s, /`<type>\(<ticket>\): <what>`/);
  assert.match(s, /feat, fix, refactor, chore, docs, test, perf, build, ci, style, revert/);
  assert.match(s, /A commit that changes what the code does takes the run's kind/);
  assert.match(s, /the same as the watcher's/);
  const finish = skill('finish').replace(/\n\s*/g, ' ');
  const d = finish.slice(finish.indexOf('## 1. Write the description'), finish.indexOf('## 2.'));
  assert.match(d, /start's \*\*Commits and titles\*\*/);
  assert.match(d, /`Temper-Card: <ticket>`/);
  assert.doesNotMatch(d, /The title is short, plain/);
  // Local commits carry no trailers; only the PR description ends with Temper-Card.
  assert.match(s, /Local commits carry no trailers/);
  assert.match(s, /no `Co-Authored-By`/);
  // The kind already is the conventional type.
  assert.match(s, /never `feature:` or `bug:`/);
  // The ticket is the card only when the ask is that card's build, asked at the slug question.
  assert.match(s, /only when the ask is the build of that card/);
  const two = start.slice(start.indexOf('## 2. Name the work'), start.indexOf('## 3.'));
  assert.match(two, /ticket/);
  // The ticket is durable: written to .scratch/<slug>/ticket and read from there.
  assert.match(s, /`\.scratch\/<slug>\/ticket`/);
  const three = start.slice(start.indexOf('## 3. Create the worktree'), start.indexOf('## 4.'));
  assert.match(three, /`\.scratch\/<slug>\/ticket`/);
  assert.match(d, /`\.scratch\/<slug>\/ticket`/);
  const feature = skill('work-feature').replace(/\n\s*/g, ' ');
  const b1 = feature.slice(feature.indexOf('### B1.'), feature.indexOf('### B2.'));
  assert.match(b1, /start's \*\*Commits and titles\*\*/);
  // The standards PR follows the same format, as chore.
  const standards = skill('standards').replace(/\n\s*/g, ' ');
  const pr = standards.slice(standards.indexOf('5. **The pull request.**'), standards.indexOf('6. **Only once'));
  assert.match(pr, /start's \*\*Commits and titles\*\*/);
  assert.match(pr, /`chore`/);
});

test('finish skips its re-gate only when git shows nothing but .scratch deletions', () => {
  const finish = skill('finish').replace(/\n\s*/g, ' ');
  const s = finish.slice(finish.indexOf('## 3. Gates, once more'), finish.indexOf('## 4.'));
  assert.match(s, /`git diff --name-status <commit> HEAD`/);
  assert.match(s, /`D` under `\.scratch\/<slug>\/`/);
  assert.match(s, /no `Commit:` sha/);
  assert.match(s, /run every gate command again/);
  assert.match(s, /`finish: gates — skipped/);
});

test('the local build gives the plan writer the check rule, word for word', () => {
  const squash = (s) => s.replace(/\n\s*/g, ' ');
  const f = squash(skill('work-feature'));
  const b2b3 = f.slice(f.indexOf('### B2. Write the plan'), f.indexOf('### B4.'));
  for (const phrase of [
    'the Gates line is checked once, after the last task; it is never a Global Constraint or a task step, and no task step runs the Gates line or the compose e2e',
    'a test that does the setup twice, never a rerun of the stack',
    '- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it\'s known by; when none do, run no tests; never a gate command or the full suite.',
    'may run the compose e2e once, to see them pass, never twice',
  ]) {
    assert.ok(b2b3.includes(phrase), `work-feature: ${phrase}`);
  }
  assert.match(b2b3, /`## Global Constraints`/);
});

test('feature implementers test by reference; the controller runs the gates once at the end', () => {
  const f = skill('work-feature').replace(/\n\s*/g, ' ');
  const start = f.indexOf('## Handing back to temper');
  const pinned = f.slice(start, f.indexOf('```', start));
  assert.match(pinned, /the name it's known by/);
  assert.match(pinned, /none do, run no tests/);
  assert.match(pinned, /before the final whole-branch review, the controller/);
  assert.match(pinned, /not an implementer/);
});

test('feature carries the test rule into every implementer\'s brief', () => {
  const f = skill('work-feature').replace(/\n\s*/g, ' ');
  const b5 = f.slice(f.indexOf('### B5. Build'), f.indexOf('### B6.'));
  assert.match(b5, /`superpowers:subagent-driven-development`/);
  assert.match(b5, /every implementer's brief/);
});

test('bug tests by reference while debugging and gates once at the end', () => {
  const b = skill('work-bug').replace(/\n\s*/g, ' ');
  assert.match(b, /the name it's known by/);
  assert.match(b, /once, when the fix is committed/);
});

test('feature, bug and refactor keep today\'s review: full panel, per-task reviewers', () => {
  for (const name of ['feature', 'bug', 'refactor']) {
    const c = doc(name);
    assert.doesNotMatch(c, /temper-review-plan|--full|light/, name);
  }
  assert.match(skill('work-feature'), /the choice is \*\*Subagent-Driven\*\*/);
  assert.doesNotMatch(skill('work-feature'), /`superpowers:executing-plans`/);
  assert.match(skill('work-feature'), /quality seat \*\*no\*\*/);
  for (const name of ['bug', 'refactor']) assert.match(doc(name), /^- quality seat yes$/m, name);
  assert.match(skill('work-refactor'), /Load `temper:reshape`/);
});

test('the README names what brings recognised standards to every workflow', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  for (const t of ['architecture-reviewer', 'temper:standards', 'temper:stack-skills', 'chore/standard-tools']) assert.ok(readme.includes(t), t);
});

test('reshape tests by reference within a step and gates once per step', () => {
  const r = skill('reshape').replace(/\n\s*/g, ' ');
  const s = r.slice(r.indexOf('## 3. Move it in steps'));
  assert.match(s, /the name it's known by/);
  assert.match(s, /none do, run no tests/);
  assert.match(s, /run the Gates once on that commit/);
  assert.match(s, /amend/);
});

test('check hands every seat its gate record so seats don\'t re-run the gates', () => {
  const check = skill('check').replace(/\n\s*/g, ' ');
  const panel = check.slice(check.indexOf('## 2. The review panel'), check.indexOf('## 3.'));
  assert.match(panel, /gate record/);
  assert.match(panel, /every gate run the main session made on an earlier commit/);
  assert.match(panel, /still in front of you/);
  assert.match(panel, /doesn't run the gates again on a commit that has a record/);
});

test('feature\'s controller runs the gates once before the final whole-branch review', () => {
  const f = skill('work-feature').replace(/\n\s*/g, ' ');
  const b5 = f.slice(f.indexOf('### B5. Build'), f.indexOf('### B6.'));
  assert.match(b5, /run every gate command once yourself/);
  assert.match(b5, /before (its|the) final whole-branch review/);
});

test('by-reference testing runs only files that name the change; the gate run covers the rest', () => {
  for (const [name, text] of [['feature', skill('work-feature')], ['bug', skill('work-bug')], ['reshape', skill('reshape')]]) {
    const t = text.replace(/\n\s*/g, ' ');
    assert.match(t, /run only the test files that mention it/, name);
    assert.match(t, /reaches it only indirectly is left to the gate run/, name);
  }
});

test('check skips its first gate run whenever the main session\'s own run on HEAD is in front of it', () => {
  const check = skill('check').replace(/\n\s*/g, ' ');
  assert.match(check, /The first gate run is skipped when the main session/);
  assert.doesNotMatch(check, /may be skipped/);
});

test('role-rules name the one gh call exactly as the guard allows it', () => {
  const r = role('rules');
  assert.match(r, /`gh repo view --json defaultBranchRef -q \.defaultBranchRef\.name`/);
  assert.match(r, /any other `gh` command, or another form of this one, is refused/i);
});

test('the grills make new code a story or improvement, never a chore, which runs the refactor process', () => {
  const ticket = skill('work-kaneo').replace(/\s+/g, ' ');
  assert.match(ticket, /\*\*story:\*\* something new: new code, a new file/);
  assert.match(ticket, /a card that adds code or behaviour is never a chore, however small \(adding `lib\/sum\.js` is a story\)/);
  assert.match(command('team').replace(/\s+/g, ' '), /a card that adds code is never a Chore/);
});

test('the stack-skills skill picks skills from the stack, never from temper.md', () => {
  const s = skill('stack-skills').replace(/\n\s*/g, ' ');
  assert.match(s, /name: stack-skills/);
  for (const h of ['## The stack', '## Choosing', '## Writing', '## Reviewing', '## What to record']) assert.ok(s.includes(h), h);
  assert.match(s, /package\.json/);
  assert.match(s, /at most four/);
  assert.match(s, /Not checked/);
  assert.match(s, /`Skills:`/);
  assert.doesNotMatch(s, /Skills field|declared/);
});

test('the architecture reviewer blocks only on conventions and clear-cut structure', () => {
  const a = readFileSync(join(ROOT, 'agents', 'architecture-reviewer.md'), 'utf8').replace(/\n\s*/g, ' ');
  assert.match(a, /name: architecture-reviewer/);
  assert.match(a, /tools: Read, Grep, Glob, Bash, Skill/);
  assert.match(a, /`mattpocock-skills:codebase-design`/);
  assert.match(a, /never edits/i);
  for (const b of [/framework convention/i, /circular dependenc/i, /layer boundary/i]) assert.match(a, b);
  assert.match(a, /\*\*note\*\*/);
  assert.match(a, /never install/i);
  assert.match(a, /Name the source/);
  assert.match(a, /with no source to name/);
});

test('check seats Architecture and judges standards against recognised tools and stack skills', () => {
  const check = skill('check').replace(/\n\s*/g, ' ');
  const panel = check.slice(check.indexOf('## 2. The review panel'), check.indexOf('## 3.'));
  assert.match(panel, /\| \*\*Architecture\*\* \|[^|]*`temper:architecture-reviewer`/);
  assert.match(panel, /`temper:stack-skills`' Reviewing section/);
  assert.match(panel, /\| \*\*Standards\*\* \|[^|]*stack skills/);
  assert.match(panel, /recognised standards/);
  assert.match(panel, /that config is the standard for the category/);
  assert.match(panel, /recognised-standard breaches beyond it are notes/);
  assert.match(panel, /stack-skill rule/);
  assert.match(panel, /no code/);
  assert.match(panel, /Take that from the caller when it gives one/);
  assert.match(check, /- Architecture: <outcome> \| not run — no code in the diff/);
  assert.match(check, /no installed skill for/);
  const fixes = check.slice(check.indexOf('## 3. Fixes'), check.indexOf('## 4.'));
  assert.match(fixes, /`temper:stack-skills`' Writing section/);
});

test('every writer loads the stack skills before writing code', () => {
  const writers = [['feature', skill('work-feature')], ['bug', skill('work-bug')], ['reshape', skill('reshape')], ['engineer', skill('role-engineer')]];
  for (const [name, text] of writers) assert.match(text.replace(/\n\s*/g, ' '), /`temper:stack-skills`' Writing section/, name);
  const f = skill('work-feature').replace(/\n\s*/g, ' ');
  const pinned = f.slice(f.indexOf('## Handing back to temper'), f.indexOf('### B4.'));
  assert.match(pinned, /`temper:stack-skills`/);
  const b5 = f.slice(f.indexOf('### B5. Build'), f.indexOf('### B6.'));
  assert.match(b5, /stack skills/);
});

test('setup loads the standards skill and keeps temper.md free of rules', () => {
  const setup = command('setup');
  assert.match(setup, /## 6\. Standard tools/);
  assert.match(setup, /Load `temper:standards`/);
  assert.match(setup, /Six passes/);
  assert.match(setup, /the missing-stack-skills line is shown/);
  assert.doesNotMatch(setup, /Skills:/);
});

test('the standards skill offers recognised tools for empty categories only, in their own pull request', () => {
  const s = skill('standards').replace(/\n\s*/g, ' ');
  for (const t of ['ESLint', 'typescript-eslint', 'Prettier', 'Ruff', 'gofmt', 'go vet', 'staticcheck', 'rustfmt', 'Clippy']) assert.ok(s.includes(t), t);
  assert.match(s, /linter, formatter(,| and) type checker/);
  assert.match(s, /never touched/);
  assert.match(s, /changed since the merge-base/);
  assert.match(s, /no matching file changed/);
  assert.match(s, /leaving out deleted paths/);
  assert.match(s, /test -z "\$\(gofmt -l/);
  assert.match(s, /no read-only mode is never run by this skill/);
  assert.doesNotMatch(s, /git checkout -- \./);
  assert.match(s, /never `--force`/);
  assert.match(s, /Any stop or failure after item 3 removes the worktree/);
  assert.match(s, /`chore\/standard-tools`/);
  assert.match(s, /`gh pr create`/);
  assert.match(s, /a new branch `chore\/standard-tools`, pushed and opened as a pull request/);
  assert.match(s, /declines, nothing is added/);
  assert.match(s, /`\.claude\/temper\.md` itself/);
  assert.match(s, /behaves as today/);
  assert.match(s, /would apply but aren't installed/);
  assert.match(s, /This step runs on every path/);
  assert.match(s, /Whenever this pass stops, step 8 still runs/);
  assert.doesNotMatch(s, /install prompt|\/plugin install/);
});

test('the team gates chore picks lint, format and type tools as temper:standards does', () => {
  const p = command('team').replace(/\s+/g, ' ');
  assert.match(p, /recognised ones in `temper:standards`' `## 2\. The recognised tools` table/);
  assert.match(p, /a category the repo already has a tool for keeps that tool/);
});

test('changed-files scripts are POSIX sh, so they run on macOS bash 3.2 and Linux', () => {
  const raw = skill('standards');
  const s = raw.replace(/\n\s*/g, ' ');
  const section = s.slice(s.indexOf('## 5. Changed files only'), s.indexOf('## 6.'));
  assert.match(section, /must run unchanged on macOS, whose `\/bin\/bash` is 3\.2, and on Linux/);
  assert.match(section, /POSIX sh \(`#!\/bin\/sh`\)/);
  for (const f of ['`mapfile`', '`readarray`', '`<(...)`', '`[[ ]]`']) assert.ok(section.includes(f), f);
  assert.match(section, /Test the list for emptiness before `xargs`/);
  const example = raw.slice(raw.indexOf('## 5. Changed files only')).match(/```sh\n([\s\S]*?)```/)[1];
  assert.match(example, /\[ -z "\$files" \] && exit 0/);
  assert.match(example, /xargs npx eslint --/);
  assert.doesNotMatch(example, /mapfile|readarray|<\(|\[\[/);
  const r = spawnSync('sh', ['-n'], { input: example, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('README explains AI Snr Dev, the kaneo-bot file and the one step done by hand', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  for (const t of ['kaneo-bot', 'ai-snr-dev', 'AI Snr Dev', 'marked verified']) assert.ok(readme.includes(t), t);
});

test('README names conventional titles with the ticket as scope and the trailers', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  for (const t of ['feat(', 'Temper-Card', 'Temper-Sessions']) assert.ok(readme.includes(t), t);
});

test("stack-skills routes tests to superpowers' test-driven-development, judged on the diff", () => {
  const s = skill('stack-skills').replace(/\n\s*/g, ' ');
  const writing = s.slice(s.indexOf('## Writing'), s.indexOf('## Reviewing'));
  const reviewing = s.slice(s.indexOf('## Reviewing'), s.indexOf('## What to record'));
  assert.match(writing, /superpowers:test-driven-development/);
  assert.match(writing, /outside the four-skill cap/);
  assert.match(reviewing, /superpowers:test-driven-development/);
  assert.match(reviewing, /only on what the diff shows/);
  assert.match(reviewing, /mocks/);
  assert.match(reviewing, /refactor/);
});

test("cleanup treats chore/ branches as temper's", () => {
  const c = command('cleanup').replace(/\n\s*/g, ' ');
  assert.match(c, /--list 'feat\/\*' 'fix\/\*' 'refactor\/\*' 'chore\/\*' 'worktree-\*'/);
  assert.match(c, /Only temper's items can be deleted: local `feat\/`, `fix\/`, `refactor\/`, `chore\/`/);
  const r = readme();
  assert.match(r, /`feat\/`, `fix\/`, `refactor\/`, `chore\/`/);
  assert.match(r, /feat\/ fix\/ refactor\/ chore\/ worktree-/);
});

test('a docs-only Chore plans only Markdown files and adds no tests', () => {
  assert.match(role('tech-lead'), /A Chore that asks only for documentation[^.]*only `\.md` files/);
  assert.match(role('tech-lead'), /QA is skipped/);
  assert.match(role('engineer'), /`tests: none — docs only`/);
});
test('the tech lead reads docs/architecture.md before planning', () => {
  assert.match(role('tech-lead'), /`docs\/architecture\.md` exists[^.]*read it before planning/);
});

test('every grill section the kinds skill points to exists', () => {
  const refs = [...skill('kinds').matchAll(/`\$\{CLAUDE_PLUGIN_ROOT\}\/skills\/(work-[\w-]+)\/SKILL\.md`, section `(#+ [^`]+)`/g)];
  assert.deepEqual(refs.map((r) => r[1]).sort(), ['work-bug', 'work-feature', 'work-refactor']);
  for (const [, name, heading] of refs) assert.ok(skill(name).split('\n').includes(heading), `${name}: ${heading}`);
});

test('the four old commands are gone and live on as internal skills', () => {
  for (const name of ['feature', 'bug', 'refactor', 'ticket']) assert.ok(!existsSync(join(ROOT, 'commands', `${name}.md`)), name);
  for (const name of ['work-feature', 'work-bug', 'work-refactor', 'work-kaneo']) {
    const s = skill(name);
    assert.match(s, new RegExp(`^name: ${name}$`, 'm'), name);
    const tail = /Load when \/temper:work tells you to\./;
    assert.match(s, tail, name);
    assert.doesNotMatch(s, /\$ARGUMENTS|^argument-hint:/m, name);
  }
  assert.match(skill('work-kaneo'), /Load `temper:kinds`/);
});

test('ticket and team load the kinds skill first', () => {
  for (const name of ['ticket', 'team']) assert.match(doc(name), /Load `temper:kinds`/);
});

test('team asks Design OK? before drafting cards, and records the design first', () => {
  const p = command('team').replace(/\n\s*/g, ' ');
  assert.match(p, /\*Design OK\?\*/);
  assert.match(p, /no cards are drafted until yes/i);
  assert.match(p, /`Record the design`/);
  assert.match(p, /`docs\/architecture\.md`/);
  assert.match(p, /`kind:<kind>`/);
});

test('team plans a wide refactor as expand and contract', () => {
  assert.match(command('team').replace(/\n\s*/g, ' '), /add the new shape beside the old, move the callers across in batches, delete the old/);
});

test('no file mentions the retired overhaul command', () => {
  const out = spawnSync('git', ['grep', '-n', '-i', '-E', 'temper:overhaul|commands/overhaul\\.md|/overhaul', '--', ':!.scratch', ':!test/skills-text.test.mjs'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(out.stdout, '');
});

test('setup and standards put the install step first in the Gates line', () => {
  const setup = command('setup').replace(/\n\s*/g, ' ');
  assert.match(setup, /the first command is always the stack's install step/);
  assert.match(setup, /`package-lock\.json` → `npm ci`/);
  assert.match(setup, /An existing Gates line without the install step first is one of those differences/);
  const standards = skill('standards').replace(/\n\s*/g, ' ');
  assert.match(standards, /the new Gates line, whose first command is still the stack's install step/);
});

const boardParts = () => {
  const b = command('board');
  const at = (h) => b.indexOf(`\n${h}\n`);
  const [c, f, e] = ['## Check', '## Fix', '## Empty To Do columns'].map(at);
  assert.ok(c > 0 && f > c && e > f, 'board has its three sections in order');
  return { all: b, top: b.slice(0, c), check: b.slice(c, f), fix: b.slice(f, e), empty: b.slice(e) };
};

test('board picks its mode from the first word and explains itself otherwise', () => {
  const { all, top } = boardParts();
  assert.ok(top.includes('/temper:board check [workspace]'));
  assert.ok(top.includes('/temper:board fix'));
  assert.match(top.replace(/\n\s*/g, ' '), /nothing or any other word[^.]*explain[^.]*changes nothing[^.]*runs no command/i);
  assert.ok(all.indexOf('runs no command') < all.indexOf('temper-preflight creds'));
});

test('board check changes nothing before the user answers', () => {
  const { check } = boardParts();
  const q = check.indexOf('Fix all of them, some, or none?');
  assert.ok(check.indexOf('columns-check') > 0);
  assert.ok(check.indexOf('columns-check') < q);
  assert.ok(q < check.indexOf('columns-fix'));
  assert.match(check.replace(/\n\s*/g, ' '), /never opens another workspace's boards/);
});

test('board fix arranges only the linked board', () => {
  const { all, fix } = boardParts();
  for (const t of ['projects-linked', 'columns-fix', '/temper:setup', '/temper:board check']) assert.ok(fix.includes(t), t);
  assert.ok(!all.includes('project-link '));
  assert.ok(!all.includes('bot-role'));
});

test('board asks before deleting an empty To Do', () => {
  const { empty } = boardParts();
  assert.ok(empty.includes('Delete the empty To Do column'));
  assert.ok(empty.includes('without a status'));
  assert.ok(empty.indexOf('Delete the empty To Do column') < empty.indexOf('column-delete-todo'));
});

test('board does not write the column list out', () => {
  assert.doesNotMatch(command('board'), /Grilling[^]{0,20}Backlog[^]{0,20}Ready/);
});

test('the README documents both board modes', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  assert.ok(readme.includes('/temper:board check'));
  assert.ok(readme.includes('/temper:board fix'));
  assert.ok(!readme.includes('/temper:board-check'));
  assert.ok(!readme.includes('/temper:board-fix'));
});

const flat = (text) => text.replace(/\s+/g, ' ');
const boardReadme = () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const at = readme.indexOf('### `/temper:board`');
  return readme.slice(at, readme.indexOf('### Before you run the watcher'));
};

test('neither the board command nor the README says fix asks nothing', () => {
  for (const text of [flat(command('board')), flat(boardReadme())]) {
    assert.doesNotMatch(text, /asks nothing/i);
    assert.match(text, /only which board[^.]*before deleting/i);
  }
});

test('words after fix change nothing', () => {
  const { top, fix } = boardParts();
  const text = flat(top + fix);
  assert.match(text, /`fix` takes nothing after it/);
  assert.match(text, /more words[^.]*only this repo's linked board[^.]*`check` fixes others[^.]*changes nothing[^.]*runs no command[^.]*stops/i);
  assert.match(flat(boardReadme()), /nothing after `fix`/i);
});

test('a name that matches several is asked about', () => {
  const { check, fix, empty } = boardParts();
  assert.match(flat(check), /more than one workspace[^.]*ask which[^.]*\bid\b/i);
  assert.match(flat(check), /more than one board[^.]*ask which[^.]*\bid\b/i);
  assert.match(flat(fix), /more than one[^.]*`github`/i);
  assert.match(flat(empty), /more than one board[^.]*ask which/i);
});

test('the columns-fix result is explained', () => {
  const { all } = boardParts();
  const text = flat(all);
  assert.match(text, /`changed` true[^.]*arranged[^.]*other fields[^.]*off before/i);
  assert.match(text, /`changed` false[^.]*already right/i);
  assert.match(text, /never read a `needsFix` true or `ok` false[^.]*still broken/i);
  assert.match(text, /`ok` true[^.]*board is right/i);
  assert.match(text, /entry has `ok` true/i);
});

test('a board command that fails outright stops the run', () => {
  const text = flat(boardParts().all);
  assert.match(text, /exits non-zero or times out[^.]*show its message[^.]*stop/i);
  assert.match(text, /don't say any board was fixed[^.]*safe[^.]*finishes what is left/i);
});

test('work picks its route: a typed word, then the Build line, then local', () => {
  const w = command('work').replace(/\n\s*/g, ' ');
  assert.match(w, /first word is exactly `local` or `kaneo`, that word is the route and the rest is the ask/);
  assert.match(w, /Otherwise the route is the `- Build:` line's value in `\.claude\/temper\.md`; with no such line, it is `local`/);
  assert.match(w, /Read the value trimmed, in lower case/);
  assert.match(w, /With no ask left, ask what the work is/);
  assert.match(w, /neither `local` nor `kaneo`, say \*The `- Build:` line in `\.claude\/temper\.md` says `<value>`, which is neither `local` nor `kaneo`\.\* and stop/);
});

test('work resumes only when the whole argument is build', () => {
  const w = command('work').replace(/\n\s*/g, ' ');
  assert.match(w, /When the whole argument is exactly `build`, load `temper:work-feature` with `build`/);
  assert.match(w, /`\/temper:work build a CSV export` is a new ask, routed like any other/);
  assert.match(w, /ignores the `- Build:` line/);
  assert.match(w, /After a typed route, a lone `build` is no ask: ask what the work is\./);
});

test('work asks the kind first on the local route and loads its skill, refusing research and new apps', () => {
  const w = command('work').replace(/\n\s*/g, ' ');
  const local = w.slice(w.indexOf('## 2. Local'), w.indexOf('## 3. Kaneo'));
  assert.match(local, /before any worktree/);
  assert.match(local, /Load `temper:kinds` and ask only its first question/);
  for (const [kind, s] of [['feature', 'work-feature'], ['improvement', 'work-feature'], ['bug', 'work-bug'], ['refactor', 'work-refactor']]) {
    assert.match(local, new RegExp(`\\*\\*${kind}\\*\\*[^*]*\`temper:${s}\``), kind);
  }
  assert.match(local, /\*Research is a Spike card: use \/temper:work kaneo\.\*/);
  assert.match(local, /\*A new app is a project: use \/temper:team\.\*/);
  assert.match(local, /no `temper-board` call and no `temper-preflight creds`/);
  assert.doesNotMatch(local.replace(/no `temper-board` call and no `temper-preflight creds`/, ''), /temper-board|temper-preflight/);
});

test('work hands the kaneo route to the work-kaneo skill', () => {
  const w = command('work').replace(/\n\s*/g, ' ');
  assert.match(w.slice(w.indexOf('## 3. Kaneo')), /Load `temper:work-kaneo` with the ask/);
});

test('team refuses local before any board call, whatever the Build line, and drops kaneo', () => {
  const p = command('team').replace(/\n\s*/g, ' ');
  const refusal = p.indexOf('If the first word of the ask is `local`');
  assert.ok(refusal > -1 && refusal < p.indexOf('temper-preflight node'));
  assert.match(p, /say \*A project needs a board: it's built by the watcher\. For local work, use `\/temper:work local`\.\* and stop, whatever the `- Build:` line says/);
  assert.match(p, /A first word of `kaneo` is dropped/);
  assert.doesNotMatch(p, /\/temper:ticket/);
});

test('setup always writes the Build line, suggesting local', () => {
  const s = command('setup').replace(/\n\s*/g, ' ');
  assert.match(command('setup'), /^- Build: <local or kaneo>$/m);
  assert.match(s, /\*\*Build\*\* — where `\/temper:work` builds[^.]*suggest `local`/);
  assert.match(s, /`\.claude\/temper\.md` is written with every field, the `Build:` line,/);
  assert.doesNotMatch(s, /\/temper:ticket/);
});

test('no shipped file names a removed command', () => {
  const files = [...DOCS, 'lib/vm/uninstall.ts'];
  for (const file of files) {
    assert.doesNotMatch(readFileSync(join(ROOT, file), 'utf8'), /\/temper:(feature|bug|refactor|ticket)\b|`\/(feature|bug|refactor|ticket)`/, file);
  }
});

test('the README explains the work routes and the Build line', () => {
  const r = readme();
  assert.match(r, /`\/temper:work local`/);
  assert.match(r, /`\/temper:work kaneo`/);
  assert.match(r, /`- Build: local`/);
  assert.match(r, /`\/temper:work build`/);
});

test("start's and role-rules' type lists equal TYPES", () => {
  const list = TYPES.join(', ');
  assert.ok(skill('start').replace(/\n\s*/g, ' ').includes(list), 'start');
  assert.ok(role('rules').includes(list), 'role-rules');
});
test('the ticket keeps its exact case in subjects, titles and branches, local and watcher alike', () => {
  const s = skill('start').replace(/\n\s*/g, ' ');
  assert.match(s, /ticket keeps its exact case/);
  assert.match(s, /`<kind>\/<TICKET>-<slug>`/);
  assert.match(s, /read from the branch name/);
  assert.match(s, /`TEMPER-95` from `feat\/TEMPER-95-local-conventions-polish`/);
  assert.match(s, /no such prefix has no ticket/);
  const two = s.slice(s.indexOf('## 2. Name the work'), s.indexOf('## 3.'));
  assert.match(two, /`<kind>\/<TICKET>-<slug>`/);
  assert.match(two, /git branch --list -i/);
  const card = role('rules');
  assert.match(card, /`feat\/KAN-12-health-endpoint`/);
  assert.match(card, /`project\/<initiative ticket>-<slug>`/);
  assert.doesNotMatch(card, /ticket, lowercase/);
});
test('the route skills and start name the ticketed branch as well as the plain one', () => {
  for (const [name, plain] of [['work-feature', 'feat'], ['work-bug', 'fix'], ['work-refactor', 'refactor']]) {
    const t = skill(name).replace(/\n\s*/g, ' ');
    assert.ok(t.includes(`${plain}/<slug>`), `${name} plain`);
    assert.ok(t.includes(`${plain}/<TICKET>-<slug>`), `${name} ticketed`);
  }
  const s = skill('start').replace(/\n\s*/g, ' ');
  const two = s.slice(s.indexOf('## 2. Name the work'), s.indexOf('## 3.'));
  assert.match(two, /\*Working in `<kind>\/<slug>`, or `<kind>\/<TICKET>-<slug>` with a ticket\. Change it\?\*/);
});
test("finish's description ends with the template's last section when there is no ticket", () => {
  const f = skill('finish').replace(/\n\s*/g, ' ');
  assert.match(f, /with none, it ends with the template's last section/);
});
test('no Claude Code attribution anywhere', () => {
  const s = skill('start').replace(/\n\s*/g, ' ');
  assert.match(s, /No Claude Code attribution/);
  const f = skill('finish').replace(/\n\s*/g, ' ');
  assert.match(f, /nothing after it/);
  assert.match(f, /Generated with Claude Code/);
  assert.match(role('rules'), /no `Co-Authored-By`/);
});
test('the bug and refactor routes commit the whole scratch folder', () => {
  assert.match(skill('work-bug').replace(/\n\s*/g, ' '), /commit `\.scratch\/<slug>\/`/);
  assert.match(skill('reshape').replace(/\n\s*/g, ' '), /[Cc]ommit `\.scratch\/<slug>\/`/);
});
test("the README's Titles and trailers covers both routes", () => {
  const r = readFileSync(join(ROOT, 'README.md'), 'utf8').replace(/\n\s*/g, ' ');
  const t = r.slice(r.indexOf('**Titles and trailers.**'), r.indexOf('- **A ticket**'));
  for (const s of ['local commits carry no trailers', 'exact case', 'Temper-Card', 'Co-Authored-By', 'Generated with Claude Code']) assert.ok(t.includes(s), s);
  assert.match(r, /`feat\/KAN-12-health-endpoint`/);
});

test('the check role runs every gate once, for the whole branch', () => {
  assert.match(role('check'), /runs every gate once/);
});

test('every role that writes code checks narrowly, by the one rule in role-rules', () => {
  const rules = between(role('rules'), '**Checks while working.**', '**Commit titles');
  assert.match(rules, /run only the test files that mention it by path, file name, or the name it's known by/);
  assert.match(rules, /when none do, run no tests/);
  assert.match(rules, /never a gate command or the full suite/);
  assert.match(rules, /the compose e2e at most once/);
  for (const name of ['engineer', 'tech-lead']) {
    assert.match(role(name), /`temper:role-rules`' \*\*Checks while working\*\*/, name);
    assert.doesNotMatch(role(name), /run only the test files that mention it/, name);
  }
  assert.match(role('engineer'), /`temper:stack-skills`' Writing section/);
  assert.match(role('engineer'), /after each move/);
});

test("each role skill's description is only its trigger, and only role-rules gives the prompt grammar", () => {
  for (const name of ['check', 'engineer', 'investigator', 'qa', 'reviewer', 'tech-lead']) {
    const description = /^description: "(.*)"$/m.exec(skill(`role-${name}`))[1];
    assert.equal(description, `Use when the temper watcher's prompt is /temper:role-${name}.`, name);
    assert.doesNotMatch(role(name), /task=<n\|card> round=<r>/, name);
  }
  assert.match(role('rules'), /task=<n\|card> round=<r> session=<id> base=<branch>/);
});


test('no file mentions /temper:project', () => {
  const out = spawnSync('git', ['grep', '-n', '-E', 'temper:project|commands/project', '--', ':!.scratch', ':!.superpowers', ':!test/skills-text.test.mjs'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(out.stdout, '');
  assert.ok(!existsSync(join(ROOT, 'commands', 'project.md')));
});

test('team proposes fibonacci points and builds only 5 or less', () => {
  const t = command('team').replace(/\s+/g, ' ');
  assert.match(t, /1, 2, 3, 5, 8 or 13/);
  assert.match(t, /the user confirms/);
  assert.match(t, /Only a card of 5 or less is built/);
  assert.match(t, /an 8 or a 13 is split with the user/);
  assert.match(t, /`points:<n>` label/);
  for (const anchor of ['1:', '2:', '3:', '5:']) assert.ok(t.includes(`**${anchor}**`) || t.includes(`- **${anchor.slice(0, -1)}**`), anchor);
});

test('team checks the QA file before Go', () => {
  const t = command('team').replace(/\s+/g, ' ');
  const three = t.slice(t.indexOf('## 3. The "go"'), t.indexOf('## 4. After the go'));
  assert.ok(three.indexOf('.claude/skills/qa/SKILL.md') > -1 && three.indexOf('.claude/skills/qa/SKILL.md') < three.indexOf('*Go?*'));
  assert.match(three, /`git fetch`, then `git cat-file -e origin\/<default>:\.claude\/skills\/qa\/SKILL\.md`/);
  assert.match(t, /missing on the default branch, suggest `\/temper:setup`/);
  assert.match(t, /write \*The QA file comes from card #<n>\.\* in the Initiative's description/);
  assert.match(t, /No plan approval follows the go/);
});

test('team covers a single card with no initiative', () => {
  const t = command('team').replace(/\s+/g, ' ');
  assert.match(t, /bug, improvement or story becomes one card with no Initiative/);
  assert.match(t, /its own branch and pull request to the default branch/);
  assert.match(t, /Initiative tree on a project branch/);
  assert.doesNotMatch(t, /temper:work-kaneo/);
});

test('setup offers a starter QA file', () => {
  const s = command('setup').replace(/\s+/g, ' ');
  assert.match(s, /Six passes/);
  assert.match(s, /## 4\. A starter QA file/);
  assert.match(s, /\.claude\/skills\/qa\/SKILL\.md/);
  for (const section of ['## How to run the app', '## Journeys', '## Regression list']) assert.ok(s.includes(section), section);
});

test('the README describes the team, its points, QA levels and the watchdog', () => {
  const r = readme();
  assert.match(r, /one role session per stage/);
  assert.match(r, /Flow lead/);
  assert.match(r, /temper-watchdog/);
  assert.match(r, /watchdogFrozenMinutes/);
  assert.match(r, /modelTiers/);
  assert.match(r, /Fibonacci points/);
  assert.match(r, /L1/);
  assert.match(r, /`Answer:` comment/);
  assert.doesNotMatch(r, /loads the `temper:card` skill/);
});

test('team makes one card of its kind\'s type, and a retry is a move to Ready', () => {
  const t = command('team').replace(/\s+/g, ' ');
  assert.match(t, /one card of its kind's type \(Bug, Improvement, Story, Chore or Spike\) with no Initiative/);
  assert.match(t, /with that type's contents from step 5/);
  assert.match(t, /a Spike takes no points/);
  assert.match(t, /a single card has no Initiative: the Story is its blocker/i);
  assert.match(t, /an `Answer:` comment answers and unblocks it, and a move to Ready retries/);
  assert.doesNotMatch(t, /single cards still in Grilling/);
});

test('the README tells how a Blocked card is cleared, and shows the single card path', () => {
  const r = readme();
  assert.match(r, /Fix the cause and move the card out of Blocked: the watcher follows the PR again/);
  assert.match(r, /an `Answer:` comment answers and unblocks it, and a move to Ready retries/);
  assert.match(r, /setup's pass 6/);
  assert.match(r, /size -- one card --> go/);
});

test('a tech lead told to split an oversize card writes its drafts, in build order', () => {
  const size = between(role('tech-lead'), '## 2. Size it', '## 3.');
  assert.match(size, /`plan: none — over 5 points`/);
  assert.match(size, /the user's answer to that question asks for a split/);
  assert.match(size, /`drafts:` items, one per card of 5 points or less, in build order, each `<title> — <scope>`/);
  assert.match(size, /`plan: none — split into drafts`/);
});
