import { removeCardComposeProject } from '../docker-cleanup.ts';
import type { Ctx } from '../watch/types.ts';
import type { Build, PhaseOf } from './build.ts';
import { pushCommits, whatIsNotOnGithub } from './closing.ts';
import { keepLog } from './local-files.ts';
import { lookOfEndedRole } from './quiet-look.ts';
import { workerOf } from './round.ts';
import { deleteFilesOfLooks } from './saved-looks.ts';
import { accountFor } from './session-accounts.ts';
import { deleteLocalFiles } from './stopped-cards.ts';

// Nothing more can go on a card that was deleted.
export function finishDeletedCard(build: Build, ctx: Ctx): void {
  const { phase, o, card } = build;
  if (phase.kind === 'running') {
    keepLog(o, phase.round.order.invocation);
    accountForDeletedCard(build, ctx, phase);
    build.look = lookOfEndedRole(build, ctx, phase);
    deleteFilesOfLooks(build, build.look.unsaved);
  }
  const lastPush = pushCommits(build);
  build.phase = { kind: 'finished' };
  const said = [`deleted from the board; what its last role did is in ${o.paths.state}.`, whatIsNotOnGithub(lastPush)];
  o.post(`${card.ticket} watch: note — ${said.filter((text) => text !== null).join(' ')}`);
  deleteLocalFiles(build);
  build.steps.cardIs({ kind: 'deleted' });
}

function accountForDeletedCard({ o, m, card }: Build, ctx: Ctx, { round, session }: PhaseOf<'running'>): void {
  removeCardComposeProject(card.ticket, o.env);
  const ended = session.poll();
  if (ended.state === 'running') return;
  const { sessionId } = round.order.invocation;
  const outcome = `${workerOf(round)}: its card was deleted`;
  accountFor(o, card, { sessionId, repo: ctx.host.repo, temper: m.version, outcome, ended });
}
