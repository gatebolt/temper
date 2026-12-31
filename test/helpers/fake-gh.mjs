import { writeFileSync } from 'node:fs';
import { fakeBin } from './fake-bin.mjs';

const SCRIPT = `#!/usr/bin/env node
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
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
const pr = () => state.prs.find((p) => p.number === Number(argv[2]));
const refuse = (message, status) => {
  process.stderr.write('gh: ' + message + ' (HTTP ' + status + ')\\n');
  process.exit(1);
};
// state.remote: the bare repo that stands in for GitHub. A pull request's head is then the real tip of its branch, and
// refs/pull keeps it once the branch is gone.
const inRemote = (args, opts) => execFileSync('git', ['-c', 'user.name=GitHub', '-c', 'user.email=noreply@github.com',
  '-c', 'commit.gpgsign=false', '--git-dir', state.remote, ...args], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], ...opts }).trim();
const commitOf = (ref) => { try { return inRemote(['rev-parse', '--verify', '-q', ref]); } catch { return null; } };
if (state.remote) {
  for (const p of state.prs.filter((one) => one.state === 'OPEN')) {
    const tip = commitOf('refs/heads/' + p.head);
    if (tip !== null) inRemote(['update-ref', 'refs/pull/' + p.number + '/head', tip]);
  }
}
// As GitHub does it: one commit on the base with the given title and message, and the head as its second parent unless
// it squashes.
const mergeInto = (p, { commit_title: title, commit_message: message, merge_method: how }) => {
  const base = 'refs/heads/' + p.base;
  const head = 'refs/pull/' + p.number + '/head';
  const tree = inRemote(['merge-tree', '--write-tree', base, head]);
  const parents = ['-p', base, ...(how === 'merge' ? ['-p', head] : [])];
  const merged = inRemote(['commit-tree', tree, ...parents, '-F', '-'], { input: title + '\\n\\n' + message });
  inRemote(['update-ref', base, merged]);
};
if (a === 'repo' && b === 'view') out(state.defaultBranch + '\\n');
else if (a === 'pr' && b === 'list') {
  const found = state.prs.filter((p) => p.head === opt('--head')).slice(0, Number(opt('--limit')));
  const fields = opt('--json').split(',');
  out(found.map((p) => ({ isCrossRepository: false, isDraft: p.draft === true, ...p }))
    .map((p) => Object.fromEntries(fields.map((field) => [field, p[field]]))));
} else if (a === 'pr' && b === 'create') {
  const draft = argv.includes('--draft');
  // state.draftsUnavailable: a repo whose plan has no drafts.
  if (draft && state.draftsUnavailable) {
    process.stderr.write('Warning: 1 uncommitted change\\n\\npull request create failed: GraphQL: '
      + 'Draft pull requests are not supported in this repository. (createPullRequest)\\n');
    process.exit(1);
  }
  // state.openSays: GitHub's answer in place of a new pull request.
  if (state.openSays) {
    process.stderr.write('pull request create failed: GraphQL: ' + state.openSays + ' (createPullRequest)\\n');
    process.exit(1);
  }
  const body = fs.readFileSync(0, 'utf8');
  const number = state.prs.reduce((n, p) => Math.max(n, p.number), 0) + 1;
  const url = 'https://github.com/' + opt('--repo') + '/pull/' + number;
  state.prs.push({ number, head: opt('--head'), base: opt('--base'), url, state: 'OPEN', checks: [],
    title: opt('--title'), body, draft });
  save();
  // state.openAnswerLost: GitHub has opened it, but gh never hears so.
  if (state.openAnswerLost) {
    process.stderr.write('Post "https://api.github.com/graphql": unexpected EOF\\n');
    process.exit(1);
  }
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
  const shaOf = (p) => (state.remote ? commitOf('refs/pull/' + p.number + '/head') : null) ?? p.headSha ?? String(p.number).padStart(40, '0');
  const route = b.split('?')[0].split('/').slice(3);
  // state.commits[sha]: { checks, runs, statuses } of a commit that is no pull request's head, such as main's.
  const bySha = (sha) => state.prs.find((p) => shaOf(p) === sha) ?? state.commits?.[sha];
  const everyRun = [...state.prs, ...Object.values(state.commits ?? {})].flatMap(({ runs = [] }) => runs);
  // A list comes in pages of per_page, 30 when it is not given: only the first, unless gh is asked for them all.
  const inPages = (key, list) => inPagesOf((page) => ({ [key]: page }), list);
  const inBarePages = (list) => inPagesOf((page) => page, list);
  const inPagesOf = (pageWith, list) => {
    const size = Number(new URLSearchParams(b.split('?')[1]).get('per_page') ?? 30);
    const pages = [pageWith(list.slice(0, size))];
    for (let at = size; at < list.length; at += size) pages.push(pageWith(list.slice(at, at + size)));
    if (!argv.includes('--paginate')) out(pages[0]);
    else if (argv.includes('--slurp')) out(pages);
    else pages.forEach(out);
  };
  const numbered = () => state.prs.find((x) => x.number === Number(route[1]));
  // A pull request's comments, reviews and lineComments are as GitHub gives them.
  if (route[0] === 'pulls' && route.length === 1) {
    const query = new URLSearchParams(b.split('?')[1]);
    const isWanted = (p) => (p.state === 'OPEN') === ((query.get('state') ?? 'open') === 'open')
      && p.base === (query.get('base') ?? p.base);
    inBarePages(state.prs.filter(isWanted).map((p) => ({ number: p.number, state: p.state === 'OPEN' ? 'open' : 'closed',
      merged_at: p.state === 'MERGED' ? '2026-12-26T10:00:00Z' : null, updated_at: p.updatedAt ?? '2026-12-26T10:00:00Z' })));
  } else if (route[0] === 'pulls' && route[2] === 'reviews') inBarePages(numbered().reviews ?? []);
  else if (route[0] === 'pulls' && route[2] === 'comments') {
    // GitHub says line 1 of a comment on a whole file.
    inBarePages((numbered().lineComments ?? []).map((c) => (
      c.subject_type === 'file' ? { ...c, line: 1, original_line: 1 } : c)));
  } else if (route[0] === 'issues' && route[2] === 'comments' && opt('--method') === 'POST') {
    const p = numbered();
    const { body } = JSON.parse(fs.readFileSync(0, 'utf8'));
    if (body.length > 65536) {
      process.stderr.write('gh: Validation Failed (HTTP 422)\\nBody is too long (maximum is 65536 characters)\\n');
      process.exit(1);
    }
    const now = new Date().toISOString().replace(/\\.\\d+/, '');
    p.comments = [...(p.comments ?? []), { id: 9000 + (p.comments ?? []).length, body, created_at: now,
      user: { login: state.login ?? 'owner', type: 'User' } }];
    p.updatedAt = now;
    save();
    // state.postAnswerLost: GitHub has the comment, but gh never hears so.
    if (state.postAnswerLost) {
      process.stderr.write('Post "https://api.github.com/' + b + '": unexpected EOF\\n');
      process.exit(1);
    }
    if (!argv.includes('--silent')) out(p.comments.at(-1));
  } else if (route[0] === 'issues' && route[2] === 'comments') inBarePages(numbered().comments ?? []);
  else if (route[0] === 'collaborators') {
    // state.permissions[login]: a login that is not in it is nobody GitHub knows.
    const permission = state.permissions?.[route[1]];
    if (!permission) {
      process.stderr.write('gh: ' + route[1] + ' is not a user (HTTP 404)\\n');
      process.exit(1);
    }
    out(opt('--jq') === '.permission' ? permission + '\\n' : { permission });
  } else if (route[0] === 'pulls' && route[2] === 'merge') {
    const p = numbered();
    const wanted = JSON.parse(fs.readFileSync(0, 'utf8'));
    // state.mergeSays: { status, message } is GitHub's answer in place of a merge.
    if (state.mergeSays) refuse(state.mergeSays.message, state.mergeSays.status);
    if (p.state !== 'OPEN' || p.draft) refuse('Pull Request is not mergeable', 405);
    if (wanted.sha !== shaOf(p)) refuse('Head branch was modified. Review and try the merge again.', 409);
    if (!['squash', 'merge'].includes(wanted.merge_method)) refuse('the fake has no ' + wanted.merge_method, 422);
    if (state.remote) mergeInto(p, wanted);
    p.state = 'MERGED';
    p.how = wanted.merge_method;
    save();
    // state.mergeAnswerLost: GitHub has merged it, but gh never hears so.
    if (state.mergeAnswerLost) {
      process.stderr.write('Put "https://api.github.com/' + b + '": unexpected EOF\\n');
      process.exit(1);
    }
  } else if (route[0] === 'pulls') {
    const p = numbered();
    if (opt('--method') === 'PATCH') {
      const changes = JSON.parse(fs.readFileSync(0, 'utf8'));
      // state.newBaseSays: { status, message } is GitHub's answer to another base.
      if (changes.base && state.newBaseSays) refuse(state.newBaseSays.message, state.newBaseSays.status);
      Object.assign(p, changes);
      save();
    } else if (opt('--jq') === '.updated_at') out(p.updatedAt + '\\n');
    else if (opt('--jq') === '.base.ref') out(p.base + '\\n');
    else out(argv.includes('--jq') ? shaOf(p) + '\\n' : { head: { sha: shaOf(p) } });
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
} else if (a === 'run' && b === 'view' && opt('--job')) {
  out(state.jobLogs[opt('--job')]);
} else { process.stderr.write('fake gh: unsupported ' + argv.join(' ') + '\\n'); process.exit(2); }
`;

// Writes an executable gh that keeps its state in stateFile (seeded here) and logs each argv to <stateFile>.calls.
// The state path travels in FAKE_GH_STATE, set on the host's env by the caller (see fakeGhEnv).
export function fakeGh(dir, stateFile, state = {}) {
  writeFileSync(stateFile, JSON.stringify({ prs: [], defaultBranch: 'main', ...state }));
  return fakeBin(dir, 'gh', SCRIPT);
}

export const fakeGhEnv = (stateFile, env = process.env) => ({ ...env, FAKE_GH_STATE: stateFile });
