import { askBase } from '../base-gates.ts';
import type { Card } from '../board.ts';
import type { GitHost } from '../githost/github.ts';
import { gateRunner } from '../watch/gate-runner.ts';
import type { Options } from '../watch/types.ts';
import type { BaseAnswer } from './core/decisions/base-gates.ts';

export type BaseQuestion = {
  poll(): 'running' | BaseAnswer;
  isAtTheGates(): boolean;
  stop(): Promise<void>;
  running(): boolean;
};
type Asked = { card: Card; host: GitHost; base: string; failed: readonly string[] };
type State =
  | { kind: 'not-asked' }
  | { kind: 'running'; isAtTheGates: boolean }
  | { kind: 'answered'; answer: BaseAnswer }
  | { kind: 'failed'; err: unknown };

// The gates can run for long on the base, so each poll only looks whether they have ended. The first one starts them,
// and so does the one after a poll that threw.
export function questionToBase(o: Options, { card, host, base, failed }: Asked): BaseQuestion {
  const stopping = new AbortController();
  let state: State = { kind: 'not-asked' };
  let settled: Promise<void> = Promise.resolve();

  function ask(): void {
    state = { kind: 'running', isAtTheGates: false };
    const runner = gateRunner(o, { card, host, signal: stopping.signal });
    const beforeTheyRun = () => {
      state = { kind: 'running', isAtTheGates: true };
    };
    settled = askBase(runner, base, failed, beforeTheyRun).then(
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
    isAtTheGates: () => state.kind === 'running' && state.isAtTheGates,
    async stop() {
      stopping.abort();
      await settled;
    },
    running: () => state.kind === 'running',
  };
}
