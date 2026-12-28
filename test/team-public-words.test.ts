import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inPublicWords } from '../lib/team/core/pull-request/public-words.ts';

const HOME = '/home/temper';
const MACHINE = { home: HOME, hostName: 'build-box-01.lan.example' };
const CLONE = `${HOME}/.local/share/temper-watch/repos/o/app`;
const WORKTREE = `${CLONE}/.claude/worktrees/kan-1-export-csv`;
const FOLDER = "<a folder on temper's machine>";
const ADDRESS = '<a private address>';
const HOST = "<temper's machine>";

for (const [what, text, shown] of [
  ['a folder in the home', `See ${HOME}/notes/a.md`, `See ${FOLDER}`],
  ['a home written as ~', 'See ~/notes/a.md', `See ${FOLDER}`],
  ['the home of a named user', 'See ~temper/notes', `See ${FOLDER}`],
  ['a home written as $HOME', 'See $HOME/notes', `See ${FOLDER}`],
  ['a home written as ${HOME}', 'See ${HOME}/notes', `See ${FOLDER}`],
  ['$TMPDIR', 'See $TMPDIR/shot.png', `See ${FOLDER}`],
  ['a home on a Mac', 'See /Users/ana/notes', `See ${FOLDER}`],
  ['the temporary folder', 'See /tmp/shot.png', `See ${FOLDER}`],
  ['the temporary folder of a Mac', 'See /private/var/folders/x1/T/shot.png', `See ${FOLDER}`],
  ['/opt', 'See /opt/tools/bin', `See ${FOLDER}`],
  ['a file URL', `See file://${HOME}/a.html`, `See ${FOLDER}`],
  ['a folder on a named host', `Copy temper@build-box-01:${HOME}/a.md`, `Copy ${HOST}:${FOLDER}`],
  ['a path in quotes', `Is "${HOME}/a.md" right?`, `Is "${FOLDER}" right?`],
  ['a path in backticks', `Is \`${HOME}/a.md\` right?`, `Is \`${FOLDER}\` right?`],
  ['a path in a code block', `It says:\n\`\`\`\ncd /tmp/a\n\`\`\``, `It says:\n\`\`\`\ncd ${FOLDER}\n\`\`\``],
  ['a path before a question mark', 'Is it in /tmp/a?', `Is it in ${FOLDER}?`],
  ['a path before a full stop', 'It is in /tmp/a.', `It is in ${FOLDER}.`],
  ['a path with a line', 'See /tmp/a.ts:12', `See ${FOLDER}`],
  ['a path after an equals sign', 'cwd=/srv/app/x', `cwd=${FOLDER}`],
  ['two paths', 'From /tmp/a to /root/b', `From ${FOLDER} to ${FOLDER}`],
  ['a file in the worktree', `See ${WORKTREE}/lib/export/csv.ts:12?`, 'See lib/export/csv.ts:12?'],
  ['a hidden file in the worktree', `See ${WORKTREE}/.scratch/plan.md`, 'See .scratch/plan.md'],
  ['a file in the clone', `See \`${CLONE}/README.md\``, 'See `README.md`'],
  ['a file in the clone under ~', 'See ~/.local/share/temper-watch/repos/o/app/README.md', 'See README.md'],
  ['the worktree itself', `In ${WORKTREE}, and in ${CLONE}/.`, `In ${FOLDER}, and in ${FOLDER}.`],
  [
    'a private address of each range',
    'At 10.0.0.5, 172.16.3.4 or 192.168.1.20.',
    `At ${ADDRESS}, ${ADDRESS} or ${ADDRESS}.`,
  ],
  ['a private address with a port', 'At 10.0.0.5:8080', `At ${ADDRESS}:8080`],
  ['a private address in a URL', 'Is http://192.168.1.20/admin right?', `Is http://${ADDRESS}/admin right?`],
  ['a private address in a URL with a number', 'http://10.0.0.5/1/users', `http://${ADDRESS}/1/users`],
  ['the host name', 'It ran on build-box-01.', `It ran on ${HOST}.`],
  ['the host name in full', 'It ran on build-box-01.lan.example', `It ran on ${HOST}`],
  ['the host name in other letters', 'It ran on Build-Box-01', `It ran on ${HOST}`],
  ['a user at the host', 'ssh temper@build-box-01', `ssh ${HOST}`],
] as const) {
  test(`${what} is not shown`, () => assert.equal(inPublicWords(text, MACHINE), shown));
}

for (const text of [
  'Should /settings go to /login?',
  'GET /api/users/1',
  'https://example.com/home/x',
  'src/tmp/a',
  '> /dev/null',
  '#!/usr/bin/env node',
  'http://127.0.0.1:3000',
  'the range 10.0.0.0/8, or 192.168.0.0/16.',
  'the address 172.32.0.1 or 8.8.8.8',
  'build-box-012 and my-build-box-01',
  'ana@example.com',
]) {
  test(`kept as it is: ${text}`, () => assert.equal(inPublicWords(text, MACHINE), text));
}

test('a home in an unusual place is known too', () => {
  const machine = { ...MACHINE, home: '/data/tw' };
  assert.equal(inPublicWords('See /data/tw/notes and /data/other', machine), `See ${FOLDER} and /data/other`);
  assert.equal(inPublicWords('See /data/tw/.local/share/temper-watch/repos/o/app/lib/a.ts', machine), 'See lib/a.ts');
});

test('a home of one character changes nothing', () => {
  assert.equal(inPublicWords('Should /settings stay?', { ...MACHINE, home: '/' }), 'Should /settings stay?');
});

test('a host that is called by a plain word is known only after a user', () => {
  const machine = { ...MACHINE, hostName: 'app' };
  assert.equal(inPublicWords('Should the app start? ssh me@app', machine), `Should the app start? ssh ${HOST}`);
});
