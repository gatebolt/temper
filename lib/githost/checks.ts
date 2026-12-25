// CI on a commit, from what GitHub says of its Actions runs, their jobs and the commit's statuses.

export type Bucket = 'pending' | 'fail' | 'pass' | 'skipping';
type Outcome = { status: string; conclusion: string | null };
// Not its `name`, which can be a title of that run alone. A run that is started again keeps its id.
export type WorkflowRun = Outcome & { id: number; workflow_id: number; event: string; run_started_at: string };
export type Job = Outcome & { id: number; name: string };
export type Status = { context: string; state: string };
type RunWithJobs = { run: WorkflowRun; jobs: Job[] };
export type Ci = { runs: RunWithJobs[]; statuses: Status[] };

const RUN_RED = ['failure', 'cancelled', 'timed_out', 'startup_failure', 'action_required'];
// A cancelled job shows nothing, as GitHub cancels the jobs beside one that failed. A cancelled run shows nothing on
// main only: on a pull request it is red.
const RED_RESULT = RUN_RED.filter((conclusion) => conclusion !== 'cancelled');
const WORST_FIRST: Bucket[] = ['fail', 'pending', 'pass', 'skipping'];
const STATUS_BUCKET: Record<string, Bucket> = { success: 'pass', pending: 'pending', failure: 'fail', error: 'fail' };

const bucketOf = ({ status, conclusion }: Outcome, red: string[]): Bucket => {
  if (status !== 'completed') return 'pending';
  if (red.includes(conclusion as string)) return 'fail';
  return conclusion === 'success' || conclusion === 'neutral' ? 'pass' : 'skipping';
};
export const runBucket = (run: WorkflowRun) => bucketOf(run, RUN_RED);
export const statusBucket = ({ state }: Pick<Status, 'state'>) => STATUS_BUCKET[state];

// The newest run of each workflow for each event: re-running a workflow from scratch makes a new run.
export function newestRuns(runs: WorkflowRun[]) {
  const newest = new Map<string, WorkflowRun>();
  for (const r of runs) {
    const key = `${r.workflow_id}:${r.event}`;
    if (!newest.has(key) || r.id > newest.get(key)!.id) newest.set(key, r);
  }
  return [...newest.values()];
}

export function ciOutcome(buckets: Bucket[]) {
  if (buckets.includes('fail')) return 'red';
  if (buckets.includes('pending')) return 'pending';
  return buckets.includes('pass') ? 'green' : 'none';
}

// `name` is as a pull request on GitHub shows it: "<workflow> / <job>", or a commit status's context. A run that failed
// with no failed job, as one that could not start, has no `job`, and no log to show.
export type FailedCheck = { name: string; workflowId: number | null; job: string | null; jobId: number | null };

const hasFailed = (job: Job) => bucketOf(job, RED_RESULT) === 'fail';

export function failedChecksOf({ runs, statuses }: Ci, workflowName: (id: number) => string): FailedCheck[] {
  const ofRuns = runs.filter(({ run }) => runBucket(run) === 'fail').flatMap(({ run, jobs }): FailedCheck[] => {
    const workflowId = run.workflow_id;
    const workflow = workflowName(workflowId);
    const failed = jobs.filter(hasFailed);
    if (failed.length === 0) return [{ name: workflow, workflowId, job: null, jobId: null }];
    return failed.map(({ id, name }) => ({ name: `${workflow} / ${name}`, workflowId, job: name, jobId: id }));
  });
  const ofStatuses = statuses.filter((status) => statusBucket(status) === 'fail')
    .map(({ context }) => ({ name: context, workflowId: null, job: null, jobId: null }));
  return [...ofRuns, ...ofStatuses];
}

export type ComparedWithMain =
  | { kind: 'fails-too' | 'main-goes-on'; check: FailedCheck }
  | { kind: 'card-only' }
  // GitHub's answer has changed since it said that CI is red.
  | { kind: 'none-failed' };

// One check that is red on both is enough, whatever else failed. A check that main has no run of is the card's own.
export function compareWithMain(failed: FailedCheck[], main: Ci): ComparedWithMain {
  if (failed.length === 0) return { kind: 'none-failed' };
  const failsToo = failed.find((check) => bucketOnMain(check, main) === 'fail');
  if (failsToo !== undefined) return { kind: 'fails-too', check: failsToo };
  const goesOn = failed.find((check) => bucketOnMain(check, main) === 'pending');
  return goesOn === undefined ? { kind: 'card-only' } : { kind: 'main-goes-on', check: goesOn };
}

// The newest result counts, whatever started its run.
function bucketOnMain(check: FailedCheck, { runs, statuses }: Ci): Bucket {
  if (check.workflowId === null) {
    const status = statuses.find(({ context }) => context === check.name);
    return status === undefined ? 'skipping' : statusBucket(status);
  }
  const newestFirst = runs.filter(({ run }) => run.workflow_id === check.workflowId)
    .sort((one, other) => Date.parse(other.run.run_started_at) - Date.parse(one.run.run_started_at));
  return newestFirst.map((found) => bucketInRun(check, found)).find((bucket) => bucket !== 'skipping') ?? 'skipping';
}

function bucketInRun({ job }: FailedCheck, { run, jobs }: RunWithJobs): Bucket {
  const ofRun = runBucket(run);
  // A run that failed by one of its jobs did start.
  if (job === null) return ofRun === 'fail' && jobs.some(hasFailed) ? 'pass' : bucketOf(run, RED_RESULT);
  const found = jobs.filter(({ name }) => name === job).map((same) => bucketOf(same, RED_RESULT));
  // While a run goes on, GitHub may not list every job yet.
  if (found.length === 0) return ofRun === 'pending' ? 'pending' : 'skipping';
  return WORST_FIRST.find((bucket) => found.includes(bucket)) as Bucket;
}
