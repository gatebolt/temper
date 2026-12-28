export type Link = { name: string; url: string };
export type StepCost = number | 'unknown' | 'none';
export type CardStory = {
  startedAt: number;
  prUrl: string | null;
  // While a fix runs in a repo that has no drafts.
  isTooEarlyToMerge: boolean;
  // The card's place, line by line. Empty until it has a worktree.
  progress: string[];
  now: string;
  next: string | null;
  // `outage`: this step stands for the last looks at `worker`, which all met it.
  steps: { at: number; text: string; cost: StepCost; outage?: { worker: string; looks: number } }[];
  notes: { at: number; to: string; text: string | null; links: Link[] }[];
  // `sessionId`: not for a role that was not started.
  reports: { at: number; from: string; sessionId?: string; text: string | null; ending: string[]; links: Link[] }[];
  // `card: <ticket>`, then one text for each look of the Investigator. Empty until the first look.
  investigations: string[];
};

export function newStory(startedAt: number): CardStory {
  return {
    startedAt,
    prUrl: null,
    isTooEarlyToMerge: false,
    progress: [],
    now: 'temper is getting the card ready',
    next: 'the Architect',
    steps: [],
    notes: [],
    reports: [],
    investigations: [],
  };
}
