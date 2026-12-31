import { NOT_CLEAR, type NeedsYou } from '../ticket/needs-you.ts';
import { commentChoices } from './choices.ts';
import type { OpenQuestion } from './questions.ts';
import { withDetails } from './stops.ts';
import { WAY_ON } from './ways-on.ts';

const MEANING = /^Meaning: +(?=\S)/;
const FEWEST_MEANINGS = 2;
const MOST_MEANINGS = 4;

// Must be redacted already, as each meaning is cut to size.
export function questionAboutComment({ handoff: { questions } }: OpenQuestion): NeedsYou {
  const meanings = questions.filter((item) => MEANING.test(item)).map((item) => item.replace(MEANING, ''));
  const hasChoices = meanings.length >= FEWEST_MEANINGS && meanings.length <= MOST_MEANINGS;
  return {
    happened: withDetails(NOT_CLEAR, questions),
    questions,
    wayOn: WAY_ON.question,
    choices: commentChoices(hasChoices ? meanings : []),
  };
}
