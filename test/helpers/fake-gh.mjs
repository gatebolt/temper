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
else if (a === 'api') {
  // CI as GitHub's REST API gives it: a pr's checks (buckets) become one Actions run each, its statuses as given.
  const RUN = { pass: ['completed', 'success'], fail: ['completed', 'failure'], cancel: ['completed', 'cancelled'],
    skipping: ['completed', 'skipped'], pending: ['in_progress', null] };
  const shaOf = (p) => p.headSha ?? String(p.number).padStart(40, '0');
  const route = b.split('?')[0].split('/').slice(3);
  const bySha = (sha) => state.prs.find((p) => shaOf(p) === sha);
  const lines = (list) => out(list.map((c) => JSON.stringify({ id: c.id, body: c.body, login: c.user?.login ?? null,
    at: c.created_at }) + '\\n').join(''));
  if (b === 'user') out(argv.includes('--jq') ? (state.viewer ?? 'me') + '\\n' : { login: state.viewer ?? 'me' });
  // state.permissions: { login: 'admin'|'write'|'read' }; anyone else is no collaborator, a 404 as GitHub gives.
  else if (route[0] === 'collaborators') {
    const p = (state.permissions ?? {})[route[1]];
    if (!p) { process.stderr.write('gh: Not Found (HTTP 404)\\n'); process.exit(1); }
    out(p + '\\n');
  } else if (route[0] === 'pulls' && route[2] === 'comments') lines(state.prs.find((x) => x.number === Number(route[1]))?.comments ?? []);
  else if (route[0] === 'issues' && route[2] === 'comments') lines(state.prs.find((x) => x.number === Number(route[1]))?.issueComments ?? []);
  else if (route[0] === 'commits' && route[2] === undefined) out((bySha(route[1])?.pushedAt ?? '2000-01-01T00:00:00Z') + '\\n');
  else if (route[0] === 'pulls' && route[2] === 'reviews') {
    // A pr's reviews as GitHub gives them ({ id, state, body, user }, the id a number). Asked with --jq, as the
    // host asks, each comes out as one line of JSON, as \`.[] | @json\` makes gh print them.
    const reviews = state.prs.find((x) => x.number === Number(route[1]))?.reviews ?? [];
    if (!argv.includes('--jq')) out(reviews);
    else out(reviews.map((r) => JSON.stringify({ id: r.id, state: r.state, body: r.body, login: r.user?.login ?? null }) + '\\n').join(''));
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
