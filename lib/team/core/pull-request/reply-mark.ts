// `seen`: a team has read them, and has yet to answer. `made`: they are a ticket of their own now.
export type Moment = 'read' | 'seen' | 'made' | `changed-${string}` | 'ready' | `stopped-${number}`;
// `unclear` has those of `ids` that the Tech lead asked about, and is empty in every mark but `read`.
export type ReplyMark = { moment: Moment; ids: readonly string[]; unclear: readonly string[] };
export type PrReply = { mark: string; text: string }; // `text` ends with `mark`

export const TEMPER_SPEAKS = '🔧 temper:';
const QUOTE = '>';
const ASKED = '?';
const WHOLE_MARK =
  /^<!-- temper:pr-reply (read|seen|made|changed-\w+|ready|stopped-\d+)((?: (?:comment|review|line)-\d+\??)+) -->$/;
const LINE_END = /\r\n|\r|\n/;

export function markText({ moment, ids, unclear }: ReplyMark): string {
  const named = ids.map((id) => (unclear.includes(id) ? `${id}${ASKED}` : id));
  return `<!-- temper:pr-reply ${[moment, ...named].join(' ')} -->`;
}

export function markIn(text: string): ReplyMark | null {
  const lastLine = text.trimEnd().split(LINE_END).at(-1) ?? '';
  const [, moment, named] = WHOLE_MARK.exec(lastLine) ?? [];
  if (moment === undefined) return null;
  const written = named.trim().split(' ');
  return {
    moment: moment as Moment,
    ids: written.map(withoutAsked),
    unclear: written.filter((id) => id.endsWith(ASKED)).map(withoutAsked),
  };
}

function withoutAsked(id: string): string {
  return id.replace(ASKED, '');
}

// The user's account posts temper's replies too, so the author doesn't tell them apart.
export function isByTemper(text: string): boolean {
  return text.startsWith(TEMPER_SPEAKS) || (text.startsWith(QUOTE) && markIn(text) !== null);
}
