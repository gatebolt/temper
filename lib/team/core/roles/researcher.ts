import { itemsOf } from '../fields.ts';
import { DASH } from '../proof.ts';
import type { Fields, HandoffFacts, KeyRule, RoleSpec } from '../types.ts';
import { repoPathProblem } from './field-checks.ts';

const KEYS: readonly KeyRule[] = [
  { key: 'question', shape: 'value', required: true },
  { key: 'research', shape: 'value', required: true },
  { key: 'sources', shape: 'list', required: true },
  { key: 'options', shape: 'list', required: true },
  { key: 'recommendation', shape: 'value', required: true },
];

const QUOTED_SOURCE = new RegExp(`https?://\\S+.* ${DASH} ".+"$`);

function sourcesProblem(fields: Fields): string | null {
  const unquoted = itemsOf(fields.sources).find((source) => !QUOTED_SOURCE.test(source));
  return unquoted === undefined ? null : `sources: an item is <https link> — "<quote>": ${unquoted}`;
}

function optionsProblem(fields: Fields): string | null {
  return itemsOf(fields.options).length >= 2 ? null : 'options: give at least two options, one "- <option>" each';
}

const spikeFacts: HandoffFacts = {
  cardType: 'spike',
  criteria: ['C1'],
  note: null,
  designFiles: null,
  changedFiles: ['docs/research/job-queue.md'],
  reviewRange: null,
  gates: ['pnpm typecheck', 'pnpm lint', 'pnpm test'],
};

const spikeHandoff = [
  'question: Which job queue fits a single-node service that already runs Postgres?',
  'research: docs/research/job-queue.md',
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
  check: ({ fields }) => repoPathProblem(fields, 'research') ?? sourcesProblem(fields) ?? optionsProblem(fields),
  examples: [{ text: spikeHandoff, facts: spikeFacts }],
};
