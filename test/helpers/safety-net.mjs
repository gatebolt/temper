import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// What cc-safety-net 2.9.6 answers for a command that touches .env.
export const REFUSES_ENV_FILES = `
const { command } = JSON.parse(require('fs').readFileSync(0, 'utf8')).tool_input;
if (/\\.env\\b/.test(command)) {
  const permissionDecisionReason = ['BLOCKED by CC Safety Net', 'Reason: Access to a sensitive path is not allowed.',
    'Rule: secret.basename.env', 'Tool: Bash', 'Command: ' + command].join('\\n\\n');
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason } }));
}
`;
const REFUSES_NOTHING = '';

export function writeSafetyNetScript(pkgDir, script = REFUSES_NOTHING) {
  const bin = join(pkgDir, 'node_modules', 'cc-safety-net', 'dist', 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'cc-safety-net.js'), script);
}

// Gives the folder it is installed in.
export function fakeSafetyNet(base, script) {
  const pkgDir = join(base, 'safety-net');
  writeSafetyNetScript(pkgDir, script);
  return pkgDir;
}
