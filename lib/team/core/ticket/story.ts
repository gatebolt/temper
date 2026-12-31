import type { Piece } from '../decisions/pieces.ts';
import type { FullMemory } from './full-memory.ts';
import type { SessionTestRuns } from './test-runs.ts';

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
  // `nearlyFull`: the session whose memory this step warns of.
  steps: {
    at: number;
    text: string;
    cost: StepCost;
    outage?: { worker: string; looks: number };
    nearlyFull?: string;
  }[];
  notes: { at: number; to: string; text: string | null; links: Link[] }[];
  // `sessionId`: not for a role that was not started.
  reports: { at: number; from: string; sessionId?: string; text: string | null; ending: string[]; links: Link[] }[];
  // `card: <ticket>`, then one text for each look of the Investigator. Empty until the first look.
  investigations: string[];
  // Oldest first. Empty until a memory was full.
  fullMemory: FullMemory[];
  // One for each session that ran a test, or whose log can't be read. Empty until the first of them.
  testRuns: SessionTestRuns[];
  // Of a split card only.
  pieces?: PieceOnCard[];
  subTickets?: StoryOfSubTickets;
};
export type Details = Pick<CardStory, 'steps' | 'notes' | 'reports' | 'investigations' | 'fullMemory' | 'testRuns'>;
export type PieceOnCard = Pick<Piece, 'name' | 'state'> & { ticket: string };
// By ticket. `roleOn`: the one that the last role to start works on, or null for the card itself.
export type StoryOfSubTickets = { roleOn: string | null; details: Record<string, DetailsOfSubTicket> };
// `isBehind`: the sub-ticket may not have all of it. `isOnParent`: the sub-ticket is gone, or refuses it for good.
export type DetailsOfSubTicket = Details & { isBehind: boolean; isOnParent: boolean };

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
    fullMemory: [],
    testRuns: [],
  };
}
