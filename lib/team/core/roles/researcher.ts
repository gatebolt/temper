import { researchNotePath } from '../card-files.ts';
import { itemsOf } from '../handoff-lines.ts';
import { DASH } from '../line-parts.ts';
import type { Fields, HandoffFacts, KeyRule, RoleSpec, TextFormat } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';

export const FEWEST_OPTIONS = 2;

const QUOTED_SOURCE: TextFormat = {
  shape: '<https link> — "<quote>"',
  pattern: new RegExp(`^https://\\S+ ${DASH} ".+"$`),
};

const KEYS: readonly KeyRule[] = [
  { key: 'topic', shape: 'value', required: true },
  { key: 'research', shape: 'value', required: true },
  { key: 'sources', shape: 'list', required: true, itemFormat: QUOTED_SOURCE },
  { key: 'options', shape: 'list', required: true },
  { key: 'recommendation', shape: 'value', required: true },
];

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
};

const spikeHandoff = [
  'from: researcher',
  'to: user',
  'about: the whole card, round 1',
  'summary: Compared two job queues, and pg-boss fits best because it needs no new service.',
  'topic: Which job queue fits a single-node service that already runs Postgres?',
  `research: ${researchNotePath('pick-job-queue', 'job-queue')}`,
  'sources:',
  '- https://docs.bullmq.io/guide/introduction — "BullMQ is a Node.js library that implements a fast and robust queue system built on top of Redis"',
  '- https://github.com/timgit/pg-boss#readme — "Queueing jobs in Postgres from Node.js like a boss"',
  'options:',
  '- BullMQ, which adds Redis to run and watch',
  '- pg-boss, which keeps its jobs in the Postgres we run already',
  'recommendation: pg-boss, since it adds no new service',
  'done',
  '',
].join('\n');

export const researcher: RoleSpec = {
  role: 'researcher',
  skills: ['mattpocock-skills:research'],
  findingPrefix: null,
  keys: () => KEYS,
  validate: ({ fields }) => optionsProblem(fields),
  examples: [{ task: 'card', round: 1, text: spikeHandoff, facts: spikeFacts }],
};
