import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { refusedGates } from '../lib/guarded-gates.ts';
import { sealProcessEnv } from './helpers/hermetic.mjs';
import { fakeSafetyNet, REFUSES_ENV_FILES } from './helpers/safety-net.mjs';
import { tempDir } from './helpers/temp-dir.ts';

before(sealProcessEnv);

const ENV_GATE = '[ -f .env ] || cp .env.example .env';

function guards(script) {
  const base = tempDir('temper-guarded-gates-');
  const clone = join(base, 'clone');
  const worktree = join(clone, '.claude', 'worktrees', 'kan-1');
  mkdirSync(worktree, { recursive: true });
  return { home: join(base, 'home'), env: process.env, clone, projectId: 'p_1', kaneoUrl: 'http://localhost:1', worktree, safetyNetPkg: fakeSafetyNet(base, script) };
}

test('gates that both guards let through are not refused', () => {
  assert.deepEqual(refusedGates(['pnpm lint', 'pnpm test'], guards()), []);
});

test('a gate that CC Safety Net refuses is given with that guard, its reason and its rule', () => {
  assert.deepEqual(refusedGates(['pnpm lint', ENV_GATE], guards(REFUSES_ENV_FILES)), [
    { gate: ENV_GATE, guard: 'CC Safety Net', reason: 'Access to a sensitive path is not allowed. (rule secret.basename.env)' },
  ]);
});

test("a gate that temper's own guard refuses is given with that guard and its reason", () => {
  assert.deepEqual(refusedGates(['temper status', 'pnpm test'], guards()), [
    { gate: 'temper status', guard: "temper's own guard", reason: "temper is the watcher's, never a card session's" },
  ]);
});

test('a gate that both refuse is given once for each guard', () => {
  const refused = refusedGates(['temper status && cat .env'], guards(REFUSES_ENV_FILES));
  assert.deepEqual(refused.map(({ guard }) => guard), ['CC Safety Net', "temper's own guard"]);
});

test('CC Safety Net is asked as the hook of a role asks it: strict, and from the worktree', () => {
  const given = guards(`
    const { tool_name, cwd } = JSON.parse(require('fs').readFileSync(0, 'utf8'));
    const said = [tool_name, cwd, process.env.CC_SAFETY_NET_LEVEL, process.argv.slice(2).join(' ')].join(' | ');
    console.log(JSON.stringify({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: said } }));`);
  const [{ reason }] = refusedGates(['pnpm test'], given);
  assert.equal(reason, `Bash | ${given.worktree} | strict | hook --coding-cli`);
});

test('a CC Safety Net that breaks is an error that names the gate, as it would block every command of a role', () => {
  assert.throws(() => refusedGates(['pnpm test'], guards('process.exit(3)')), /CC Safety Net could not check the gate pnpm test/);
  assert.throws(() => refusedGates(['pnpm test'], guards("console.log('oops')")), /CC Safety Net could not check the gate pnpm test/);
});
