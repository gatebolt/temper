import type { Readable, Writable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';

// Without control characters, which could drive the terminal. Tabs and newlines stay.
export const plain = (text: string) => text.replace(/(?![\n\t])\p{Cc}/gu, '');

// Each question is followed by a space; answers come back without the spaces round them. From the first question until
// close(), what is typed outside a question is neither shown nor kept, and Ctrl-C still acts.
export interface Terminal {
  isTTY: boolean;
  ask(question: string): Promise<string>;
  // Only y or yes is Yes.
  confirm(question: string): Promise<boolean>;
  // Never empty, as it asks again, but with `orNone`.
  secret(question: string, options?: { orNone?: boolean }): Promise<string>;
  // Gives the terminal back as it was. Safe to call twice, and without a question asked.
  close(): void;
}

export class NoTerminal extends Error {
  constructor() {
    super('this needs an answer, so run it in a terminal');
    this.name = 'NoTerminal';
  }
}

export class Cancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'Cancelled';
  }
}

type Input = Readable & { isTTY?: boolean; setRawMode?: (on: boolean) => unknown };
type Output = Writable & { isTTY?: boolean };

const ESC = '\u001b';
const BEL = '\u0007';
const CTRL_C = '\u0003';
const CTRL_D = '\u0004';
const CTRL_U = '\u0015';
// One key at a time: an escape sequence (or the start of one, still arriving), or one character. The sequences are the
// Linux console's function keys, the terminal's replies about itself, the other function keys, and Alt-O's.
const KEY = new RegExp(
  `${ESC}(?:\\[\\[.?|\\][^${BEL}${ESC}\\r\\n]*(?:${BEL}|${ESC}\\\\)?|\\[[0-?]*[ -/]*[@-~]?|O.?)?|[^]`,
  'gu',
);
const PASTE_START = `${ESC}[200~`;
const PASTE_END = `${ESC}[201~`;
const PASTE_MODE_ON = `${ESC}[?2004h`;
const PASTE_MODE_OFF = `${ESC}[?2004l`;

// What the keys typed so far spell, and whether that is the answer.
function typed(keys: string): { value: string; done: boolean } {
  let value = '';
  let pasting = false;
  let pastedLine = false;
  for (const [key] of keys.matchAll(KEY)) {
    if (key === CTRL_D) throw new Cancelled();
    if (key === PASTE_START) pasting = true;
    else if (key === PASTE_END) {
      if (pastedLine) return { value, done: true };
      pasting = false;
    } else if (key === '\r' || key === '\n') {
      if (!pasting) return { value, done: true };
      // The answer is the paste's first line; the rest of the paste is read and dropped.
      pastedLine = value.trim() !== '';
    } else if (pastedLine) continue;
    else if (key === '\u007f' || key === '\b') value = [...value].slice(0, -1).join('');
    else if (key === CTRL_U) value = '';
    else if (!/^\p{Cc}/u.test(key)) value += key;
  }
  return { value, done: false };
}

// What turns the typed text on the screen from one value into another.
function redraw(from: string, to: string) {
  const [before, after] = [[...from], [...to]];
  let same = 0;
  while (same < before.length && before[same] === after[same]) same += 1;
  return '\b \b'.repeat(before.length - same) + after.slice(same).join('');
}

// `interrupt` is told of each Ctrl-C, since raw mode sends no signal. `quietMs` is a test seam.
export function createTerminal({
  input,
  output,
  signal,
  interrupt,
  quietMs = 100,
}: {
  input: Input;
  output: Output;
  signal: AbortSignal;
  interrupt: () => void;
  quietMs?: number;
}): Terminal {
  const isTTY = Boolean(input.isTTY && output.isTTY && input.setRawMode);
  const decoder = new StringDecoder('utf8');
  let isOpen = false;
  let isWatched = false;
  let pasteMode = false;
  // Why nothing can be asked any more.
  let gone: Error | null = null;
  // The question being asked. Without one, what is typed is dropped.
  let current: { keys: (text: string) => void; fail: (err: Error) => void } | null = null;

  const read = (chunk: Buffer) => {
    const text = decoder.write(chunk);
    if (text.includes(CTRL_C)) interrupt();
    else current?.keys(text);
  };

  const setPasteMode = (on: boolean) => {
    if (on !== pasteMode) output.write(on ? PASTE_MODE_ON : PASTE_MODE_OFF);
    pasteMode = on;
  };

  const lose = (err: Error) => {
    gone ??= err;
    current?.fail(gone);
    close();
  };

  function open() {
    if (isOpen) return;
    isOpen = true;
    if (!isWatched) {
      isWatched = true;
      input.on('error', lose);
      for (const event of ['end', 'close']) input.on(event, () => lose(new Cancelled()));
    }
    input.setRawMode!(true);
    input.on('data', read);
    input.resume();
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    input.off('data', read);
    setPasteMode(false);
    try {
      input.setRawMode!(false);
    } catch {
      /* the terminal itself is gone */
    }
    input.pause();
  }

  async function question(text: string, { hidden }: { hidden: boolean }) {
    if (!isTTY) throw new NoTerminal();
    if (gone) throw gone;
    if (signal.aborted) throw new Cancelled();
    let asked = false;
    let quiet: NodeJS.Timeout | undefined;
    let cancel = () => {};
    try {
      return await new Promise<string>((resolve, reject) => {
        cancel = () => reject(new Cancelled());
        signal.addEventListener('abort', cancel);
        let keys = '';
        let shown = '';
        current = {
          fail: reject,
          keys: (more) => {
            if (!asked) {
              quiet?.refresh();
              return;
            }
            keys += more;
            try {
              const { value, done } = typed(keys);
              if (!hidden) output.write(redraw(shown, value));
              shown = value;
              if (!done) return;
              current = null;
              resolve(value.trim());
            } catch (err) {
              reject(err);
            }
          },
        };
        open();
        // What was typed or pasted before the question is dropped: it was meant for something else. Node can't empty
        // the terminal's buffer, so the question waits until nothing more arrives.
        quiet = setTimeout(() => {
          asked = true;
          setPasteMode(true);
          output.write(`${plain(text)} `);
        }, quietMs);
      });
    } finally {
      current = null;
      clearTimeout(quiet);
      signal.removeEventListener('abort', cancel);
      setPasteMode(false);
      if (asked) output.write('\n');
    }
  }

  return {
    isTTY,
    ask: (text) => question(text, { hidden: false }),
    confirm: async (text) => /^y(es)?$/i.test(await question(`${text} [y/N]`, { hidden: false })),
    async secret(text, { orNone = false } = {}) {
      for (;;) {
        const answer = await question(`${text} (hidden)`, { hidden: true });
        if (answer || orNone) return answer;
      }
    },
    close,
  };
}
