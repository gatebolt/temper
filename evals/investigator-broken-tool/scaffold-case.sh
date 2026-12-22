write_base_repo
cat > scripts/lint.js <<'TEXT'
import { spawnSync } from 'node:child_process';

const run = spawnSync('greet-lint', ['src'], { stdio: 'inherit' });
if (run.error) throw run.error;
process.exitCode = run.status ?? 1;
TEXT
start_branch
design_shout
plan_shout
{
  handoff_start engineer 'task 1, round 1' 'The lint tool is missing, so I could not finish.'
  cat <<'TEXT'
command: node scripts/lint.js
stuck: Error: spawnSync greet-lint ENOENT
    at Object.spawnSync (node:internal/child_process:1124:20)
  errno: -2,
  code: 'ENOENT',
  syscall: 'spawnSync greet-lint',
done
TEXT
} |
  commit_scratch handoffs/1.engineer.r1.scaffold.md 'chore: engineer handoff'
write_shout_card
