export type Link = { name: string; url: string };
export type StepCost = number | 'unknown' | 'none';
export type CardStory = {
  startedAt: number;
  prUrl: string | null;
  now: string;
  next: string | null;
  steps: { at: number; text: string; cost: StepCost }[];
  notes: { at: number; to: string; text: string | null; links: Link[] }[];
  reports: { at: number; from: string; text: string | null; ending: string[]; links: Link[] }[];
};

export function newStory(startedAt: number): CardStory {
  return {
    startedAt,
    prUrl: null,
    now: 'temper is getting the card ready',
    next: 'the Architect',
    steps: [],
    notes: [],
    reports: [],
  };
}
