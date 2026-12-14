// Tells a gate that failed because the sandbox refused it (the environment) from one that failed on the
// code. An environment failure goes to the user as "Needs you: environment: …" and never spends a fix
// round: no change to the card would make it pass.

const NET_WORDS = /403|forbidden|blocked|refused|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|could not resolve|getaddrinfo|failed to (?:download|fetch|connect)|network/i;
const FS_WORDS = /EROFS|EPERM|EACCES|read-only file system|operation not permitted|permission denied/i;

function hostAllowed(host, port, allowed) {
  return allowed.some((entry) => {
    const [h, p = '443'] = entry.startsWith('[') ? [entry.slice(0, entry.indexOf(']') + 1), entry.split(']:')[1]] : entry.split(':');
    if (p !== port) return false;
    return h.startsWith('*.') ? host.endsWith(h.slice(1)) : host === h.toLowerCase();
  });
}

function under(p, roots) {
  return roots.some((r) => r && (p === r || p.startsWith(`${r}/`)));
}

// What the sandbox refused in this output, in a few words, or null when nothing in it reads as a refusal.
// `allowed` is the run's allowedDomains; `writable` the dirs it may write and `denied` those it may not
// within them. A refusal inside a writable dir is the code's own doing, such as a file it made read-only.
export function environmentRefusal(output, { allowed = [], writable = [], denied = [] } = {}) {
  const lines = String(output).split('\n');
  if (lines.some((l) => /blocked-by-allowlist|host_not_allowed|Connection blocked by network allowlist/.test(l))) {
    const host = lines.map((l) => l.match(/https?:\/\/([^/\s'"<>:]+)/i)?.[1]).find(Boolean);
    return host ? `network: ${host} is not on the allowlist` : 'network: a host not on the allowlist was refused';
  }
  for (const line of lines) {
    if (!NET_WORDS.test(line)) continue;
    for (const m of line.matchAll(/(https?):\/\/([^/\s'"<>:]+)(?::(\d+))?/gi)) {
      const port = m[3] ?? (m[1].toLowerCase() === 'https' ? '443' : '80');
      const host = m[2].toLowerCase();
      if (host === 'localhost' || /^127\./.test(host)) continue;
      if (!hostAllowed(host, port, allowed)) return `network: ${host} is not on the allowlist`;
    }
  }
  for (const line of lines) {
    if (!FS_WORDS.test(line)) continue;
    for (const m of line.matchAll(/(?:^|[\s'"`(=])(\/[^\s'"`),:]+)/g)) {
      const p = m[1].replace(/[.;]+$/, '');
      if (p.split('/').length < 3 || /^\/(dev|proc|sys)\//.test(p) || (under(p, writable) && !under(p, denied))) continue;
      return `write to ${p} refused`;
    }
  }
  return null;
}
