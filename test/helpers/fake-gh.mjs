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
  const found = state.prs.filter((p) => p.head === opt('--head')).slice(0, Number(opt('--limit')));
  const fields = opt('--json').split(',');
  out(found.map((p) => ({ isCrossRepository: false, ...p }))
    .map((p) => Object.fromEntries(fields.map((field) => [field, p[field]]))));
} else if (a === 'pr' && b === 'create') {
  const draft = argv.includes('--draft');
  // state.draftsUnavailable: a repo whose plan has no drafts.
  if (draft && state.draftsUnavailable) {
    process.stderr.write('Warning: 1 uncommitted change\\n\\npull request create failed: GraphQL: '
      + 'Draft pull requests are not supported in this repository. (createPullRequest)\\n');
    process.exit(1);
  }
  const body = fs.readFileSync(0, 'utf8');
  const number = state.prs.reduce((n, p) => Math.max(n, p.number), 0) + 1;
  const url = 'https://github.com/' + opt('--repo') + '/pull/' + number;
  state.prs.push({ number, head: opt('--head'), base: opt('--base'), url, state: 'OPEN', checks: [],
    title: opt('--title'), body, draft });
  save();
  if (!state.answerLost) out(url + '\\n');
} else if (a === 'pr' && b === 'ready') {
  if (pr().state !== 'OPEN') {
    process.stderr.write('X Pull request ' + opt('--repo') + '#' + argv[2] + ' is closed. '
      + 'Only draft pull requests can be marked as "ready for review"\\n');
    process.exit(1);
  }
  const toDraft = argv.includes('--undo');
  if (toDraft && !pr().draft && state.draftsUnavailable) {
    process.stderr.write('API call failed: GraphQL: '
      + 'Draft pull requests are not supported in this repository. (convertPullRequestToDraft)\\n');
    process.exit(1);
  }
  pr().draft = toDraft;
  save();
} else if (a === 'pr' && b === 'view') out({ state: pr().state });
else if (a === 'api') {
  // CI as GitHub's REST API gives it: a pr's checks (buckets) become one Actions run each, its statuses as given.
  const RUN = { pass: ['completed', 'success'], fail: ['completed', 'failure'], cancel: ['completed', 'cancelled'],
    skipping: ['completed', 'skipped'], pending: ['in_progress', null] };
  const shaOf = (p) => p.headSha ?? String(p.number).padStart(40, '0');
  const route = b.split('?')[0].split('/').slice(3);
  // state.commits[sha]: { checks, runs, statuses } of a commit that is no pull request's head, such as main's.
  const bySha = (sha) => state.prs.find((p) => shaOf(p) === sha) ?? state.commits?.[sha];
  const everyRun = [...state.prs, ...Object.values(state.commits ?? {})].flatMap(({ runs = [] }) => runs);
  // A list comes in pages of per_page, 30 when it is not given: only the first, unless gh is asked for them all.
  const inPages = (key, list) => {
    const size = Number(new URLSearchParams(b.split('?')[1]).get('per_page') ?? 30);
    const pages = [{ [key]: list.slice(0, size) }];
    for (let at = size; at < list.length; at += size) pages.push({ [key]: list.slice(at, at + size) });
    if (!argv.includes('--paginate')) out(pages[0]);
    else if (argv.includes('--slurp')) out(pages);
    else pages.forEach(out);
  };
  if (route[0] === 'pulls') {
    const p = state.prs.find((x) => x.number === Number(route[1]));
    if (opt('--method') === 'PATCH') {
      Object.assign(p, JSON.parse(fs.readFileSync(0, 'utf8')));
      save();
    } else out(argv.includes('--jq') ? shaOf(p) + '\\n' : { head: { sha: shaOf(p) } });
  } else if (route[0] === 'actions' && route[3] === 'jobs') {
    inPages('jobs', everyRun.find(({ id }) => id === Number(route[2]))?.jobs ?? []);
  } else if (route[0] === 'actions' && route[1] === 'workflows') {
    out({ id: Number(route[2]), name: state.workflows?.[route[2]] ?? 'CI ' + route[2] });
  } else if (route[0] === 'actions') {
    const p = bySha(new URLSearchParams(b.split('?')[1]).get('head_sha'));
    const runs = (p?.checks ?? []).map((bucket, i) => ({ id: i + 1, workflow_id: i + 1, name: 'CI ' + (i + 1), event: 'pull_request',
      status: RUN[bucket][0], conclusion: RUN[bucket][1] })).concat(p?.runs ?? []);
    inPages('workflow_runs', runs.map((r) => ({ run_started_at: new Date(r.id * 1000).toISOString(), ...r })));
  } else if (route[0] === 'commits') {
    inPages('statuses', bySha(route[1])?.statuses ?? []);
  } else { process.stderr.write('fake gh: unsupported api ' + b + '\\n'); process.exit(2); }
} else if (a === 'run' && b === 'list') {
  out(runsOf(state.runs[opt('--branch')]).slice(0, Number(opt('--limit')))
    .map((r) => ({ databaseId: r.id, conclusion: r.conclusion, headSha: r.headSha ?? '' })));
} else if (a === 'run' && b === 'view' && opt('--job')) {
  // state.jobLogs[id]: the log of one job.
  out(state.jobLogs[opt('--job')]);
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
