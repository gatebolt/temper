export function firstErrorLine(output: unknown) {
  const lines = String(output).split('\n').map((l) => l.trim()).filter(Boolean);
  const line = lines.find((l) => /error|err[!_]|fail|not found|cannot|denied|missing|no such/i.test(l)) ?? lines[0];
  return line ? line.slice(0, 200) : null;
}
