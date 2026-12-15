const field = (text, name) => text.match(new RegExp(`^\\s*(?:-\\s*)?${name}:\\s*(.*)$`, 'm'))?.[1].trim() ?? null;

export const gatesValue = (text) => field(text, 'Gates');

// The commands of a Gates: value, split on exactly "; ". `none` or empty is no commands.
export const gateCommands = (value) => (value === '' || value === 'none' ? [] : value.split('; ').map((c) => c.trim()).filter(Boolean));

// temper-gates' exit codes for a red gate and a gate past its timeout; 0 is every gate green.
export const GATE_FAILED = 1;
export const GATE_TIMED_OUT = 124;

export const riskyPathsValue = (text) => field(text, 'Risky paths');

// The globs of a Risky paths: value: split on "; ", each " (note)" dropped; `none` and empty entries are no globs.
export const riskyGlobs = (value) =>
  value.split('; ').map((g) => g.replace(/\s*\(.*\)\s*$/, '').trim()).filter((g) => g && g !== 'none');
