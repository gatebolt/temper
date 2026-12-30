import type { GitHost } from '../githost/github.ts';
import { gateCommands, gatesValue, installValue, NAMES_NO_COMMAND } from '../temper-md.ts';
import { committedFile } from './card-branch.ts';
import type { Refusal } from './core/types.ts';

export type RepoSettings = { install: string | null; gates: string[] };

const TEMPER_MD = '.claude/temper.md';
const QA_FILE = '.claude/skills/qa/SKILL.md';

export function readRepoSettings(
  host: GitHost,
  main: string,
  { needsQa }: { needsQa: boolean },
): RepoSettings | Refusal {
  const fileOnGithub = (file: string) => committedFile(host.mirror, `refs/remotes/origin/${main}`, file);
  const refuse = (missing: string): Refusal => ({ refused: `${host.repo} has no ${missing} on ${main}` });

  const temperMd = fileOnGithub(TEMPER_MD);
  if (temperMd === null) return refuse(TEMPER_MD);
  const install = installValue(temperMd);
  if (!install) return refuse(`"- Install:" line in ${TEMPER_MD}`);
  const gates = gatesValue(temperMd);
  if (gates === null) return refuse(`"- Gates:" line in ${TEMPER_MD}`);
  const commands = gateCommands(gates);
  if (commands === null) {
    return { refused: `${host.repo}: the "- Gates:" line in ${TEMPER_MD} on ${main} ${NAMES_NO_COMMAND}` };
  }
  if (needsQa && fileOnGithub(QA_FILE) === null) return refuse(QA_FILE);
  return { install: install === 'none' ? null : install, gates: commands };
}
