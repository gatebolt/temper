import type { CommentReader } from '../decisions/comment-round.ts';
import { asSentence } from '../line-format.ts';
import { asPlainText } from '../markdown.ts';
import { cutTo } from '../ticket/needs-you.ts';
import { inertOnGithub } from '../ticket/review-record.ts';
import { ROLE_NAMES, type CommentAnswer, type PrComment } from '../types.ts';
import type { Promised } from './new-comments.ts';
import { TEMPER_SPEAKS, markText, type PrReply, type ReplyMark } from './reply-mark.ts';

type Comments = readonly PrComment[];
type Stop = { at: number; ticket: string; happened: string; questions: readonly string[]; needed: string };
// When the team starts on the comments. `ticket`: the card that temper finishes first.
export type Start = { kind: 'now' } | { kind: 'later' } | { kind: 'after'; ticket: string };

const LONGEST_QUOTE = 300;
const LONGEST_WORDS = 1_000;
const LONGEST_QUESTION = 6_000;
const LONGEST_BODY = 60_000;
const MOST_ON_GITHUB = 65_536;
// For the sentences around what is cut to fit.
const REST = 1_000;
const SHORT_COMMIT = 7;
export const DONT_MERGE = "Don't merge yet.";
const BACKTICKS = /`/g;
const RETURN = /\r\n?/g;
// A character reference can stand for @ or #, and tildes can open a code block.
const STILL_MARKUP = /&(?=#?\w+;)|~/g;

export function readReply(comments: Comments, answers: readonly CommentAnswer[], reader: CommentReader): PrReply {
  const answered = comments.map(
    (comment, index) => `${quoted(comment)}\n\n${answerText(answerTo(index + 1, answers), reader)}`,
  );
  const isToChange = answers.some(({ kind }) => kind === 'change');
  const unclear = comments.filter((_, index) => answerTo(index + 1, answers).kind === 'unclear');
  return marked(
    { moment: 'read', ids: idsOf(comments), unclear: idsOf(unclear) },
    isToChange ? [DONT_MERGE] : [],
    answered,
  );
}

export function seenReply(comments: Comments, start: Start): PrReply {
  const said = `${TEMPER_SPEAKS} I have read this${whenItStarts(start)}. ${DONT_MERGE}`;
  return marked({ moment: 'seen', ids: idsOf(comments), unclear: [] }, [said], comments.map(quoted));
}

function whenItStarts(start: Start): string {
  switch (start.kind) {
    case 'after':
      return `. I finish ${start.ticket} first, then the team starts on it`;
    case 'now':
      return ', and the team starts on it now';
    case 'later':
      return ', and the team starts on it as soon as it can';
  }
}

export function changedReply(comments: Comments, { summary, commit }: { summary: string; commit: string }): PrReply {
  const shortCommit = commit.slice(0, SHORT_COMMIT);
  const words = inertWords(summary).replace(/\.$/, '');
  return marked({ moment: `changed-${shortCommit}`, ids: idsOf(comments), unclear: [] }, [
    `${TEMPER_SPEAKS} ${ROLE_NAMES.engineer}: ${words} (${shortCommit}).`,
  ]);
}

export function readyReply({ ids, isChanged }: Promised, questions: Comments, reader: CommentReader): PrReply {
  const outcome = isChanged ? 'the Reviewer, QA and the Check have passed the change.' : 'the team is done.';
  const end = questions.length === 0 ? 'Ready to merge.' : stillOpen(questions, reader);
  return marked({ moment: 'ready', ids, unclear: [] }, [`${TEMPER_SPEAKS} ${outcome} ${end}`], questions.map(quoted));
}

function stillOpen({ length }: Comments, reader: CommentReader): string {
  const asker = ROLE_NAMES[reader];
  return length === 1
    ? `The ${asker}'s question about the comment above is still open. Answer it in a new comment, or merge without an answer.`
    : `The ${asker}'s questions about the comments above are still open. Answer them in a new comment, or merge without an answer.`;
}

export function stoppedReply(comments: Comments, { at, ticket, happened, questions, needed }: Stop): PrReply {
  const replyMark: ReplyMark = { moment: `stopped-${at}`, ids: idsOf(comments), unclear: [] };
  const stop = `${TEMPER_SPEAKS} the team has stopped:`;
  const next = `What is needed, on the card ${ticket}: ${sentence(needed)} ${DONT_MERGE}`;
  if (questions.length === 0) return marked(replyMark, [`${stop} ${sentence(happened)} ${next}`]);
  const list = listOfQuestions(questions);
  return marked(replyMark, [`${stop} ${inertWords(happened)}`, cutTo(roomFor(markText(replyMark)), list), next]);
}

export function listOfQuestions(questions: readonly string[]): string {
  return questions.map((question) => `- ${inert(LONGEST_QUESTION, question)}`).join('\n');
}

// Only what is above gives way when the reply gets too long for GitHub.
export function marked(replyMark: ReplyMark, said: readonly string[], above: readonly string[] = []): PrReply {
  const mark = markText(replyMark);
  const fitting = above.length === 0 ? [] : [cutTo(roomFor(mark), paragraphs(above))];
  return { mark, text: paragraphs([...fitting, ...said, mark]) };
}

function roomFor(mark: string): number {
  return Math.min(LONGEST_BODY, MOST_ON_GITHUB - REST - mark.length);
}

function answerTo(n: number, answers: readonly CommentAnswer[]): CommentAnswer {
  const answer = answers.find((given) => given.n === n);
  if (answer === undefined) throw new Error(`the comment P${n} has no answer`);
  return answer;
}

function answerText({ kind, words }: CommentAnswer, reader: CommentReader): string {
  const speaker = `${TEMPER_SPEAKS} ${ROLE_NAMES[reader]}:`;
  switch (kind) {
    case 'change':
      return `${speaker} ${sentence(words)}${reader === 'tech-lead' ? ' The Engineer makes this change.' : ''}`;
    case 'no change':
      return `${speaker} no change needed: ${sentence(words)}`;
    case 'unclear':
      return `${speaker} ${sentence(words)} Please answer in a new comment.`;
  }
}

export function quoted({ text, place }: PrComment): string {
  return `> ${place === null ? '' : `${placeText(place)}: `}${inert(LONGEST_QUOTE, text)}`;
}

function placeText({ file, line }: NonNullable<PrComment['place']>): string {
  const name = inert(LONGEST_QUOTE, file);
  return line === null ? name : `${name}:${line}`;
}

export function sentence(words: string): string {
  return asSentence(inertWords(words));
}

function inertWords(words: string): string {
  return inert(LONGEST_WORDS, words);
}

// GitHub ends a line at a lone carriage return too.
function inert(longest: number, text: string): string {
  const plain = asPlainText(cutTo(longest, text.replace(BACKTICKS, '').replace(RETURN, '\n')));
  return inertOnGithub(plain.replace(STILL_MARKUP, '\\$&'));
}

function idsOf(comments: Comments): string[] {
  return comments.map(({ id }) => id);
}

function paragraphs(parts: readonly string[]): string {
  return parts.join('\n\n');
}
