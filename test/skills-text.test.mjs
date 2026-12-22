import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { CARD_TYPES, TYPES } from '../lib/conventional.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const skill = (name) => readFileSync(join(ROOT, 'skills', name, 'SKILL.md'), 'utf8');
const command = (name) => readFileSync(join(ROOT, 'commands', `${name}.md`), 'utf8');
const doc = (name) => (name === 'project-card' ? skill(name) : ['feature', 'bug', 'refactor'].includes(name) ? skill(`work-${name}`) : command(name));

test('check keeps the full panel as its default and offers a light one', () => {
  const check = skill('check');
  assert.match(check, /\*\*Panel\*\* — `full`[^\n]*default/);
  assert.match(check, /not run — light panel/);
  assert.match(check, /\*\*Security sits only when the branch earns it\.\*\*/);
  assert.match(check.replace(/\n\s*/g, ' '), /`light` seats Standards, Spec, Architecture and[^.]*Quality/);
});

test('the card skill scales its review to the diff with temper-review-plan', () => {
  const card = skill('card');
  assert.match(card, /`temper-review-plan --cwd \.`/);
  assert.match(card, /--whole-branch-reviewed/);
  assert.match(card, /--reviewed/);
  assert.match(card, /`Reviewed: </);
  for (const line of card.split('\n').filter((l) => l.includes('Load `temper:check`'))) {
    assert.doesNotMatch(line, /quality seat \*\*(yes|no)\*\*/, line);
  }
  const all = card.replace(/\n\s*/g, ' ');
  assert.doesNotMatch(all, /quality seat \*\*(yes|no)\*\*/);
});

test('the card skill says commit titles are conventional and the hook adds scope and trailers', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.match(card, /`<type>: <what>`/);
  assert.match(card, /feat, fix, refactor, chore, docs, test, perf, build, ci, style, revert/);
  assert.match(card, /hook adds the card's ticket as the scope and the `Temper-Card` and `Temper-Sessions` trailers/);
});

test("the card skill's branch kind for each card type is the type its PR title and commits get", () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  const m = /The \*\*kind\*\* is `feat` for a Story, an Improvement or an Epic, `fix` for a Bug and `refactor` for a Chore/
    .exec(card);
  assert.ok(m, 'the kind sentence');
  const said = { story: 'feat', improvement: 'feat', epic: 'feat', bug: 'fix', chore: 'refactor' };
  for (const [type, kind] of Object.entries(said)) assert.equal(CARD_TYPES[type], kind, type);
  assert.match(card, /A commit that changes what the code does takes the card's kind/);
});

test('the card skill builds a plan of 3 tasks or fewer inline', () => {
  const card = skill('card');
  assert.match(card, /`superpowers:executing-plans`/);
  assert.match(card, /3 `### Task` headings or fewer/);
  assert.match(card, /`superpowers:subagent-driven-development`/);
});

test('a clean check records its sha, and later fixes are reviewed from it', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.match(card, /clean verdict's comment ends with the line `Reviewed: <full sha of HEAD>`/);
  const testing = card.slice(card.indexOf('## The Testing step'), card.indexOf('## The finish-equivalent'));
  assert.match(testing, /--reviewed/);
  const finish = card.slice(card.indexOf('## The finish-equivalent'), card.indexOf('## The Definition of Done'));
  assert.match(finish, /--reviewed/);
  assert.match(finish, /`Reviewed: <sha>`/);
});

test('a check fixed from --reviewed judges the fix against its finding, not the whole spec', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  const choosing = card.slice(card.indexOf('## Choosing the review'), card.indexOf('## The Testing step'));
  assert.match(choosing, /fixed point came from `--reviewed`, the intent is the finding being fixed/);
  assert.match(choosing, /already reviewed clean against the spec/);
  assert.match(choosing, /fell back to the merge-base, the intent stays the spec/);
});

const project = () => command('project').replace(/\n\s*/g, ' ');

test('the grill writes Constraints and Out of scope on every story, bug and chore', () => {
  const a = project();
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
  const a = project();
  assert.match(a, /runs a service[^.]*or needs one to run against/);
  assert.match(a, /`No Docker: <reason>` is a Constraint on every card/);
  assert.doesNotMatch(a, /Every project needs a working `docker compose` setup/);
  assert.match(a, /Docker Story[^.]*only when the app runs a service or needs one/);
});

