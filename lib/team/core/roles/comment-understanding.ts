import type { Sourced, Understanding } from '../project/comment-ticket.ts';
import type { DoneHandoff, Fields, HandoffFacts, KeyCondition, KeyRule, TextFormat } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';

type Answered = 'where' | 'now' | 'after' | 'test';

const ASKS_FOR: KeyRule = {
  key: 'asks-for',
  meaning: 'whether the comment asks for a change',
  shape: 'value',
  required: true,
  choices: ['change', 'nothing'],
};
const ON_CHANGE: KeyCondition = { key: ASKS_FOR.key, values: ['change'] };
const TITLE: TextFormat = { shape: '<up to 100 characters>', pattern: /^.{1,100}$/u };
const QUOTE: TextFormat = { shape: '"<the user\'s words>"', pattern: /^".*[^\s"].*"$/ };
// A file by its path in the repo.
const SOURCE: TextFormat = {
  shape: `<file>:<line> or ${QUOTE.shape}`,
  pattern: new RegExp(`${QUOTE.pattern.source}|^(?!/)[^\\s:]+:\\d+$`),
};

const answerKeys = (key: Answered, meaning: string, source: TextFormat): KeyRule[] => [
  { key, meaning, shape: 'value', required: ON_CHANGE },
  { key: sourceKey(key), meaning: 'the source of that', shape: 'value', required: ON_CHANGE, valueFormat: source },
];

const sourceKey = (key: Answered): string => `${key}-from`;

export const KEYS_ON_COMMENT: readonly KeyRule[] = [
  ASKS_FOR,
  { key: 'understood', meaning: 'what the user wants, in one sentence', shape: 'value', required: true },
  { key: 'kind', shape: 'value', required: ON_CHANGE, choices: ['improvement', 'bug', 'docs'] },
  { key: 'title', meaning: 'of the card', shape: 'value', required: ON_CHANGE, valueFormat: TITLE },
  ...answerKeys('where', 'where it is', SOURCE),
  ...answerKeys('now', 'what happens now', SOURCE),
  ...answerKeys('after', 'what should happen after', QUOTE),
  ...answerKeys('test', 'how to test it, as the one criterion of the card', SOURCE),
];

const textOf = (fields: Fields, key: string): string => String(fields[key]);

export function understandingIn({ fields }: DoneHandoff): Understanding {
  const understood = textOf(fields, 'understood');
  if (fields[ASKS_FOR.key] === 'nothing') return { asksFor: 'nothing', understood };
  const answer = (key: Answered): Sourced => ({ text: textOf(fields, key), source: textOf(fields, sourceKey(key)) });
  return {
    asksFor: 'change',
    kind: kindIn(fields),
    title: textOf(fields, 'title'),
    understood,
    where: answer('where'),
    now: answer('now'),
    after: answer('after'),
    test: answer('test'),
  };
}

function kindIn({ kind }: Fields): 'improvement' | 'bug' | 'docs' {
  return kind === 'bug' || kind === 'docs' ? kind : 'improvement';
}

// Each source with its key. None when nothing has to change.
export function sourcesOf({ fields }: DoneHandoff): { key: string; source: string }[] {
  return (['where', 'now', 'after', 'test'] as const)
    .map(sourceKey)
    .filter((key) => fields[key] !== undefined)
    .map((key) => ({ key, source: textOf(fields, key) }));
}

export const COMMENT_FACTS: HandoffFacts = {
  ...STORY_FACTS,
  cardType: 'comment',
  criteria: [],
  designFiles: null,
  changedFiles: [],
  committedFiles: [],
};

export const changeHandoff = [
  'from: tech-lead',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: The comment asks for the file name in the message after an export.',
  'asks-for: change',
  'understood: The message after an export must name the file that was written.',
  'kind: improvement',
  'title: Name the written file after an export',
  'where: the message after an export',
  'where-from: lib/export/csv.ts:31',
  'now: it prints "Exported"',
  'now-from: lib/export/csv.ts:31',
  'after: it prints "Exported to rows.csv"',
  'after-from: "tell me which file it wrote"',
  'test: exporting to rows.csv prints "Exported to rows.csv"',
  'test-from: lib/export/csv.ts:31',
  'done',
  '',
].join('\n');

export const nothingHandoff = [
  'from: tech-lead',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: The comment only says that the export works.',
  'asks-for: nothing',
  'understood: You only say that the export works well.',
  'done',
  '',
].join('\n');
