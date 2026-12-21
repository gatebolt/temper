export type Role = 'tech-lead' | 'engineer' | 'reviewer' | 'qa' | 'check' | 'investigator';
// Plans and the watcher speak in tiers; the watcher's settings map each tier to a real model.
export type Tier = 'basic' | 'standard' | 'strong';
export type TaskRef = number | 'card';
export type CardType = 'story' | 'improvement' | 'bug' | 'chore' | 'spike' | 'epic' | 'initiative';

export type Handoff = {
  task: TaskRef;
  role: Role;
  round: number;
  sessionId: string;
  fields: Record<string, string | string[]>;
  questions: string[];
  stuck: string | null;
};

export type PlanTask = { n: number; name: string; tier: Tier; reason: string; files: string[] };

export type CardFacts = {
  ticket: string;
  type: CardType;
  column: string;
  labels: string[];
  points: number | null;
  slug: string;
  base: string;
  qaFileOnMain: boolean;
  // The card the project's Initiative names as the one that writes the QA file, and whether it is Done.
  qaFileFrom?: { ticket: string; done: boolean } | null;
  plan: PlanTask[] | { error: string } | null;
  handoffs: Handoff[];
  dependsOnBlocked: boolean;
  // The PR's change requests, each with the id of the review it came from.
  prChangesRequested: { id: string; text: string }[] | null;
  // The card's running total, including every session that has ended.
  costUsd: number;
  costLimitUsd: number | null;
  // The titles of the open Bug cards that block this card.
  openBugs: string[];
};

// What one session works on; an Investigator's subject is the session it investigates.
export type Subject = { role: Role; task: TaskRef; round: number };

// The session decide last started, so a died one is retried as it was.
// watching: for an Investigator of a quiet session, that session, still running beside it.
export type Current = Subject & { tier: Tier; note?: string; level?: 1 | 2 | 3; subject?: Subject; watching?: Current };

export type Counters = {
  trail: Role[];
  questions: { perTask: Record<string, number>; card: number };
  fixHistory: Record<string, { round: number; findingIds: string[] }[]>;
  retries: number;
  looks: ('working' | 'stuck')[];
  checkFailures: number;
  qaFailures: Record<'1' | '2' | '3', number>;
  current: Current | null;
  // Investigations since a pipeline step last completed or the user last answered.
  investigations: number;
  // Ids of the PR reviews whose change requests already got an engineer round.
  handledReviews: string[];
  // A usage limit or outage paused the card's last session; cleared by any other end.
  limited?: boolean;
};

// notes: the shell's lines for the role comment (versions, keys, the transcript), passed through as they are.
// role: the role the session was started as, for its comment when it left no handoff.
export type SessionRan = { role: Role; tier: Tier; model: string; reason: string; summary: string; notes?: string[] };

// interrupted: a died session found gone by the next watcher; 'stopped' when the watcher stopped it at shutdown (no
// retry counted), 'crashed' when it went with no stop (a crash, a kill, a reboot).
export type RunEnd = {
  kind: 'ok' | 'died' | 'usage-limit' | 'outage';
  resetAt?: string;
  interrupted?: 'stopped' | 'crashed';
};

export type Event =
  | { kind: 'tick' }
  | { kind: 'claimed' }
  // ran: what the shell started the session with, and the summary line the session printed.
  | { kind: 'session-ended'; sessionId: string; end: RunEnd; costUsd: number; ran: SessionRan }
  | { kind: 'quiet'; minutes: number }
  | { kind: 'look'; verdict: 'working' | 'stuck' }
  // The watchdog's flag for a quiet session: its Investigator says whether it is still working.
  | { kind: 'flag' }
  | { kind: 'answer'; text: string }
  | { kind: 'resumed' }
  | { kind: 'landed'; epicDone: boolean; initiativeDone: boolean }
  | { kind: 'landing-conflict' }
  // reason: the gate's or git's one line, redacted by the shell.
  | { kind: 'land-failed'; reason: string }
  // The card's own PR is red on CI; log: the failed run's last lines, redacted by the shell.
  | { kind: 'ci-red'; log: string }
  // On an Initiative: main conflicts with its project branch in these files, or its project PR's CI is red.
  | { kind: 'main-conflict'; files: string[] }
  | { kind: 'project-ci-red'; log: string };

export type BlockQuestion = { text: string; options: string[]; recommendation: string };

export type Action =
  // note: the user's answer, or the question or finding, passed to the role; level: the QA level.
  | {
      kind: 'start';
      role: Role;
      task: TaskRef;
      round: number;
      tier: Tier;
      reason: string;
      note?: string;
      level?: 1 | 2 | 3;
    }
  | { kind: 'stop' }
  // look: the subject is a quiet session still running, and the Investigator says whether it is still working.
  | { kind: 'investigate'; about: string; subject: Subject; look?: true }
  | { kind: 'block'; questions: BlockQuestion[] }
  | { kind: 'label' | 'unlabel'; name: string }
  | { kind: 'comment'; text: string }
  | { kind: 'move'; column: string }
  | { kind: 'merge-base' }
  | { kind: 'wip-commit' }
  // record: the review record the shell writes on the card for its PR, from the committed handoffs.
  | { kind: 'ready-to-land'; record?: string }
  | { kind: 'bug-card'; blocks: string; text: string }
  // The card grew past 5 points and the user chose to split it: the Tech lead's drafts, `<title> — <scope>`, in order.
  | { kind: 'split'; drafts: string[] }
  // quiet: a pause in a streak already said once, which posts nothing more.
  | { kind: 'pause'; until?: string; quiet?: true }
  | { kind: 'wait' };

export type Decision = { actions: Action[]; counters: Counters };

export type TeamSettings = {
  questionsPerTask: number;
  questionsPerCard: number;
  quietMinutes: number;
  maxLooks: number;
};