test('the grill can rule out a standard, but never test-first or coverage', () => {
  const a = project();
  assert.match(a, /rule out any other temper standard/);
  assert.match(a, /Test-first and the 90% changed-line coverage are never ruled out/);
});

test('a card fixes a breach of its constraints or out of scope before landing', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.match(card, /breaks a Constraint or adds an Out-of-scope item is a blocking finding/);
  assert.match(card, /removed in this card before `ready-to-land`/);
  assert.match(card, /never a follow-up card, never a question, never a `Needs you:` note/);
  assert.match(card, /A breach of this card's Constraints or Out of scope is never such a change/);
  assert.match(card, /A card with no `## Constraints` section has no constraints/);
});

test('the welcome extras are listed, limited, and never a breach', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  for (const extra of [/config and environment input/, /SIGINT\/SIGTERM/, /coverage thresholds/, /`--help` text/, /tests beyond the acceptance criteria/]) {
    assert.match(card, extra);
  }
  assert.match(card, /never adds a dependency, a service, a deployment or infrastructure file/);
  assert.match(card, /A card's Constraint beats an extra/);
  assert.match(card, /An extra is never a breach/);
  const choosing = card.slice(card.indexOf('## Choosing the review'), card.indexOf('## The Testing step'));
  assert.match(choosing, /Constraints and Out of scope are binding/);
  assert.match(choosing, /welcome extras/);
});

test('a No Docker card tests the built program directly, under $TMPDIR', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.doesNotMatch(card, /Every project needs a working `docker compose` setup/);
  const testing = card.slice(card.indexOf('## The Testing step'), card.indexOf('## The finish-equivalent'));
  assert.match(testing, /`No Docker` Constraint/);
  assert.match(testing, /throwaway folder under `\$TMPDIR`/);
  const epic = card.slice(card.indexOf('## Epic in Testing'), card.indexOf('## Initiative'));
  assert.match(epic, /as in the Testing step/);
  assert.match(epic, /`No Docker` Constraint[^.]*direct/);
  const dod = card.slice(card.indexOf('## The Definition of Done'), card.indexOf('## The testing standard'));
  assert.match(dod, /`No Docker` Constraint/);
  const standard = card.slice(card.indexOf('## The testing standard'));
  assert.match(standard, /runs a service or needs one to run against/);
  assert.match(standard, /`No Docker` Constraint[^.]*call the built program directly/);
  assert.match(testing, /2\. Without a `No Docker` Constraint:/);
  assert.match(testing, /3\. With a `No Docker` Constraint on the card \(an epic included\)/);
  assert.ok(testing.indexOf('3. With a `No Docker`') < testing.indexOf('Live test log'));
  assert.match(standard, /the shipped program works for a real user/);
  assert.match(standard, /every story with a UI, API or CLI/);
});

test('the Epic card carries Constraints, and the service decision is settled for every ask', () => {
  const a = project();
  const start = a.indexOf('**Epic:**');
  const entry = a.slice(start, a.indexOf('- **Story:**', start));
  assert.match(entry, /Constraints/);
  assert.match(a, /For every ask, a new app or an existing repo, the grill settles and records one decision first/);
  assert.match(a, /For a new app, the first epic is Foundations/);
});

test('cards a session creates copy Constraints, and the epic check intent carries them', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.match(card, /A card a session creates copies its parent's or source card's `## Constraints` word for word and gets its own `## Out of scope`/);
  assert.match(card, /the epic's goal, scope and Constraints as the intent/);
  assert.match(project(), /records it in the grill record as `No Docker: <reason>`/);
});

test('the bug review intent carries Out of scope and Constraints', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.match(card, /the card's repro and expected behaviour, its Out of scope and its Constraints, as the intent/);
});

test('a breach is judged on what the branch changes, loses to no criterion, and blocks on budget', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.match(card, /Anything this branch adds or changes that breaks a Constraint/);
  assert.match(card, /If the fix-round budget runs out first, the watcher blocks the card/);
  assert.doesNotMatch(card, /A Constraint beats a conflicting acceptance criterion/);
});

