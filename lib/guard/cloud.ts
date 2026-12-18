// Whole-CLI denies: Safety Net's custom rules need a subcommand, so it can't refuse every call of a command.
import { deny } from './deny.ts';

const CLOUD_CLIS = new Set(['aws', 'gcloud', 'gsutil', 'az', 'kubectl', 'flyctl', 'fly', 'vercel', 'doctl', 'heroku']);
const CLOUD_SUBCOMMANDS: Record<string, string[]> = {
  terraform: ['apply', 'destroy', 'import'], tofu: ['apply', 'destroy', 'import'], netlify: ['deploy'],
  pulumi: ['up', 'destroy'],
};

export function checkCloud(program: string, args: string[]) {
  if (CLOUD_CLIS.has(program)) deny(`${program} is a cloud or deploy CLI`);
  const sub = CLOUD_SUBCOMMANDS[program] && args.find((a) => CLOUD_SUBCOMMANDS[program].includes(a));
  if (sub) deny(`${program} ${sub} deploys or changes infrastructure`);
}
