import { writeFileSync } from 'node:fs';
import { fakeBin } from './fake-bin.mjs';

const SCRIPT = `#!/usr/bin/env node
const fs = require('node:fs');
const STATE = process.env.FAKE_GH_STATE;
const argv = process.argv.slice(2);
fs.appendFileSync(STATE + '.calls', JSON.stringify(argv) + '\\n');
const state = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const save = () => fs.writeFileSync(STATE, JSON.stringify(state));
const opt = (name) => { const i = argv.indexOf(name); return i < 0 ? undefined : argv[i + 1]; };
const out = (v) => process.stdout.write(typeof v === 'string' ? v : JSON.stringify(v) + '\\n');
const [a, b] = argv;
// state.fail: { '<a> <b>': 'message' } makes that command fail as gh does, on stderr with exit 1.
const failing = (state.fail ?? {})[a + ' ' + b];
if (failing) { process.stderr.write(failing + '\\n'); process.exit(1); }
// state.runs[branch]: one failed run { id, log }, or a list, newest first, of { id, log, conclusion, headSha }.
const runsOf = (r) => (r === undefined ? [] : [].concat(r).map((x) => ({ conclusion: 'failure', ...x })));
const pr = () => state.prs.find((p) => p.number === Number(argv[2]));
if (a === 'repo' && b === 'view') out(state.defaultBranch + '\\n');
else if (a === 'pr' && b === 'list') {
  const found = state.prs.filter((p) => p.head === opt('--head')).slice(0, 1);
  out(found.map(({ number, url, state: s }) => ({ number, url, state: s })));
} else if (a === 'pr' && b === 'create') {
  const body = fs.readFileSync(0, 'utf8');
  const number = state.prs.reduce((n, p) => Math.max(n, p.number), 0) + 1;
  const url = 'https://github.com/' + opt('--repo') + '/pull/' + number;
  state.prs.push({ number, head: opt('--head'), base: opt('--base'), url, state: 'OPEN', checks: [],
    title: opt('--title'), body });
  save();
  out(url + '\\n');
} else if (a === 'pr' && b === 'view') out({ state: pr().state });
else if (a === 'api' && b === 'user') {
  // state.scopes: a classic token's scopes, sent as GitHub sends them; a fine-grained token sends none.
  const scopes = state.scopes === undefined ? '' : 'X-Oauth-Scopes: ' + state.scopes + '\\r\\n';
  out('HTTP/2.0 200 OK\\r\\n' + scopes + 'Content-Type: application/json\\r\\n\\r\\n{"login":"bot"}');
} else if (a === 'api') {
  // CI as GitHub's REST API gives it: a pr's checks (buckets) become one Actions run each, its statuses as given.
  const RUN = { pass: ['completed', 'success'], fail: ['completed', 'failure'], cancel: ['completed', 'cancelled'],
    skipping: ['completed', 'skipped'], pending: ['in_progress', null] };
  const shaOf = (p) => p.headSha ?? String(p.number).padStart(40, '0');
  const route = b.split('?')[0].split('/').slice(3);
  const bySha = (sha) => state.prs.find((p) => shaOf(p) === sha);
  // The permission check's probe: opening a PR from a head that doesn't exist is refused as invalid (422) by a token
  // that may open PRs. state.fail['api repos/<repo>/pulls'] stands in for one that may not.
  if (route[0] === 'pulls' && opt('-X') === 'POST') {
    process.stderr.write('gh: Validation Failed (HTTP 422)\\n');
    process.exit(1);
  } else if (route[0] === 'pulls') {
    const p = state.prs.find((x) => x.number === Number(route[1]));
    out(argv.includes('--jq') ? shaOf(p) + '\\n' : { head: { sha: shaOf(p) } });
  } else if (route[0] === 'actions') {
    const p = bySha(new URLSearchParams(b.split('?')[1]).get('head_sha'));
    out({ workflow_runs: (p?.checks ?? []).map((bucket, i) => ({ id: i + 1, workflow_id: i + 1, event: 'pull_request',
      status: RUN[bucket][0], conclusion: RUN[bucket][1] })).concat(p?.runs ?? []) });
  } else if (route[0] === 'commits') {
    out({ statuses: bySha(route[1])?.statuses ?? [] });
  } else { process.stderr.write('fake gh: unsupported api ' + b + '\\n'); process.exit(2); }
} else if (a === 'run' && b === 'list') {
  out(runsOf(state.runs[opt('--branch')]).slice(0, Number(opt('--limit')))
    .map((r) => ({ databaseId: r.id, conclusion: r.conclusion, headSha: r.headSha ?? '' })));
} else if (a === 'run' && b === 'view') {
  const run = Object.values(state.runs).flatMap(runsOf).find((r) => String(r.id) === argv[2]);
  out(run.log);
} else { process.stderr.write('fake gh: unsupported ' + argv.join(' ') + '\\n'); process.exit(2); }
`;

// Writes an executable gh that keeps its state in stateFile (seeded here) and logs each argv to <stateFile>.calls.
// The state path travels in FAKE_GH_STATE, set on the host's env by the caller (see fakeGhEnv).
export function fakeGh(dir, stateFile, state = {}) {
  writeFileSync(stateFile, JSON.stringify({ prs: [], runs: {}, defaultBranch: 'main', ...state }));
  return fakeBin(dir, 'gh', SCRIPT);
}

export const fakeGhEnv = (stateFile, env = process.env) => ({ ...env, FAKE_GH_STATE: stateFile });
