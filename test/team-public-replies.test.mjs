import assert from 'node:assert/strict';
import os from 'node:os';
import { test } from 'node:test';
import { replyAfterBlock } from '../lib/team/pull-request-replies.ts';

const SECRET = 'hunter@10.0.0.5:/tmp/key';
const COMMENTED = { kind: 'commented', comments: [{ id: 'comment-1', author: 'ana', text: 'Why?', place: null }] };

function toldOf(happened) {
  const m = { prReplies: new Map() };
  const o = { home: '/data/tw', secrets: () => [SECRET], now: () => 1_766_750_400_000 };
  replyAfterBlock({ o, m, card: { id: 'c1', ticket: 'KAN-1' } }, [COMMENTED], { happened, wayOn: 'ready', choices: [{ want: 'A', steps: ['A'], then: 'A' }] });
  return /the team has stopped: (.*) What is needed/.exec(m.prReplies.get('c1')[0].text)[1];
}

test('a secret that holds an address and a path is taken out whole, before these are', () => {
  assert.equal(toldOf(`It used ${SECRET}.`), String.raw`It used \*\*\*.`);
});

test("the names of this machine are those that a reply leaves out: its host and temper's home", () => {
  assert.equal(toldOf(`It ran as me@${os.hostname()} in /data/tw/a.`),
    String.raw`It ran as \<temper's machine> in \<a folder on temper's machine>.`);
});
