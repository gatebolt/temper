// The lines of a repo's .claude/temper.md that /temper:auto reads: Gates: and Network:. A land and a card
// session read them from the default branch of the bare repo (temperMdOnMain, in safe-git.mjs), never from
// a card's branch, so a card can neither weaken its own gates nor widen its own network.

const field = (text, name) => text.match(new RegExp(`^\\s*(?:-\\s*)?${name}:\\s*(.*)$`, 'm'))?.[1].trim() ?? null;

// The Gates: value, or null when there is no Gates: line.
export const gatesValue = (text) => field(text, 'Gates');

// The commands of a Gates: value, split on exactly "; ". `none` or empty is no commands.
export const gateCommands = (value) => (value === '' || value === 'none' ? [] : value.split('; ').map((c) => c.trim()).filter(Boolean));

// A host as sandbox allowedDomains takes it: a name, `*.` and a name, an IPv4 literal or a bracketed IPv6
// literal, each with an optional port.
const HOST = /^(?:(?:\*\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i;

// The extra hosts a project's gates and card sessions may reach, from a Network: line: separated by
// commas or spaces, `none` or no line for none, port 443 unless one is given. Throws on an entry that is
// not a host, such as a URL with a path, so a typo never widens the network into something unintended.
export function networkHosts(text) {
  const value = field(text, 'Network');
  if (value === null || value === '' || value === 'none') return [];
  const hosts = [];
  for (const entry of value.split(/[,\s]+/).filter(Boolean)) {
    if (!HOST.test(entry)) throw new Error(`Network: "${entry}" is not a host (write it as host or host:port, no scheme or path)`);
    const host = /:\d+$/.test(entry) ? entry : `${entry}:443`;
    if (!hosts.includes(host)) hosts.push(host);
  }
  return hosts;
}
