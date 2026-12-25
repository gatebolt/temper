import { researchNotePath, sourceCopiesDir } from '../card-files.ts';
import { itemsOf } from '../handoff-lines.ts';
import { SOURCE } from '../sources.ts';
import type { Fields, HandoffFacts, KeyRule, RoleSpec, SessionResult } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';

export const FEWEST_OPTIONS = 2;

const KEYS: readonly KeyRule[] = [
  { key: 'topic', shape: 'value', required: true },
  { key: 'research', shape: 'value', required: true },
  { key: 'sources', shape: 'list', required: true, itemFormat: SOURCE },
  { key: 'options', shape: 'list', required: true },
  { key: 'recommendation', shape: 'value', required: true },
];

export function researchNotesIn(result: SessionResult): string[] {
  if (result.kind !== 'accepted' || result.handoff.kind !== 'done' || result.handoff.role !== 'researcher') return [];
  return [String(result.handoff.fields.research)];
}

function optionsProblem(fields: Fields): string | null {
  return itemsOf(fields.options).length >= FEWEST_OPTIONS
    ? null
    : `options: give at least ${FEWEST_OPTIONS} options, one "- <option>" each`;
}

const spikeFacts: HandoffFacts = {
  ...STORY_FACTS,
  cardType: 'spike',
  criteria: ['C1'],
  designFiles: null,
  changedFiles: [],
  committedFiles: [],
  changedByCardAndMain: [],
};

const COPIES = sourceCopiesDir('pick-job-queue');

const spikeHandoff = [
  'from: researcher',
  'to: user',
  'about: the whole card, round 1',
  'summary: Compared two job queues and recommend pg-boss, which adds no new service.',
  'topic: Which job queue fits a single-node service that already runs Postgres?',
  `research: ${researchNotePath('pick-job-queue', 'job-queue')}`,
  'sources:',
  `- https://docs.bullmq.io/guide/introduction — ${COPIES}bullmq-introduction.html:25 — "BullMQ is an open source library for running background jobs and message queues on top of Redis™ or PostgreSQL."`,
  `- https://raw.githubusercontent.com/timgit/pg-boss/master/README.md — ${COPIES}pg-boss-readme.md:1 — "Queueing jobs in Postgres from Node.js like a boss"`,
  `- src/db.ts:7 — ${COPIES}db.ts:7 — "export const pool = new Pool({ max: 10 })"`,
  'options:',
  '- BullMQ, which runs on Redis, one more service to watch, or on the Postgres we run already',
  '- pg-boss, which runs only on Postgres and databases based on it, so another store would mean another queue',
  'recommendation: pg-boss, since it is built for the Postgres we run already and adds no new service',
  'done',
  '',
].join('\n');

export const researcher: RoleSpec = {
  role: 'researcher',
  skills: ['mattpocock-skills:research'],
  findingPrefix: null,
  keys: () => KEYS,
  validate: ({ fields }) => optionsProblem(fields),
  examples: [{ text: spikeHandoff, facts: spikeFacts, task: 'card', round: 1 }],
};
