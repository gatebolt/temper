import { asPlainText } from '../markdown.ts';
import { cutTo } from '../ticket/needs-you.ts';
import { inertOnGithub } from '../ticket/review-record.ts';
import { ROLE_NAMES, type CommentAnswer, type PrComment } from '../types.ts';
import type { Promised } from './new-comments.ts';
import { TEMPER_SPEAKS, markText, type PrReply, type ReplyMark } from './reply-mark.ts';

type Comments = readonly PrComment[];

const LONGEST_QUOTE = 300;
const LONGEST_WORDS = 1_000;
// GitHub takes 65,536 characters. The rest is for the mark and the last sentence.
const LONGEST_BODY = 60_000;
const SHORT_COMMIT = 7;
const DONT_MERGE = "Don't merge yet.";
const RETURN = /\r\n?/g;
// A character reference can stand for @ or #, and tildes can open a code block.
const STILL_MARKUP = /&(?=#?\w+;)|~/g;
const ENDS_SENTENCE = /[.?!]$/;

export function readReply(comments: Comments, answers: readonly CommentAnswer[]): PrReply {
  const answered = comments.map(
    (comment, index) => `${quoted(comment)}\n\n${answerText(answerTo(index + 1, answers))}`,
  );
  const isToChange = answers.some(({ kind }) => kind === 'change');
  const unclear = comments.filter((_, index) => answerTo(index + 1, answers).kind === 'unclear');
  return marked({ moment: 'read', ids: idsOf(comments), unclear: idsOf(unclear) }, [
    cutTo(LONGEST_BODY, paragraphs(answered)),
    ...(isToChange ? [DONT_MERGE] : []),
  ]);
}

export function changedReply(comments: Comments, { summary, commit }: { summary: string; commit: string }): PrReply {
  const shortCommit = commit.slice(0, SHORT_COMMIT);
  const words = inertWords(summary).replace(/\.$/, '');
  return marked({ moment: `changed-${shortCommit}`, ids: idsOf(comments), unclear: [] }, [
    `${TEMPER_SPEAKS} ${ROLE_NAMES.engineer}: ${words} (${shortCommit}).`,
  ]);
}

export function readyReply({ ids, isChanged }: Promised, questions: Comments): PrReply {
  const outcome = isChanged ? 'the Reviewer, QA and the Check have passed the change.' : 'the team is done.';
  const said = `${TEMPER_SPEAKS} ${outcome}`;
  return marked(
    { moment: 'ready', ids, unclear: [] },
    questions.length === 0
      ? [`${said} Ready to merge.`]
      : [cutTo(LONGEST_BODY, paragraphs(questions.map(quoted))), `${said} ${stillOpen(questions)}`],
  );
}

function stillOpen({ length }: Comments): string {
  return length === 1
    ? "The Tech lead's question about the comment above is still open. Answer it in a new comment, or merge without an answer."
    : "The Tech lead's questions about the comments above are still open. Answer them in a new comment, or merge without an answer.";
}

export function stoppedReply(
  comments: Comments,
  { at, ticket, happened, needed }: { at: number; ticket: string; happened: string; needed: string },
): PrReply {
  return marked({ moment: `stopped-${at}`, ids: idsOf(comments), unclear: [] }, [
    `${TEMPER_SPEAKS} the team has stopped: ${sentence(happened)} ` +
      `What is needed, on the card ${ticket}: ${sentence(needed)} ${DONT_MERGE}`,
  ]);
}

export function restartedReply(comments: Comments): PrReply {
  return marked({ moment: 'restarted', ids: idsOf(comments), unclear: [] }, [
    cutTo(LONGEST_BODY, paragraphs(comments.map(quoted))),
    `${TEMPER_SPEAKS} temper has restarted, so it can't act on this. ` +
      'Make the change on the branch yourself, or make a new card for it.',
  ]);
}

export function placeLostReply({ ids }: Promised): PrReply {
  return marked({ moment: 'restarted', ids, unclear: [] }, [
    `${TEMPER_SPEAKS} temper has restarted and lost its place in this change. ` +
      `The card says what you can do. ${DONT_MERGE}`,
  ]);
}

function marked(replyMark: ReplyMark, body: readonly string[]): PrReply {
  const mark = markText(replyMark);
  return { mark, text: paragraphs([...body, mark]) };
}

function answerTo(n: number, answers: readonly CommentAnswer[]): CommentAnswer {
  const answer = answers.find((given) => given.n === n);
  if (answer === undefined) throw new Error(`the comment P${n} has no answer`);
  return answer;
}

function answerText({ kind, words }: CommentAnswer): string {
  const speaker = `${TEMPER_SPEAKS} ${ROLE_NAMES['tech-lead']}:`;
  switch (kind) {
    case 'change':
      return `${speaker} ${sentence(words)} The Engineer makes this change.`;
    case 'no change':
      return `${speaker} no change needed: ${sentence(words)}`;
    case 'unclear':
      return `${speaker} ${sentence(words)} Please answer in a new comment.`;
  }
}

function quoted({ text, place }: PrComment): string {
  return `> ${place === null ? '' : `${placeText(place)}: `}${inert(LONGEST_QUOTE, text)}`;
}

function placeText({ file, line }: NonNullable<PrComment['place']>): string {
  const name = inert(LONGEST_QUOTE, file);
  return line === null ? name : `${name}:${line}`;
}

function sentence(words: string): string {
  const text = inertWords(words);
  return ENDS_SENTENCE.test(text) ? text : `${text}.`;
}

function inertWords(words: string): string {
  return inert(LONGEST_WORDS, words);
}

// GitHub ends a line at a lone carriage return too.
function inert(longest: number, text: string): string {
  const plain = asPlainText(cutTo(longest, text.replace(RETURN, '\n')));
  return inertOnGithub(plain.replace(STILL_MARKUP, '\\$&'));
}

function idsOf(comments: Comments): string[] {
  return comments.map(({ id }) => id);
}

function paragraphs(parts: readonly string[]): string {
  return parts.join('\n\n');
}
