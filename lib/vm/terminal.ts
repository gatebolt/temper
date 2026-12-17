import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';

// Each question is followed by a space; answers come back without the spaces round them.
export interface Terminal {
  isTTY: boolean;
  ask(question: string): Promise<string>;
  // Only y or yes is Yes.
  confirm(question: string): Promise<boolean>;
  secret(question: string): Promise<string>;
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
// One key at a time: an escape sequence (or the start of one, still arriving), or one character.
const KEY = new RegExp(`${ESC}(?:\\[[0-9;?]*[@-~]?|O.?)?|[^]`, 'gu');
const PASTE_START = `${ESC}[200~`;
const PASTE_END = `${ESC}[201~`;

// What the keys typed so far spell: null while the answer isn't finished.
function typed(keys: string): string | null {
  let value = '';
  let pasting = false;
  let pastedLine = false;
  for (const [key] of keys.matchAll(KEY)) {
    if (key === '\u0003' || key === '\u0004') throw new Cancelled();
    if (key === PASTE_START) pasting = true;
    else if (key === PASTE_END) {
      if (pastedLine) return value.trim();
      pasting = false;
    } else if (key === '\r' || key === '\n') {
      if (!pasting) return value.trim();
      // The rest of the paste is read and dropped, or it would answer the next question.
      pastedLine = value.trim() !== '';
    } else if (pastedLine) continue;
    else if (key === '\u007f' || key === '\b') value = [...value].slice(0, -1).join('');
    else if (key === '\u0015') value = '';
    else if (key >= ' ') value += key;
  }
  return null;
}

export function createTerminal({
  input,
  output,
  signal,
}: {
  input: Input;
  output: Output;
  signal: AbortSignal;
}): Terminal {
  const isTTY = Boolean(input.isTTY && output.isTTY);

  // Runs one question until it settles, is cancelled, or the terminal fails or goes away.
  async function prompt(start: (answer: (text: string) => void, fail: (err: Error) => void) => () => void) {
    if (signal.aborted) throw new Cancelled();
    let stop = () => {};
    let cancel = () => {};
    let fail: (err: Error) => void = () => {};
    try {
      return await new Promise<string>((resolve, reject) => {
        fail = reject;
        cancel = () => reject(new Cancelled());
        signal.addEventListener('abort', cancel);
        input.on('error', fail);
        input.on('end', cancel);
        stop = start(resolve, reject);
      });
    } finally {
      signal.removeEventListener('abort', cancel);
      input.off('error', fail);
      input.off('end', cancel);
      stop();
    }
  }

  async function ask(question: string) {
    if (!isTTY) throw new NoTerminal();
    let answered = false;
    try {
      return await prompt((answer, fail) => {
        const lines = createInterface({ input, output, terminal: true, historySize: 0 });
        lines.on('SIGINT', () => fail(new Cancelled()));
        // Ctrl-D. After an answer this changes nothing.
        lines.on('close', () => fail(new Cancelled()));
        lines.question(`${question} `, (text) => {
          answered = true;
          answer(text.trim());
          // Now, not once the answer is taken up: the rest of a paste, maybe a secret, would still be shown.
          lines.close();
        });
        return () => lines.close();
      });
    } finally {
      if (!answered) output.write('\n');
    }
  }

  async function secret(question: string) {
    if (!isTTY || !input.setRawMode) throw new NoTerminal();
    try {
      input.setRawMode(true);
      output.write(`${question} (hidden) `);
      return await prompt((answer, fail) => {
        const decoder = new StringDecoder('utf8');
        let keys = '';
        const read = (chunk: Buffer) => {
          keys += decoder.write(chunk);
          try {
            const value = typed(keys);
            if (value !== null) answer(value);
          } catch (err) {
            fail(err as Error);
          }
        };
        input.on('data', read);
        // A question before this one left it paused, and then a listener alone doesn't start it.
        input.resume();
        return () => {
          input.off('data', read);
          input.pause();
        };
      });
    } finally {
      input.setRawMode(false);
      output.write('\n');
    }
  }

  return {
    isTTY,
    ask,
    confirm: async (question) => /^y(es)?$/i.test(await ask(`${question} [y/N]`)),
    secret,
  };
}
