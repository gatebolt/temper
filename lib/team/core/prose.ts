import { LIST_MARKER, withoutFencedBlocks } from './markdown.ts';

export type ProseProblem = { kind: 'long-sentence' | 'banned-word' | 'unclosed-fence'; text: string };

export const LONGEST_SENTENCE = 25;

// Tier 1 of https://github.com/wshobson/agents/blob/9b7e23a38c2224c4e5d04bcda73b690a529f9e97/plugins/avoid-ai-writing/skills/avoid-ai-writing/references/word-tiers.md (MIT, Conor Bronsdon)
export const BANNED_WORDS: readonly string[] = [
  'delve',
  'tapestry',
  'realm',
  'paradigm',
  'embark',
  'beacon',
  'testament to',
  'robust',
  'comprehensive',
  'cutting-edge',
  'leverage',
  'pivotal',
  'underscore',
  'meticulous',
  'seamless',
  'game-changer',
  'game-changing',
  'watershed moment',
  'the future looks bright',
  'only time will tell',
  'nestled',
  'vibrant',
  'thriving',
  'showcase',
  'deep dive',
  'dive into',
  'unpack',
  'bustling',
  'intricate',
  'intricacy',
  'complexities',
  'ever-evolving',
  'enduring',
  'daunting',
  'holistic',
  'actionable',
  'impactful',
  'learnings',
  'thought leader',
  'thought leadership',
  'best practice',
  'at its core',
  'synergy',
  'interplay',
  'utilize',
  'in order to',
  'due to the fact that',
  'serves as',
  'boast',
  'commence',
  'ascertain',
  'endeavor',
];

const BANNED = new RegExp(`(?<![\\w-])(?:${BANNED_WORDS.map(phrasePattern).join('|')})(?![\\w-])`, 'gi');
const QUOTE_MARKER = /^\s*(?:>\s?)+/;
const BLANK_HEADING_OR_TABLE_ROW = /^\s*(?:$|#{1,6}(?:\s|$)|\|)/;
const CODE_SPAN = /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g;
const LINK_TARGET = /\]\([^()\s]*(?:\s+"[^"]*")?\)/g;
// Leaves the punctuation after a URL, which may end its sentence.
const URL_IN_TEXT = /https?:\/\/\S*[^\s.,;:!?)\]>]/g;
const SENTENCE_BREAK = /(?<=[.!?])\s+/;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

export function proseProblems(markdown: string): ProseProblem[] {
  const lines = withoutFencedBlocks(markdown.split('\n'));
  if ('refused' in lines) return [{ kind: 'unclosed-fence', text: lines.refused }];
  return readBlocks(lines).flatMap(sentencesIn).flatMap(sentenceProblems);
}

function readBlocks(lines: readonly string[]): string[] {
  const blocks = [''];
  for (const line of lines.map((raw) => raw.replace(QUOTE_MARKER, ''))) {
    if (BLANK_HEADING_OR_TABLE_ROW.test(line)) blocks.push('');
    else if (LIST_MARKER.test(line)) blocks.push(line.replace(LIST_MARKER, ''));
    else blocks[blocks.length - 1] += ` ${line.trim()}`;
  }
  return blocks;
}

function sentencesIn(block: string): string[] {
  const prose = block.replace(CODE_SPAN, '…').replace(LINK_TARGET, ']').replace(URL_IN_TEXT, '…');
  return prose.trim().split(SENTENCE_BREAK);
}

function sentenceProblems(sentence: string): ProseProblem[] {
  const words = sentence.split(/\s+/).filter((token) => LETTER_OR_DIGIT.test(token));
  const tooLong: ProseProblem[] = words.length > LONGEST_SENTENCE ? [{ kind: 'long-sentence', text: sentence }] : [];
  const filler = [...sentence.matchAll(BANNED)].map(([text]): ProseProblem => ({ kind: 'banned-word', text }));
  return [...tooLong, ...filler];
}

function phrasePattern(phrase: string): string {
  return phrase.split(' ').map(inflectedPattern).join('\\s+');
}

function inflectedPattern(word: string): string {
  if (word.endsWith('e')) return `${word.slice(0, -1)}(?:e|es|ed|ing|ely)`;
  if (word.endsWith('y')) return `${word.slice(0, -1)}(?:y|ys|ies|ily)`;
  return `${word}(?:s|es|ed|ing|ly|ally)?`;
}
