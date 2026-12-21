import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { judge, issueKey, newIssues } from '../lib/watchdog/judge.ts';
import type { Issue } from '../lib/watchdog/judge.ts';
import { ticketMove, ticketText } from '../lib/watchdog/ticket.ts';

const MIN = 60_000;
const NOW = Date.parse('2026-12-21T12:00:00.000Z');
const ago = (minutes: number) => new Date(NOW - minutes * MIN).toISOString();
type Session = { ticket: string; lastActivityAt: string };
const ask = (lastPollAt: string | null, session: Session | null = null, frozenMinutes = 15) =>
  judge({ status: { lastPollAt, session }, now: NOW, quietMinutes: 15, frozenMinutes, startedAt: 0 });

test('a poll older than 15 minutes is a frozen watcher, and 14 minutes is not', () => {
  assert.deepEqual(ask(ago(16)), [{ kind: 'watcher-frozen', since: ago(16) }]);
  assert.deepEqual(ask(ago(14)), []);
  assert.deepEqual(ask(ago(15)), []);
});

test('a stale poll from before the watchdog started is not a frozen watcher until the grace has passed', () => {
  const stale = { lastPollAt: ago(300), session: null };
  const at = (now: number, startedAt: number) =>
    judge({ status: stale, now, quietMinutes: 15, frozenMinutes: 15, startedAt });
  assert.deepEqual(at(NOW, NOW - 2 * MIN), []);
  assert.deepEqual(at(NOW, NOW - 15 * MIN), []);
  assert.equal(at(NOW, NOW - 16 * MIN).length, 1);
  // A poll after the start that then goes old is frozen at once.
  const own = { lastPollAt: ago(16), session: null };
  assert.equal(
    judge({ status: own, now: NOW, quietMinutes: 15, frozenMinutes: 15, startedAt: NOW - 30 * MIN }).length,
    1,
  );
});

test('no poll yet, or no status at all, is not a frozen watcher', () => {
  assert.deepEqual(ask(null), []);
  assert.deepEqual(judge({ status: null, now: NOW, quietMinutes: 15, frozenMinutes: 15, startedAt: 0 }), []);
});

test('the frozen threshold follows the watchdogFrozenMinutes setting', () => {
  assert.equal(ask(ago(6), null, 5).length, 1);
  assert.equal(ask(ago(6), null, 10).length, 0);
});

test('a session quiet for 15 minutes is a quiet session naming its card; 14 minutes is not', () => {
  const quiet = ask(ago(1), { ticket: 'TEMPER-9', lastActivityAt: ago(15) });
  assert.deepEqual(quiet, [{ kind: 'quiet-session', since: ago(15), ticket: 'TEMPER-9' }]);
  assert.deepEqual(ask(ago(1), { ticket: 'TEMPER-9', lastActivityAt: ago(14) }), []);
});

test('an issue already flagged is not new, one not yet flagged is', () => {
  const issues = ask(ago(1), { ticket: 'TEMPER-9', lastActivityAt: ago(20) });
  assert.deepEqual(newIssues(issues, []), issues);
  assert.deepEqual(newIssues(issues, issues.map(issueKey)), []);
});

const frozen: Issue = { kind: 'watcher-frozen', since: ago(30) };
const quiet: Issue = { kind: 'quiet-session', since: ago(20), ticket: 'TEMPER-9' };

test('one ticket per board with a checklist: open issues are unchecked, resolved ones checked', () => {
  const text = ticketText([frozen], [quiet]);
  assert.match(text, /^- \[ \] .*watcher/m);
  assert.match(text, /^- \[x\] .*TEMPER-9/m);
  assert.equal(text.match(/^- \[/gm)?.length, 2);
});

test('the ticket is created, updated, closed or left alone by what is open', () => {
  assert.equal(ticketMove(null, [frozen]), 'create');
  assert.equal(ticketMove(null, []), 'none');
  assert.equal(ticketMove({ column: 'Blocked' }, [frozen]), 'update');
  assert.equal(ticketMove({ column: 'Blocked' }, []), 'close');
});

test('all resolved closes the ticket', () => {
  assert.equal(ticketMove({ column: 'In Progress' }, []), 'close');
});

test('a closed ticket is never reopened: a new issue creates a new ticket', () => {
  assert.equal(ticketMove({ column: 'Done' }, [frozen]), 'create');
  assert.equal(ticketMove({ column: 'Done' }, []), 'none');
});

test('only the watchdog writes its ticket: nothing under lib/team touches it', () => {
  const dir = new URL('../lib/team/', import.meta.url);
  const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
  assert.ok(files.length > 10);
  for (const file of files) {
    const text = readFileSync(new URL(file, dir), 'utf8');
    assert.doesNotMatch(text, /watchdog\/|writeTicket/, file);
  }
});
