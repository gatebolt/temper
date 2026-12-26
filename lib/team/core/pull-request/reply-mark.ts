export type Moment = 'read' | `changed-${string}` | 'ready' | `stopped-${number}` | 'restarted';
export type ReplyMark = { moment: Moment; ids: readonly string[] };
export type PrReply = { mark: string; text: string }; // `text` ends with `mark`

export const TEMPER_SPEAKS = '🔧 temper:';
const QUOTE = '>';
const WHOLE_MARK =
  /^<!-- temper:pr-reply (read|changed-\w+|ready|stopped-\d+|restarted)((?: (?:comment|review|line)-\d+)+) -->$/;
const LINE_END = /\r\n|\r|\n/;

export function markText({ moment, ids }: ReplyMark): string {
  return `<!-- temper:pr-reply ${[moment, ...ids].join(' ')} -->`;
}

export function markIn(text: string): ReplyMark | null {
  const lastLine = text.trimEnd().split(LINE_END).at(-1) ?? '';
  const [, moment, ids] = WHOLE_MARK.exec(lastLine) ?? [];
  return moment === undefined ? null : { moment: moment as Moment, ids: ids.trim().split(' ') };
}

// The user's account posts temper's replies too, so the author doesn't tell them apart.
export function isByTemper(text: string): boolean {
  return text.startsWith(TEMPER_SPEAKS) || (text.startsWith(QUOTE) && markIn(text) !== null);
}
