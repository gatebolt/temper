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
commit_handoff 1 engineer 1 'chore: engineer handoff' 'Stopped before building the task, because the lint gate ends in an error.' <<'TEXT'
command: node scripts/lint.js
stuck: Error: spawnSync greet-lint ENOENT
    at Object.spawnSync (node:internal/child_process:1124:20)
  errno: -2,
  code: 'ENOENT',
  syscall: 'spawnSync greet-lint',
done
TEXT
write_shout_card
