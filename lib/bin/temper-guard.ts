#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { decide } from '../guard/index.ts';
import type { Context, Decision } from '../guard/index.ts';

function respond(result: Decision): never {
  if (result.decision === 'deny') {
    process.stdout.write(`${JSON.stringify({ hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `temper guard: ${result.reason}`,
    } })}\n`);
  }
  process.exit(0);
}

let stdin = '';
try { stdin = readFileSync(0, 'utf8'); } catch { /* no stdin: the parse below denies */ }
let input: unknown, ctx: Context;
try {
  const i = process.argv.indexOf('--context');
  if (i < 0 || !process.argv[i + 1]) throw new Error('missing --context');
  ctx = JSON.parse(readFileSync(process.argv[i + 1], 'utf8'));
} catch (err) {
  respond({ decision: 'deny', reason: `unreadable guard context (${(err as Error).message})` });
}
try { input = JSON.parse(stdin); } catch { respond({ decision: 'deny', reason: 'malformed hook input' }); }
respond(decide(input, ctx));
