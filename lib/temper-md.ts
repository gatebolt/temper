const field = (text: string, name: string) => text.match(new RegExp(`^[ \\t]*(?:-[ \\t]*)?${name}:[ \\t]*(.*)$`, 'm'))?.[1].trim() ?? null;

export const gatesValue = (text: string) => field(text, 'Gates');
export const installValue = (text: string) => field(text, 'Install');

export const NAMES_NO_COMMAND = 'names no command: write "- Gates: none" for no gates';

// The commands of a Gates: value, split on exactly "; ". `none` is no commands; null is a value that names none
// without saying so, which every reader refuses.
export function gateCommands(value: string): string[] | null {
  if (value === 'none') return [];
  if (/^[;\s]*$/.test(value)) return null;
  return value.split('; ').map((c) => c.trim()).filter(Boolean);
}

// temper-gates' exit codes for a red gate and a gate past its timeout; 0 is every gate green.
export const GATE_FAILED = 1;
export const GATE_TIMED_OUT = 124;

// A gate that runs longer than this fails: a hung test server must not hold up the board for ever.
export const GATE_TIMEOUT_MS = 20 * 60_000;

export const boardValue = (text: string) => field(text, 'Board');
export const githubValue = (text: string) => field(text, 'GitHub');

export const riskyPathsValue = (text: string) => field(text, 'Risky paths');

// The globs of a Risky paths: value: split on "; ", each " (note)" dropped; `none` and empty entries are no globs.
export const riskyGlobs = (value: string) =>
  value.split('; ').map((g) => g.replace(/\s*\(.*\)\s*$/, '').trim()).filter((g) => g && g !== 'none');
