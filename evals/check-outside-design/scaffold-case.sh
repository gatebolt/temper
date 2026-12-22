write_base_repo
start_branch
design_shout
plan_shout
begin_task
write_shout_code
cat > src/banner.js <<'TEXT'
export function banner() {
  return '*** greet ***';
}
TEXT
cat > src/cli.js <<'TEXT'
#!/usr/bin/env node
import { banner } from './banner.js';
import { greet } from './greet.js';

const SHOUT_FLAG = '--shout';
const args = process.argv.slice(2);
const shout = args.includes(SHOUT_FLAG);
const [name = 'world'] = args.filter((arg) => arg !== SHOUT_FLAG);
console.log(banner());
console.log(greet(name, { shout }));
TEXT
finish_shout_task
review_clean
write_shout_readme
document
pass_qa
write_shout_card
