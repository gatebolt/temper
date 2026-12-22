import path from 'node:path';
import type { Card } from '../board.ts';
import { redact } from '../events.ts';
import { parseStreamLine } from '../relay.ts';
import { startSession } from '../session.ts';
import { sessionSpawn } from './session-environment.ts';
import type { Spawn } from './session-environment.ts';
import type { CardRun, CardState, Ctx, CycleOptions, Memo, Options } from './types.ts';
import { setCurrent } from './status.ts';
import { addFixRound } from './card-state.ts';

// The shapes skills/card's progress and fix lines use, relayed with the ticket.
const PROGRESS_LINE = /^[A-Z][A-Z0-9-]*-\d+ [a-z][\w-]*: .+ — /;
export const FIX_LINE = /^[A-Z][A-Z0-9-]*-\d+ [a-z][\w-]*: fixes — round\b/;

// A card session's settings, env, context and pid files are named by its ticket; the wrappers are shared.
const cardSettingsPath = (o: Options, ticket: string) => path.join(o.paths.cards, `${ticket}.settings.json`);
const cardPidFile = (o: Options, ticket: string) => path.join(o.paths.cards, `${ticket}.pid`);

export function onVm(
  o: CycleOptions,
  m: Memo,
  ctx: Ctx,
  card: Card,
  prompt: string,
  run: CardRun,
  keyFile: string,
): Spawn {
  return sessionSpawn(o, {
    prompt,
    ticket: card.ticket,
    sessionId: run.sessionId,
    projectId: ctx.projectId,
    clone: ctx.clone,
    cwd: ctx.clone,
    settingsFile: cardSettingsPath(o, card.ticket),
    safetyNetDir: m.safetyNet as string,
    sessionKeyFile: keyFile,
    boardAccess: 'write',
  });
}

export function startCard(o: CycleOptions, m: Memo, card: Card, run: CardRun, state: CardState, how: Spawn) {
  const session = startSession({
    ...how,
    pidFile: cardPidFile(o, card.ticket),
    stderrLog: path.join(o.paths.cards, `${card.ticket}.stderr.log`),
    secrets: o.secrets,
    killGraceMs: o.limits.killGraceMs,
    onLine: (text: string) => {
      const parsed = parseStreamLine(text, card.ticket);
      if (parsed.activity) run.lastProgress = o.now();
      for (const line of parsed.lines) {
        o.post(line);
        run.lastLine = redact(line, o.secrets());
        const checked = line.match(CHECK_VERDICT_LINE);
        if (checked) run.verdictLine = redact(checked[1], o.secrets());
        if (!PROGRESS_LINE.test(line)) continue;
        run.lastProgress = o.now();
        run.lastLineAt = run.lastProgress;
        run.quietPostedAt = null;
        if (FIX_LINE.test(line)) run.over ??= addFixRound(o, card, state);
        // A line that comes after the session was reaped must not bring `current` back.
        if (m.current?.ticket !== card.ticket) continue;
        setCurrent(o, m, { ...m.current, phase: line.split(' ')[1].replace(/:$/, '') });
      }
      if (parsed.usage) run.usage = parsed.usage;
      if (parsed.done) run.result = parsed.done;
      if (parsed.versions) run.versions = parsed.versions;
    },
  });
  run.started = o.now();
  run.lastProgress = run.started;
  run.lastLineAt = run.started;
  return session;
}

const CHECK_VERDICT_LINE = /\bcheck: verdict — (.*)$/;
