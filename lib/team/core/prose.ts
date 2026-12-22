import { FENCE_PLACEHOLDER, LIST_MARKER, QUOTE_MARKER, withoutFencedBlocks } from './markdown.ts';

export type ProseProblem = { kind: 'long-sentence' | 'banned-word' | 'unclosed-fence'; text: string };

export const LONGEST_SENTENCE = 25;

const INFLECTING = [
  'delve',
  'tapestry',
  'testament to',
  'robust',
  'comprehensive',
  'cutting-edge',
  'leverage',
  'pivotal',
  'meticulous',
  'seamless',
  'game-changer',
  'game-changing',
  'watershed moment',
  'nestle',
  'vibrant',
  'thrive',
  'showcase',
  'deep dive',
  'dive into',
  'bustle',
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
  'synergy',
  'interplay',
  'utilize',
  'serve as',
  'boast',
  'commence',
  'ascertain',
  'endeavor',
];
const FIXED_PHRASES = [
  'the future looks bright',
  'only time will tell',
  'at its core',
  'in order to',
  'due to the fact that',
];

// Tier 1 of https://github.com/wshobson/agents/blob/9b7e23a38c2224c4e5d04bcda73b690a529f9e97/plugins/avoid-ai-writing/skills/avoid-ai-writing/references/word-tiers.md (MIT, Conor Bronsdon); qualified and context-dependent entries are left out on purpose.
export const BANNED_WORDS: readonly string[] = [...INFLECTING, ...FIXED_PHRASES];

// A phrase ending in one of these is led by its content word; any other ends with it.
const PARTICLES: readonly string[] = ['as', 'into', 'to'];
const BANNED = new RegExp(`(?<![\\w-])(?:${BANNED_WORDS.map(phrasePattern).join('|')})(?![\\w-])`, 'gi');
const NOT_PROSE = new RegExp(`^\\s*(?:$|${FENCE_PLACEHOLDER}$|#{1,6}(?:\\s|$)|\\|)`);
const INDENTED = /^(?: {4}|\t)/;
const UNINDENTED = /^\S/;
const FRONT_MATTER = /^---\r?\n(?:[^\n]*\n)*?(?:---|\.\.\.)(?=\r?\n|$)/;
// Fenced blocks and code spans are matched too, so that a comment marker written as code is kept.
const CODE_OR_COMMENT = /(^[ \t>*+\-\d.)]*(`{3,}(?![^\n]*`)|~{3,})[\s\S]*?\n[ \t>]*\2|`[^`\n]*`)|<!--[\s\S]*?-->/gm;
const CODE_SPAN = /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g;
const LINK_TARGET = /\]\([^()\s]*(?:\s+"[^"]*")?\)/g;
// Leaves the punctuation after a URL, which may end its sentence.
const URL_IN_TEXT = /https?:\/\/\S*[^\s.,;:!?)\]>]/g;
const SENTENCE_BREAK = /(?<=[.!?])\s+/;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

export function proseProblems(markdown: string): ProseProblem[] {
  const uncommented = withoutComments(withoutFrontMatter(markdown));
  const lines = withoutFencedBlocks(uncommented.split('\n'));
  if ('refused' in lines) return [{ kind: 'unclosed-fence', text: lines.refused }];
  return readBlocks(lines).flatMap(sentencesIn).flatMap(sentenceProblems);
}

function withoutFrontMatter(markdown: string): string {
  return markdown.replace(FRONT_MATTER, blanked);
}

function withoutComments(markdown: string): string {
  return markdown.replace(CODE_OR_COMMENT, (match, code: string | undefined) => code ?? blanked(match));
}

// Blanked rather than removed, so that later line numbers still match the file.
function blanked(text: string): string {
  return text.replace(/[^\n]+/g, '');
}

function readBlocks(lines: readonly string[]): string[] {
  const blocks = [''];
  let inList = false;
  for (const line of lines.map((raw) => raw.replace(QUOTE_MARKER, ''))) {
    if (UNINDENTED.test(line)) inList = false;
    const isIndentedCode = !inList && blocks.at(-1) === '' && INDENTED.test(line);
    if (isIndentedCode || NOT_PROSE.test(line)) blocks.push('');
    else if (LIST_MARKER.test(line)) {
      inList = true;
      blocks.push(line.replace(LIST_MARKER, ''));
    } else {
      blocks[blocks.length - 1] += ` ${line.trim()}`;
    }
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
  const words = phrase.split(' ');
  if (FIXED_PHRASES.includes(phrase)) return words.join('\\s+');
  const content = PARTICLES.includes(words[words.length - 1]) ? 0 : words.length - 1;
  return words.map((word, index) => (index === content ? inflectedPattern(word) : word)).join('\\s+');
}

function inflectedPattern(word: string): string {
  if (word.endsWith('e')) return `${word.slice(0, -1)}(?:e|es|ed|ing|ely)`;
  if (word.endsWith('y')) return `${word.slice(0, -1)}(?:y|ys|ies|ily)`;
  return `${word}(?:s|es|ed|ing|ly|ally)?`;
}
