import assert from 'node:assert/strict';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { roleComment } from '../lib/team/display.ts';
import { withShots } from '../lib/team/qa-shots.ts';
import type { Event, Handoff } from '../lib/team/types.ts';
import { tempDir } from './helpers/temp-dir.ts';

type Ended = Extract<Event, { kind: 'session-ended' }>;
type Sent = { ref: string; name: string; contentType?: string; bytes: Buffer };

const CARD = { id: 'card-7', ticket: 'KAN-7' };
const SLUG = 'reset-form';

// A clone with the card's worktree and its shots folder, as act's ensureWorktree lays it out.
function clone() {
  const dir = tempDir('qa-shots-');
  const wt = join(dir, '.claude', 'worktrees', `${CARD.ticket}-${SLUG}`);
  const shots = join(wt, '.scratch', SLUG, 'shots');
  mkdirSync(shots, { recursive: true });
  return { dir, wt, shots };
}

const qa = (screenshots: string | string[], role: Handoff['role'] = 'qa'): Handoff => ({
  task: 'card',
  role,
  round: 1,
  sessionId: 's-qa',
  fields: { level: '1', result: 'pass', criteria: ['pass: C1 it works'], screenshots },
  questions: [],
  stuck: null,
});

const ended: Ended = {
  kind: 'session-ended',
  sessionId: 's-qa',
  end: { kind: 'ok' },
  costUsd: 0.2,
  ran: { role: 'qa', tier: 'standard', model: 'm', reason: 'QA level 1', summary: 'L1 pass', notes: ['versions'] },
};

function board(fail: (name: string) => boolean = () => false) {
  const sent: Sent[] = [];
  return {
    sent,
    board: {
      upload: async (ref: string, file: { name: string; bytes: Buffer; contentType?: string }) => {
        if (fail(file.name)) throw new Error(`the upload of ${file.name} was refused (500)`);
        sent.push({ ref, ...file });
        return { url: `https://kaneo.example/files/${file.name}` };
      },
    },
  };
}

const comment = (e: Ended) => roleComment({ ...e.ran, costUsd: e.costUsd, totalUsd: 1 });

test('qa screenshots are uploaded to the card and linked in its comment', async () => {
  const c = clone();
  writeFileSync(join(c.shots, 'c1-home.png'), 'png-bytes');
  writeFileSync(join(c.shots, 'c2-form.jpg'), 'jpg-bytes');
  const b = board();
  const facts = {
    slug: SLUG,
    handoffs: [qa([`.scratch/${SLUG}/shots/c1-home.png`, `.scratch/${SLUG}/shots/c2-form.jpg`])],
  };
  const e = await withShots({ clone: c.dir, board: b.board }, CARD, facts, ended);
  assert.deepEqual(
    b.sent.map((s) => [s.ref, s.name, s.contentType, s.bytes.toString()]),
    [
      ['card-7', 'c1-home.png', 'image/png', 'png-bytes'],
      ['card-7', 'c2-form.jpg', 'image/jpeg', 'jpg-bytes'],
    ],
  );
  const text = comment(e);
  assert.match(text, /\[c1-home\.png\]\(https:\/\/kaneo\.example\/files\/c1-home\.png\)/);
  assert.match(text, /\[c2-form\.jpg\]\(https:\/\/kaneo\.example\/files\/c2-form\.jpg\)/);
  assert.match(text, /versions/);
});

test('a screenshot path outside shots/ is refused', async () => {
  const c = clone();
  writeFileSync(join(c.wt, 'secret.png'), 'nope');
  writeFileSync(join(c.shots, 'ok.png'), 'yes');
  symlinkSync(join(c.wt, 'secret.png'), join(c.shots, 'link.png'));
  const b = board();
  const shots = [
    'secret.png',
    `.scratch/${SLUG}/shots/../../../secret.png`,
    `.scratch/${SLUG}/shots/link.png`,
    `.scratch/${SLUG}/shots/missing.png`,
    `.scratch/${SLUG}/shots/ok.png`,
  ];
  const e = await withShots({ clone: c.dir, board: b.board }, CARD, { slug: SLUG, handoffs: [qa(shots)] }, ended);
  assert.deepEqual(
    b.sent.map((s) => s.name),
    ['ok.png'],
  );
  const refused = (e.ran.notes ?? []).filter((n) => /refused/.test(n));
  assert.equal(refused.length, 1, 'said once');
  for (const p of shots.slice(0, 4)) assert.ok(refused[0].includes(p), p);
});

test('a shots folder that is a symlink out of the worktree is refused, whatever it holds', async () => {
  const c = clone();
  const outside = tempDir('qa-shots-outside-');
  writeFileSync(join(outside, 'id_rsa.png'), 'private key');
  rmSync(c.shots, { recursive: true });
  symlinkSync(outside, c.shots);
  const b = board();
  const shots = [`.scratch/${SLUG}/shots/id_rsa.png`];
  const e = await withShots({ clone: c.dir, board: b.board }, CARD, { slug: SLUG, handoffs: [qa(shots)] }, ended);
  assert.equal(b.sent.length, 0);
  assert.ok((e.ran.notes ?? []).some((n) => /refused/.test(n) && n.includes(shots[0])));
});

test('only image files go up: any other file in shots/ is refused', async () => {
  const c = clone();
  writeFileSync(join(c.shots, 'dump.txt'), 'text');
  writeFileSync(join(c.shots, 'ok.webp'), 'webp');
  const b = board();
  const shots = [`.scratch/${SLUG}/shots/dump.txt`, `.scratch/${SLUG}/shots/ok.webp`];
  const e = await withShots({ clone: c.dir, board: b.board }, CARD, { slug: SLUG, handoffs: [qa(shots)] }, ended);
  assert.deepEqual(
    b.sent.map((s) => s.name),
    ['ok.webp'],
  );
  assert.ok((e.ran.notes ?? []).some((n) => /refused/.test(n) && n.includes(shots[0])));
});

test('a failed screenshot upload is noted, never fatal', async () => {
  const c = clone();
  writeFileSync(join(c.shots, 'a.png'), 'a');
  writeFileSync(join(c.shots, 'b.png'), 'b');
  const b = board((name) => name === 'a.png');
  const shots = [`.scratch/${SLUG}/shots/a.png`, `.scratch/${SLUG}/shots/b.png`];
  const e = await withShots({ clone: c.dir, board: b.board }, CARD, { slug: SLUG, handoffs: [qa(shots)] }, ended);
  assert.deepEqual(
    b.sent.map((s) => s.name),
    ['b.png'],
  );
  assert.match(comment(e), /a\.png not uploaded: the upload of a\.png was refused \(500\)/);
  assert.match(comment(e), /\[b\.png\]/);
});

test('only a QA handoff with screenshots changes the event', async () => {
  const c = clone();
  const b = board();
  const none = await withShots(
    { clone: c.dir, board: b.board },
    CARD,
    { slug: SLUG, handoffs: [qa('none — a CLI')] },
    ended,
  );
  assert.deepEqual(none, ended);
  const other = { slug: SLUG, handoffs: [qa(`.scratch/${SLUG}/shots/x.png`, 'check')] };
  assert.deepEqual(await withShots({ clone: c.dir, board: b.board }, CARD, other, ended), ended);
  assert.deepEqual(await withShots({ clone: c.dir, board: b.board }, CARD, { slug: SLUG, handoffs: [] }, ended), ended);
  assert.equal(b.sent.length, 0);
});