test('the Gates format example is not compose-only, and compose is conditional', () => {
  const a = project();
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.match(a, /`- Gates: npm ci; npm run build; npm test`: temper splits/);
  assert.match(card, /`- Gates: npm ci; npm run build; npm test`: temper splits/);
  assert.doesNotMatch(a, /`- Gates: [^`]*docker compose run --rm e2e`: temper splits/);
  assert.doesNotMatch(card, /`- Gates: [^`]*docker compose run --rm e2e`: temper splits/);
  assert.match(a, /When the app runs a service or needs one, it needs a working `docker compose` setup\. In that case, the Story adds an `e2e` service/);
  assert.match(a, /In that case, the `Gates:` line runs those tests with `docker compose run --rm e2e`/);
});

test('project-card and project grill in one numbered batch, each question with a recommendation', () => {
  for (const name of ['project-card', 'project']) {
    const c = doc(name).replace(/\n\s*/g, ' ');
    assert.match(c, /numbered/, name);
    assert.match(c, /recommended answer/, name);
    assert.match(c, /skipped.*recommendation/, name);
    assert.doesNotMatch(c, /one question per message/, name);
    assert.doesNotMatch(c, /one question at a time/, name);
  }
});

test('project stops on an unlinked repo, and neither it nor project-card links one', () => {
  assert.match(command('project').replace(/\n\s*/g, ' '), /run \/temper:setup first/);
  for (const name of ['project-card', 'project']) assert.doesNotMatch(doc(name), /project-create|project-link/, name);
});

