import type { Card } from '../board.ts';
import type { GitHost } from '../githost/github.ts';
import { askMain } from '../main-gates.ts';
import { GATES_COMMAND } from '../scratch-gates.ts';
import type { Options } from '../watch/types.ts';
import type { MainAnswer } from './core/decisions/main-gates.ts';

export type MainQuestion = { poll(): 'running' | MainAnswer; stop(): Promise<void>; running(): boolean };
type Asked = { card: Card; host: GitHost; main: string; failed: readonly string[] };
type State =
  | { kind: 'not-asked' }
  | { kind: 'running' }
  | { kind: 'answered'; answer: MainAnswer }
  | { kind: 'failed'; err: unknown };

// The gates can run for long on main, so each poll only looks whether they have ended. The first one starts them, and
// so does the one after a poll that threw.
export function questionToMain(o: Options, { card, host, main, failed }: Asked): MainQuestion {
  const stopping = new AbortController();
  let state: State = { kind: 'not-asked' };
  let settled: Promise<void> = Promise.resolve();

  function ask(): void {
    state = { kind: 'running' };
    const runner = {
      card,
      host,
      landDir: o.paths.land,
      env: o.env,
      signal: stopping.signal,
      gatesCommand: GATES_COMMAND,
      killGraceMs: o.limits.killGraceMs,
      secrets: o.secrets,
      say: (line: string) => o.post(`${card.ticket} ${line}`),
    };
    settled = askMain(runner, main, failed).then(
      (answer) => {
        state = { kind: 'answered', answer };
      },
      (err: unknown) => {
        state = { kind: 'failed', err };
      },
    );
  }

  return {
    poll() {
      if (state.kind === 'not-asked') ask();
      if (state.kind === 'answered') return state.answer;
      if (state.kind !== 'failed') return 'running';
      const { err } = state;
      state = { kind: 'not-asked' };
      throw err;
    },
    async stop() {
      stopping.abort();
      await settled;
    },
    running: () => state.kind === 'running',
  };
}
