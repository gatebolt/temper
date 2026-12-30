import { scratchDir } from './card-files.ts';
import { COMMENTS } from './roles/comment-answers.ts';
import type { Invocation } from './types.ts';

export const ANSWER_EACH_COMMENT = `Answer each comment of the note once, under ${COMMENTS.key}. Your sentence is shown on the pull request, so write it for the reader.`;
export const WHEN_UNCLEAR =
  "Say unclear when you can't tell what is meant: your sentence is then the question, and do not ask the user in any other way.";
export const ANSWER_COMMENTS_RULE = [
  ANSWER_EACH_COMMENT,
  'Say change when any file must change, a doc such as the readme too, and say what the result is. The Engineer makes every change in this round, also one in a doc.',
  'Say no change when nothing must change, and give the reason.',
  WHEN_UNCLEAR,
  "When a change needs a file that the design doesn't name, ask the Architect before you answer. Leave the plan as it is.",
].join(' ');

const NEVER_MIND_RULE = [
  '"Never mind", in any words, drops what it is about: the question is closed, and the change is not made. Say no change then.',
  'When that change is on the branch already, say change, and that it is taken out again.',
  'When a newer comment settles an older one, decide under the newest, in a sentence that says all of it without the older one. Under the older one say no change, and that the newer comment settles it.',
].join(' ');

export function earlierAnswersRule({ slug, role }: Pick<Invocation, 'slug' | 'role'>): string {
  const scratch = scratchDir(slug);
  return `A comment can answer a question that you asked in an earlier round, or refer to an earlier comment. So before you answer, list \`${scratch}handoffs/\`. Your earlier reports are named \`card.${role}.r<round>.<session>.md\`, and those about comments have a \`${COMMENTS.key}\` key. The file with the same name in \`${scratch}notes/\` has the comments that the report answers. P1 there is not the P1 of your note. A comment that you called unclear is in your note again, before the new ones. If they answer your question, decide now. If not, say unclear and ask again. ${NEVER_MIND_RULE}`;
}

export const MAKE_CHANGES_RULE =
  "Make each change that the note lists, also one in a doc. When one needs a file that the design doesn't name, ask the Architect.";

export function changesAskedForRule({ slug, docsOnly }: Pick<Invocation, 'slug' | 'docsOnly'>): string {
  const [reader, asPlanned] = docsOnly ? ['Tech writer', 'the card'] : ['Tech lead', 'the card or the design'];
  return `People can ask for changes on the pull request once the card is built. A report of the ${reader} in \`${scratchDir(slug)}handoffs/\` then has a \`${COMMENTS.key}\` key. Each line there that says "change" is part of the card. Where it differs from ${asPlanned}, it wins, and a newer report wins over an older one.`;
}

export const PUBLIC_SUMMARY_RULE =
  "Your summary can be shown on the pull request. Say there what is different now, in words that a reader who doesn't know the team understands: no finding ids and no names of the team's steps. For a change in a doc, say why the doc changes.";
export const NOT_A_CRITERION_RULE =
  "A comment, such as P2, is never one of the card's criteria, so give it no line there. Try what it changed under the criterion that it touches. When it touches none, say in the summary what you tried and saw.";
