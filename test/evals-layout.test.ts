import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const EVALS = join(fileURLToPath(import.meta.url), '..', '..', 'evals');
const ROLES = ['tech-lead', 'engineer', 'reviewer', 'qa', 'check', 'investigator'];

const casesOf = (role: string) =>
  existsSync(EVALS) ? readdirSync(EVALS).filter((d) => d.startsWith(`role-${role}-`)) : [];

for (const role of ROLES) {
  test(`the ${role} has at least two eval cases`, () => {
    assert.ok(casesOf(role).length >= 2, `evals/role-${role}-* has ${casesOf(role).length} cases`);
  });

  for (const name of casesOf(role)) {
    const dir = join(EVALS, name);

    test(`${name} sends the ${role} prompt and has graders`, () => {
      const prompt = readFileSync(join(dir, 'prompt.md'), 'utf8');
      assert.match(prompt, new RegExp(`^/temper:role-${role} \\S+ task=\\S+ round=\\d+ session=\\S+ base=\\S+`, 'm'));
      const graders = readdirSync(join(dir, 'graders')).filter((f) => f.endsWith('.md'));
      assert.ok(graders.length >= 1, `${name} has no grader`);
    });

    test(`${name} grades the handoff file and that the role skill ran`, () => {
      const graders = readdirSync(join(dir, 'graders')).map((f) => readFileSync(join(dir, 'graders', f), 'utf8'));
      const types = graders.map((g) => /^type: (\S+)$/m.exec(g)?.[1]);
      assert.ok(types.includes('file_exists'), 'no file_exists grader');
      assert.ok(types.includes('regex'), 'no regex grader');
      assert.ok(types.includes('tool_used'), 'no tool_used grader');
      assert.ok(
        graders.some((g) => g.includes(`role-${role}`)),
        `no grader names role-${role}`,
      );
      const skill = graders.find((g) => g.includes('type: tool_used')) ?? '';
      assert.match(
        skill,
        /input_match: '"skill"\\s\*:\\s\*"\(\?:temper:\)\?role-rules"'/,
        'the Skill grader is not the anchored role-rules call',
      );
    });

    test(`${name} names a scaffold script that exists`, () => {
      const yaml = readFileSync(join(dir, 'case.yaml'), 'utf8');
      const script = /scaffold_script: (\S+)/.exec(yaml)?.[1];
      assert.ok(script, 'case.yaml has no scaffold_script');
      assert.ok(existsSync(join(dir, script)), `${script} is missing`);
    });
  }
}
