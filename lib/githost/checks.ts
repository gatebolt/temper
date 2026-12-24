// CI on a commit, from what GitHub says of its Actions runs, their jobs and the commit's statuses.

export type Bucket = 'pending' | 'fail' | 'pass' | 'skipping';
type Outcome = { status: string; conclusion: string | null };
export type WorkflowRun = Outcome & { id: number; workflow_id: number; name: string; event: string };
export type Job = Outcome & { name: string };
export type Status = { context: string; state: string };
export type RunWithJobs = { run: WorkflowRun; jobs: Job[] };

const RUN_RED = ['failure', 'cancelled', 'timed_out', 'startup_failure', 'action_required'];
// GitHub cancels the jobs beside one that failed.
const JOB_RED = RUN_RED.filter((conclusion) => conclusion !== 'cancelled');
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

// `name` is as a pull request on GitHub shows it: "<workflow> / <job>", or a commit status's context. `loggedIn` is the
// run whose log says why a job failed: only a job has a log, and only once its run has ended.
export type Check = { name: string; bucket: Bucket; workflow: string | null; hasEnded: boolean; loggedIn: number | null };

export function checksOf(runs: RunWithJobs[], statuses: Status[]): Check[] {
  return [
    ...runs.flatMap(checksOfRun),
    ...statuses.map((status) => {
      const bucket = statusBucket(status);
      return { name: status.context, bucket, workflow: null, hasEnded: bucket !== 'pending', loggedIn: null };
    }),
  ];
}

// A run stands for itself too, unless a job says why it failed: it may have failed before any job, and while it goes on
// GitHub may not list every job yet.
function checksOfRun({ run, jobs }: RunWithJobs): Check[] {
  const bucket = runBucket(run);
  const ofRun = { workflow: run.name, hasEnded: bucket !== 'pending' };
  const ofJobs = jobs.map((job) => (
    { ...ofRun, name: `${run.name} / ${job.name}`, bucket: bucketOf(job, JOB_RED), loggedIn: run.id }));
  const isExplained = bucket === 'fail' && ofJobs.some((check) => check.bucket === 'fail');
  return isExplained ? ofJobs : [...ofJobs, { ...ofRun, name: run.name, bucket, loggedIn: null }];
}

export type ComparedWithMain =
  | { kind: 'fails-too' | 'main-goes-on'; check: Check }
  | { kind: 'card-only' }
  // GitHub's answer has changed since it said that CI is red.
  | { kind: 'none-failed' };

// By name. One check that is red on both is enough, whatever else failed. A check that main has no run of is the
// card's own.
export function compareWithMain(onCard: Check[], onMain: Check[]): ComparedWithMain {
  const failed = onCard.filter(({ bucket, hasEnded }) => bucket === 'fail' && hasEnded);
  if (failed.length === 0) return { kind: 'none-failed' };
  const failsToo = failed.find((check) => bucketsOnMain(check, onMain).includes('fail'));
  if (failsToo !== undefined) return { kind: 'fails-too', check: failsToo };
  const goesOn = failed.find((check) => bucketsOnMain(check, onMain).includes('pending'));
  return goesOn === undefined ? { kind: 'card-only' } : { kind: 'main-goes-on', check: goesOn };
}

function bucketsOnMain({ name, workflow }: Check, onMain: Check[]): Bucket[] {
  const same = onMain.filter((check) => check.name === name);
  const found = same.length > 0
    ? same
    : onMain.filter((check) => check.name === workflow && check.bucket === 'pending');
  return found.map(({ bucket }) => bucket);
}