test('project-card has no Startup section, and takes the project id /temper:project read', () => {
  const t = skill('project-card');
  assert.doesNotMatch(t, /Startup|With no ask given|temper-preflight/);
  assert.deepEqual(t.match(/^## .+$/gm), ['## 1. The grill', '## 2. The card']);
  assert.match(flat(t), /with `--project <id>`, the project id `\/temper:project` read/);
});

test('project-card takes the kind as confirmed and asks only its questions', () => {
  assert.match(flat(skill('project-card')), /Load `temper:kinds` first, for the kind's questions\. The kind arrives confirmed in the grill record and isn't asked again\. A switch of kind still follows `temper:kinds` §5\./);
});

test('a switch of kind goes back through the one-card-or-tree test', () => {
  assert.match(skill('kinds').replace(/\s+/g, ' '), /From `\/temper:project`, a switch of kind goes back through its one-card-or-tree test in section 2, step 2\./);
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

test('project-card offers Ready at once, and the switch to a tree when the ask is too big', () => {
  const t = skill('project-card').replace(/\n\s*/g, ' ');
  assert.match(t, /Move it to Ready now\?/);
  assert.match(t, /\*Grill it as an Initiative tree instead\?\*/);
});

test('the card skill branches from the base it is given and reads the watcher\'s comments', () => {
  const card = skill('card');
  assert.match(card, /base=/);
  assert.match(card, /CI failed:/);
  assert.match(card, /Conflict:/);
  assert.match(card.replace(/\n\s*/g, ' '), new RegExp('If the merge can\'t be resolved, abort it and move the card to '
    + 'Blocked with `Needs you: merge conflict with main in <files>`'));
  assert.doesNotMatch(card, new RegExp('bare repo|plain git|TEMPER_' + 'ORIGIN', 'i'));
});

test('a watcher send-back is the fix round: the resumed session posts no second fixes line', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.match(card, /The send-back is the round/);
  assert.match(card, /`card: resume — fixing/);
  assert.match(card, /no `fixes — round` line/);
  assert.doesNotMatch(card, /Any fix below is a fix round/);
  assert.doesNotMatch(card, /git merge origin\/<base>/);
});

test('no command or skill mentions /temper:auto', () => {
  const files = [
    ...readdirSync(join(ROOT, 'commands')).map((f) => join(ROOT, 'commands', f)),
    ...readdirSync(join(ROOT, 'skills')).map((d) => join(ROOT, 'skills', d, 'SKILL.md')),
  ];
  for (const file of files) assert.doesNotMatch(readFileSync(file, 'utf8'), /\/temper:auto/, file);
});

const readme = () => readFileSync(join(ROOT, 'README.md'), 'utf8').replace(/\n\s*/g, ' ');

test('project makes the gates card and the Docker card Stories, and Record the design a Chore', () => {
  const a = command('project').replace(/\s+/g, ' ');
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
  const allowed = /\.local\/(state|share)\/temper-watch\b|\btemper-watch\.service\b|`temper-watch` service\b/g;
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
  const pass = s.slice(s.indexOf('## 4. Link the board'), s.indexOf('## 5.'));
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

test('the README documents project and the temper command, and how to make the key file', () => {
  const raw = readFileSync(join(ROOT, 'README.md'), 'utf8');
  for (const section of ['`/temper:project`', 'The `temper` command']) {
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

test('the local build and the card give the plan writer the same check rule, word for word', () => {
  const squash = (s) => s.replace(/\n\s*/g, ' ');
  const f = squash(skill('work-feature'));
  const b2b3 = f.slice(f.indexOf('### B2. Write the plan'), f.indexOf('### B4.'));
  const c = squash(skill('card'));
  for (const phrase of [
    'the Gates line is checked once, after the last task; it is never a Global Constraint or a task step, and no task step runs the Gates line or the compose e2e',
    'a test that does the setup twice, never a rerun of the stack',
    '- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it\'s known by; when none do, run no tests; never a gate command or the full suite.',
    'may run the compose e2e once, to see them pass, never twice',
  ]) {
    assert.ok(b2b3.includes(phrase), `work-feature: ${phrase}`);
    assert.ok(c.includes(phrase), `card: ${phrase}`);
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

test('the card skill names the one gh call exactly as the guard allows it', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.match(card, /`gh repo view --json defaultBranchRef -q \.defaultBranchRef\.name`/);
  assert.match(card, /any other `gh` command, or another form of this one, is refused/i);
});

test('a resumed wrap-up adds only what the earlier one left out', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.match(card, /On a resume, read the existing `## Wrap-up` and the gap cards already in Backlog, and add only what is missing/);
  assert.match(card, /one not yet labelled `wrapped` is a wrap-up run again/);
});

test('the grills make new code a story or improvement, never a chore, which runs the refactor process', () => {
  const projectCard = skill('project-card').replace(/\s+/g, ' ');
  assert.match(projectCard, /\*\*story:\*\* something new: new code, a new file/);
  assert.match(projectCard, /a card that adds code or behaviour is never a chore, however small \(adding `lib\/sum\.js` is a story\)/);
  assert.match(command('project').replace(/\s+/g, ' '), /a card that adds code is never a Chore/);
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
  const writers = [['feature', skill('work-feature')], ['bug', skill('work-bug')], ['reshape', skill('reshape')], ['card', skill('card')]];
  for (const [name, text] of writers) assert.match(text.replace(/\n\s*/g, ' '), /`temper:stack-skills`' Writing section/, name);
  const f = skill('work-feature').replace(/\n\s*/g, ' ');
  const pinned = f.slice(f.indexOf('## Handing back to temper'), f.indexOf('### B4.'));
  assert.match(pinned, /`temper:stack-skills`/);
  const b5 = f.slice(f.indexOf('### B5. Build'), f.indexOf('### B6.'));
  assert.match(b5, /stack skills/);
});

test('setup loads the standards skill and keeps temper.md free of rules', () => {
  const setup = command('setup');
  assert.match(setup, /## 5\. Standard tools/);
  assert.match(setup, /Load `temper:standards`/);
  assert.match(setup, /Five passes/);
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

test('the project gates chore picks lint, format and type tools as temper:standards does', () => {
  const p = command('project').replace(/\s+/g, ' ');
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

test("an Epic's end-state move comes last and it stops its background work", () => {
  const raw = skill('card');
  const from = raw.indexOf('## Epic in Testing');
  const section = raw.slice(from, raw.indexOf('\n## ', from + 1)).replace(/\n\s*/g, ' ');
  const step5 = section.slice(section.indexOf(' 5. '), section.indexOf(' 6. '));
  const step6 = section.slice(section.indexOf(' 6. '));
  assert.ok(step5.includes('ExitWorktree'));
  assert.ok(step5.indexOf('ExitWorktree') < step5.indexOf('move the epic to Done'));
  const order = ['card-create', 'Commit', 'move the epic to In Progress', 'card-link'].map((t) => step6.indexOf(t));
  assert.ok(order.every((i) => i !== -1), String(order));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.ok((section.match(/TaskStop/g) || []).length >= 2);
  assert.match(section, /The step that puts the card in its end state \(Done, or the blocking link\) goes last/);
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

test('the card skill runs a docs-only Chore without tests or a live run', () => {
  const chore = skill('card').split('## Chore')[1].split('\n## ')[0].replace(/\n\s*/g, ' ');
  assert.match(chore, /`docs only: yes`/);
  assert.match(chore, /no tests are added/);
  assert.match(chore, /`Live test: skipped — docs only`/);
  assert.match(chore, /baseline, `temper:check` and the finish-equivalent's fresh-clone gates still run/);
});
test('card sessions read docs/architecture.md before planning', () => {
  assert.match(skill('card').replace(/\n\s*/g, ' '), /`docs\/architecture\.md` exists[^.]*read it before planning/);
});

test('every grill section the kinds skill points to exists', () => {
  const refs = [...skill('kinds').matchAll(/`\$\{CLAUDE_PLUGIN_ROOT\}\/skills\/(work-[\w-]+)\/SKILL\.md`, section `(#+ [^`]+)`/g)];
  assert.deepEqual(refs.map((r) => r[1]).sort(), ['work-bug', 'work-feature', 'work-refactor']);
  for (const [, name, heading] of refs) assert.ok(skill(name).split('\n').includes(heading), `${name}: ${heading}`);
});

test('the four old commands are gone and live on as internal skills', () => {
  for (const name of ['feature', 'bug', 'refactor', 'ticket']) assert.ok(!existsSync(join(ROOT, 'commands', `${name}.md`)), name);
  for (const name of ['work-feature', 'work-bug', 'work-refactor']) {
    const s = skill(name);
    assert.match(s, new RegExp(`^name: ${name}$`, 'm'), name);
    assert.match(s, /Load when \/temper:work tells you to\./, name);
    assert.doesNotMatch(s, /\$ARGUMENTS|^argument-hint:/m, name);
  }
  const card = skill('project-card');
  assert.match(card, /^name: project-card$/m);
  assert.match(card, /Load when \/temper:project tells you to\./);
  assert.doesNotMatch(card, /\$ARGUMENTS|^argument-hint:/m);
  assert.match(card, /Load `temper:kinds`/);
  assert.ok(!existsSync(join(ROOT, 'skills', 'work-kaneo')));
});

test('project-card and project load the kinds skill first', () => {
  for (const name of ['project-card', 'project']) assert.match(doc(name), /Load `temper:kinds`/);
});

test('project asks Design OK? before drafting cards, and records the design first', () => {
  const p = command('project').replace(/\n\s*/g, ' ');
  assert.match(p, /\*Design OK\?\*/);
  assert.match(p, /no cards are drafted until yes/i);
  assert.match(p, /`Record the design`/);
  assert.match(p, /`docs\/architecture\.md`/);
  assert.match(p, /`kind:<kind>`/);
});

test('project plans a wide refactor as expand and contract', () => {
  assert.match(command('project').replace(/\n\s*/g, ' '), /add the new shape beside the old, move the callers across in batches, delete the old/);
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

test('the card skill budgets name no fixed stall or cost, and count any streamed event', () => {
  const card = skill('card').replace(/\n\s*/g, ' ');
  const budgets = card.slice(card.indexOf('**Budgets.**'), card.indexOf('A **fix round**'));
  assert.ok(budgets.length > 20);
  assert.doesNotMatch(budgets, /20\s+minutes|\$25/);
  assert.match(budgets, /any event the session streams/);
  assert.match(budgets, /temper limits/);
});

test('work refuses a Build line before anything else', () => {
  const w = command('work').replace(/\n\s*/g, ' ');
  const refusal = w.search(/\*`\.claude\/temper\.md` has a `- Build:` line, which temper no longer reads: delete it\.\* and stop/);
  assert.ok(refusal > -1 && refusal < w.indexOf('When the whole argument is exactly `build`'));
  assert.match(w, /When `\.claude\/temper\.md` has a `- Build:` line, before anything else, `build` included/);
});

test('work resumes only when the whole argument is build', () => {
  const w = command('work').replace(/\n\s*/g, ' ');
  assert.match(w, /When the whole argument is exactly `build`, load `temper:work-feature` with `build`/);
  assert.match(w, /`\/temper:work build a CSV export` is a new ask/);
  assert.match(w, /With no ask, ask what the work is/);
});

test('work has no routes', () => {
  const w = command('work').replace(/\n\s*/g, ' ');
  assert.doesNotMatch(w, /`local`|`kaneo`|work-kaneo|project-card|route/);
  assert.doesNotMatch(w, /Kaneo board/);
});

test('work asks the kind first and loads its skill, refusing research and new apps', () => {
  const w = command('work').replace(/\n\s*/g, ' ');
  assert.match(w, /before any worktree/);
  assert.match(w, /Load `temper:kinds` and ask only its first question/);
  for (const [kind, s] of [['feature', 'work-feature'], ['improvement', 'work-feature'], ['bug', 'work-bug'], ['refactor', 'work-refactor']]) {
    assert.match(w, new RegExp(`\\*\\*${kind}\\*\\*[^*]*\`temper:${s}\``), kind);
  }
  assert.match(w, /\*Research is a Spike card: use \/temper:project\.\*/);
  assert.match(w, /\*A new app is a project: use \/temper:project\.\*/);
  assert.match(w.split('## 1.')[0], /no `temper-board` call and no `temper-preflight creds`/);
  assert.doesNotMatch(w.replace(/no `temper-board` call and no `temper-preflight creds`/, ''), /temper-board|temper-preflight/);
  assert.match(w, /the user runs `\/temper:work <ask>` again/);
  assert.doesNotMatch(w, /temper:work local/);
});

test('the local skills send a re-run to /temper:work', () => {
  for (const name of ['work-feature', 'work-bug', 'work-refactor']) {
    const text = skill(name).replace(/\n\s*/g, ' ');
    assert.match(text, /`\/temper:work <ask>` again/, name);
    assert.doesNotMatch(text, /temper:work local/, name);
  }
});

test('project has no route words', () => {
  assert.doesNotMatch(command('project'), /`local`|`kaneo`|Build:|\/temper:work/);
});

test('project makes one card of an ask that fits one', () => {
  const p = command('project').replace(/\s+/g, ' ');
  assert.match(p, /^--- description: "[^"]*one card or an Initiative tree/);
  assert.match(p, /A bug, an improvement or research is one card unless it fails that test/);
  assert.match(p, /a feature or refactor is one card when it passes it/);
  assert.match(p, /load `temper:project-card` and follow it from its section 1 with the Initiative's ref and the grill record/);
  assert.match(p, /\*Became a single card\*/);
});

test('project and project-card share one size test', () => {
  const fits = "An ask passes the one-card test when it runs to about 400 hand-written lines or less, doesn't split into pieces that could ship on their own, and needs no design step (§6).";
  const section = skill('kinds').split('\n## 3. One card or a tree\n')[1]?.split('\n## ')[0] ?? '';
  assert.ok(section.replace(/\s+/g, ' ').includes(fits));
  for (const name of ['project-card', 'project']) {
    const text = doc(name).replace(/\s+/g, ' ');
    assert.match(text, /`temper:kinds`' one-card test/, name);
    assert.doesNotMatch(text, /An ask passes the one-card test when/, name);
  }
});

test('project settles one card or a tree before any draft card', () => {
  const p = command('project').replace(/\s+/g, ' ');
  const settled = p.indexOf('Settle which before any draft card is created.');
  const drafts = p.indexOf('Once the ask is a tree, create or update the draft cards');
  assert.ok(settled > -1 && drafts > settled);
  assert.equal(p.match(/create or update the draft cards/gi).length, 1);
});

test('project-card sends its own Initiative back as a tree, and project leaves it one', () => {
  const t = skill('project-card').replace(/\s+/g, ' ');
  assert.match(t, /reuse the Initiative `\/temper:project` passed/);
  assert.match(t, /card-move --json '\{"ref":"<initiative>","column":"Grilling"\}'/);
  assert.match(t, /card-update --json '\{"ref":"<initiative>","description":"<ask and grill record>"\}'/);
  assert.doesNotMatch(t, /"type":"initiative"/);
  assert.match(t, /If the kind changed during this grill, swap the Initiative's label: `card-unlabel --json '\{"ref":"<initiative>","name":"kind:<old kind>"\}'`, then `card-label --json '\{"ref":"<initiative>","name":"kind:<kind>"\}'`\./);
  assert.match(t, /Add the line `Tree: sent back from one card, <reason>` to the grill record\./);
  assert.match(command('project').replace(/\s+/g, ' '), /The one-card call doesn't apply to an Initiative whose grill record has a `Tree: sent back from one card` line\./);
});

test('project-card asks to make a tree, not to switch commands', () => {
  const t = skill('project-card').replace(/\s+/g, ' ');
  assert.match(t, /\*Grill it as an Initiative tree instead\?\*/);
  assert.doesNotMatch(t, /Switch to \/temper:project\?|\/temper:work/);
});

test('project-card asks about a tree once, with an outcome for each no', () => {
  const t = skill('project-card').replace(/\s+/g, ' ');
  assert.equal(t.match(/Grill it as an Initiative tree instead\?/g).length, 1);
  assert.match(t, /\*\*No, and the kind always needs a tree:\*\*[^*]*the user narrows the ask to something that fits one card; the grill then settles the kind again\./);
  assert.match(t, /\*\*No, and only the size fails:\*\* carry on, and write a Decisions line on the card/);
});

test('kinds has one /temper:project column', () => {
  const rows = skill('kinds').split('\n').filter((line) => line.startsWith('|'));
  assert.deepEqual(rows, [
    '| Kind | `/temper:project` |',
    '|---|---|',
    '| bug | one Bug card when it passes the one-card test; an Initiative tree when it doesn\'t |',
    '| improvement | one Improvement card when it passes the one-card test; an Initiative tree when it doesn\'t |',
    '| feature | one Story card when it passes the one-card test; an Initiative tree when it doesn\'t |',
    '| refactor | one Chore card when it passes the one-card test; an Initiative tree when it doesn\'t |',
    '| new app | Initiative tree |',
    '| research | one Spike card when it passes the one-card test; an Initiative tree when it doesn\'t |',
  ]);
  assert.doesNotMatch(skill('kinds'), /temper:work kaneo|work-kaneo/);
});

test('setup neither asks for nor writes the Build line, and offers to remove one', () => {
  const s = command('setup').replace(/\n\s*/g, ' ');
  assert.doesNotMatch(command('setup'), /^- Build:/m);
  assert.doesNotMatch(s, /\*\*Build\*\* —/);
  assert.match(s, /An existing `- Build:` line is one of those differences: propose removing it/);
  assert.match(s, /is written with every field, the `Board:` line and the `GitHub:` line/);
  assert.match(s, /`\/temper:project` writes cards to the board this pass links/);
});

test('no shipped file names a removed command', () => {
  const files = [...DOCS, 'lib/vm/uninstall.ts'];
  for (const file of files) {
    assert.doesNotMatch(readFileSync(join(ROOT, file), 'utf8'), /\/temper:(feature|bug|refactor|ticket)\b|`\/(feature|bug|refactor|ticket)`/, file);
    assert.doesNotMatch(readFileSync(join(ROOT, file), 'utf8'), /\/temper:work (kaneo|local)\b|work-kaneo/, file);
  }
});

test('the README describes /temper:work as building here and /temper:project as one card or a tree', () => {
  const r = readme();
  assert.match(r, /`\/temper:work <ask>`/);
  assert.match(r, /`\/temper:work build`/);
  assert.match(r, /`\/temper:project`[^.]*one card or an Initiative tree/);
  assert.match(r, /`- Build:` line[^.]*no longer/);
  assert.doesNotMatch(readFileSync(join(ROOT, 'README.md'), 'utf8'), /^- Build:/m);
});

test("start's and card's type lists equal TYPES", () => {
  const list = TYPES.join(', ');
  assert.ok(skill('start').replace(/\n\s*/g, ' ').includes(list), 'start');
  assert.ok(skill('card').replace(/\n\s*/g, ' ').includes(list), 'card');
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
  const card = skill('card').replace(/\n\s*/g, ' ');
  assert.match(card, /`feat\/KAN-12-health-endpoint`/);
  assert.match(card, /`project\/<initiative ticket>-<slug>`/);
  assert.doesNotMatch(card, /ticket, lowercase/);
  assert.match(card, /git branch --list -i/);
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
  assert.match(skill('card').replace(/\n\s*/g, ' '), /no `Co-Authored-By`/);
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

test('the card tells the plan writer the Gates line runs once, after the last task', () => {
  const c = skill('card').replace(/\n\s*/g, ' ');
  const story = c.slice(c.indexOf('## Story and Improvement'), c.indexOf('## Bug'));
  assert.match(story, /the Gates line is checked once, after the last task; it is never a Global Constraint or a task step, and no task step runs the Gates line or the compose e2e/);
  assert.match(story, /a test that does the setup twice, never a rerun of the stack/);
  assert.match(story, /- Checks inside a task: for each file you change, run only the test files that mention it by path, file name, or the name it's known by; when none do, run no tests; never a gate command or the full suite\./);
  assert.match(story, /may run the compose e2e once, to see them pass, never twice/);
  assert.match(story, /This overrides "run the full suite once before committing"/);
  assert.match(story, /`## Global Constraints`/);
});

test('the card controller runs every gate once after the last task, and check reuses it', () => {
  const c = skill('card').replace(/\n\s*/g, ' ');
  const story = c.slice(c.indexOf('## Story and Improvement'), c.indexOf('## Bug'));
  assert.match(story, /run every gate command once yourself/);
  assert.match(story, /before the final whole-branch review/);
  assert.match(story, /`temper:check`'s first gate run reuses it while `HEAD` hasn't moved/);
});

test('every card writer checks narrowly; a reshape step keeps its gates', () => {
  const c = skill('card').replace(/\n\s*/g, ' ');
  const rules = c.slice(c.indexOf('## The rules of an unattended card'), c.indexOf('## 1. Read the card'));
  assert.match(rules, /\*\*Checks while working\.\*\*/);
  assert.match(rules, /you, an implementer, a fix agent or the Bug path/);
  assert.match(rules, /run only the test files that mention it/);
  assert.match(rules, /the compose e2e at most once/);
  assert.match(rules, /A reshape step keeps its own rule/);
});

test('the watcher\'s still-running lines are not progress', () => {
  const c = skill('card').replace(/\n\s*/g, ' ');
  assert.match(c, /`still running:` or `still working`/);
  assert.match(c, /they are not progress/);
});

test('nothing names a removed sandbox piece', () => {
  const removed = /sandbox\.ts|card-container|sandbox-command|sandbox-setting|docs\/sandbox\.md|temper sandbox|sandboxLimits|TEMPER_SANDBOX_UNFINISHED|serviceGroups|SANDBOX_/;
  const files = spawnSync('git', ['ls-files', 'lib', 'skills', 'commands', 'docs', 'scripts', 'README.md', 'package.json'], { cwd: ROOT, encoding: 'utf8' })
    .stdout.split('\n').filter((f) => f && existsSync(join(ROOT, f)));
  assert.ok(files.length > 0);
  const hits = files.filter((f) => removed.test(readFileSync(join(ROOT, f), 'utf8')));
  assert.deepEqual(hits, []);
});

test("the reviewer's checklist names the seven points, stays 600 to 800 words and credits its sources", () => {
  const path = join(ROOT, 'skills', 'review-checklist', 'SKILL.md');
  assert.ok(existsSync(path), 'skills/review-checklist/SKILL.md');
  const text = readFileSync(path, 'utf8');
  assert.match(text, /^---\nname: review-checklist\n/);
  assert.match(text, /^description: "Use when a temper Reviewer's start message tells you to load it."$/m);
  const body = text.slice(text.indexOf('\n---\n') + 5);
  for (const point of ['Done and efficient', 'Readable', 'One place', 'Robust', 'Hides secrets', 'Isolates assumptions', 'Open']) {
    assert.match(body, new RegExp(`^### \\d\\. ${point}$`, 'm'), point);
  }
  const words = body.split(/\s+/).filter(Boolean).length;
  assert.ok(words >= 600 && words <= 800, `${words} words`);
  assert.doesNotMatch(body, /\b(IMPORTANT|MUST|NEVER|ALWAYS|CRITICAL)\b|\*\*/);
  const credits = body.slice(body.indexOf('## Credits'));
  for (const source of ['obra/superpowers', 'mattpocock/skills', 'James Koppel', 'The 11 aspects of good code']) assert.ok(credits.includes(source), source);
  assert.match(credits, /MIT/);
});
