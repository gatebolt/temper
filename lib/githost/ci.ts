import {
  ciOutcome, failedChecksOf, newestRuns, runBucket, statusBucket,
  type FailedCheck, type Job, type Status, type WorkflowRun,
} from './checks.ts';
import type { GhCalls } from './gh.ts';
import { stderrOf } from './host-error.ts';

const LOG_LINES = 200;
const NO_LOG = /failed to get run log: HTTP 410\b|log not found/;

// CI on a commit, from the Actions runs (Actions: read) and commit statuses (Commit statuses: read): a fine-grained
// token can't be given the Checks permission `gh pr checks` needs.
export function ciOn(repo: string, { run, json, everyPage }: GhCalls) {
  const runsOn = (sha: string) =>
    everyPage<{ workflow_runs?: WorkflowRun[] }>(`repos/${repo}/actions/runs?head_sha=${sha}&per_page=100`)
      .flatMap(({ workflow_runs: runs = [] }) => runs);
  const statusesOn = (sha: string) =>
    everyPage<{ statuses?: Status[] }>(`repos/${repo}/commits/${sha}/status?per_page=100`)
      .flatMap(({ statuses = [] }) => statuses);
  const withJobs = (run: WorkflowRun) => ({ run,
    jobs: everyPage<{ jobs: Job[] }>(`repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`).flatMap(({ jobs }) => jobs) });
  const workflowName = (id: number) => json<{ name: string }>(['api', `repos/${repo}/actions/workflows/${id}`]).name;

  return {
    checks(sha: string) {
      return ciOutcome([...newestRuns(runsOn(sha)).map(runBucket), ...statusesOn(sha).map(statusBucket)]);
    },
    failedChecks(sha: string) {
      const failed = newestRuns(runsOn(sha)).filter((r) => runBucket(r) === 'fail');
      return failedChecksOf({ runs: failed.map(withJobs), statuses: statusesOn(sha) }, workflowName);
    },
    ciFor(checks: FailedCheck[], sha: string) {
      const isSameWorkflow = (r: WorkflowRun) => checks.some(({ workflowId }) => workflowId === r.workflow_id);
      return { runs: runsOn(sha).filter(isSameWorkflow).map(withJobs), statuses: statusesOn(sha) };
    },
    // Null when GitHub has no log, as for one that has expired or a failed job in which no step failed.
    jobLog(id: number) {
      try {
        const log = run(['run', 'view', '--job', String(id), '--repo', repo, '--log-failed']);
        return log.trim() === '' ? null : log.split('\n').slice(-LOG_LINES).join('\n');
      } catch (err) {
        if (NO_LOG.test(stderrOf(err))) return null;
        throw err;
      }
    },
  };
}
