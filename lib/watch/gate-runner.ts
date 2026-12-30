import { GATES_COMMAND, type GateRunner } from '../scratch-gates.ts';
import type { Options } from './types.ts';

type ForCard = Pick<GateRunner, 'card' | 'host' | 'signal'>;

export function gateRunner(o: Options, { card, host, signal }: ForCard): GateRunner {
  return {
    card,
    host,
    signal,
    landDir: o.paths.land,
    env: o.env,
    gatesCommand: GATES_COMMAND,
    killGraceMs: o.limits.killGraceMs,
    secrets: o.secrets,
    say: (line) => o.post(`${card.ticket} ${line}`),
  };
}
