const FEWEST_WORDS = 2;
const STARTS_WORD = /^[\p{L}\p{N}]/u;
const WORD_OR_SIGN = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:'[\p{L}\p{N}\p{M}]+)*|\S/gu;
const FENCE_LINE = /^[ \t]*`{3,}\w*[ \t]*$/gm;
const START_OF_ANSWER = /^\s*answer:/i;

// `said`: what the user wrote, where each line can stand behind `> `, and an answer has lost its `Answer:`.
export function isQuoteOf(said: readonly string[], source: string): boolean {
  const quote = source.trim().replace(/^"|"$/g, '');
  const quotes = [quote, quote.replace(START_OF_ANSWER, '')].map(wordsAndSigns);
  const texts = said.flatMap(withAndWithoutFences).map(wordsAndSigns);
  return quotes.some((words) => texts.some((text) => isEnoughOf(text, words)));
}

// A quote stands on one line, where the fence of a code block may be left out or not.
function withAndWithoutFences(text: string): string[] {
  const unquoted = text.replace(/^(?:> ?)+/gm, '');
  return [unquoted, unquoted.replace(FENCE_LINE, '')];
}

const wordsAndSigns = (text: string): string[] =>
  text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').match(WORD_OR_SIGN) ?? [];

// One word shows nothing, as it can come from any sentence, unless the user wrote no more.
function isEnoughOf(whole: readonly string[], quote: readonly string[]): boolean {
  const words = countWords(quote);
  const isInOneRun = quote.length > 0 && ` ${whole.join(' ')} `.includes(` ${quote.join(' ')} `);
  return isInOneRun && (words >= FEWEST_WORDS || words === countWords(whole));
}

const countWords = (parts: readonly string[]): number => parts.filter((part) => STARTS_WORD.test(part)).length;
