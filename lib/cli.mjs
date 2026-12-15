// What the bin/ scripts share: exit 2 for a usage error, 1 for a failure.
export const USAGE = 2;
export const FAILURE = 1;

export class UsageError extends Error {
  constructor(message) { super(message); this.name = 'UsageError'; }
}

// `--name value` pairs, and `--name` alone for a name in `booleans`. Throws UsageError on anything else, or when
// a `required` flag is missing or empty.
export function parseFlags(argv, { booleans = [], required = [] } = {}) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const name = argv[i].startsWith('--') ? argv[i].slice(2) : null;
    if (name !== null && booleans.includes(name)) { flags[name] = true; continue; }
    if (name === null || argv[i + 1] === undefined) throw new UsageError(`unexpected argument ${argv[i]}`);
    flags[name] = argv[i + 1];
    i += 1;
  }
  const missing = required.filter((f) => !flags[f]);
  if (missing.length) throw new UsageError(`missing ${missing.map((f) => `--${f}`).join(', ')}`);
  return flags;
}

// Writes `<name>: <message>` to stderr and exits: USAGE for a UsageError, else FAILURE.
export function exitWith(name, err, redact = (s) => s) {
  process.stderr.write(`${name}: ${redact(err.message ?? String(err))}\n`);
  process.exit(err instanceof UsageError ? USAGE : FAILURE);
}
