import { createClient } from '../kaneo.ts';
import { appendEvent, redact } from '../events.ts';
import * as board from '../board.ts';
import * as layout from '../board-layout.ts';
import { UsageError, exitWith, parseFlags } from '../cli.ts';
import { botEmailProblem, kaneoCredentials, readBotEmail } from '../keyfile.ts';
import { checkTree } from '../tree-check.ts';

let token: string | undefined;

function parseArgs(argv: string[]) {
  const [verb, ...rest] = argv;
  const flags = parseFlags(rest) as Record<string, string | undefined>;
  // Each verb reads its own fields from the --json object.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let args: Record<string, any> = {};
  if (flags.json !== undefined) {
    try { args = JSON.parse(flags.json); } catch { throw new UsageError('--json is not valid JSON'); }
  }
  return { verb, project: flags.project, workspace: flags.workspace, args };
}

async function main() {
  const { verb, project, workspace, args } = parseArgs(process.argv.slice(2));
  if (!verb) throw new UsageError('missing verb');
  const { url, key } = kaneoCredentials({ env: process.env });
  token = key;
  const need = (value: string | undefined, flag: string) => {
    if (value === undefined) throw new UsageError(`${verb} needs --${flag}`);
    return value;
  };
  const client = createClient({ url: url.replace(/\/+$/, ''), token });
  const log = (line: string) => appendEvent(line, { secrets: [token as string] });
  // A project names its own workspace: --project without --workspace (a resume) uses the project's.
  const workspaceOf = async () => workspace
    ?? (project ? (await client.request('GET', `/project/${project}`)).workspaceId : need(workspace, 'workspace'));
  const boardFor = () => board.createBoard({
    client, projectId: need(project, 'project'), workspaceId: workspace, events: log,
  });

  const botEmail = (): string | null => {
    const email = args.bot ?? readBotEmail();
    const problem = email && botEmailProblem(email);
    if (problem) throw new UsageError(problem);
    return email;
  };
  const withBot = () => ({ ...args, bot: botEmail() });

  const verbs: Record<string, () => unknown> = {
    workspaces: () => board.listWorkspaces(client),
    projects: async () => board.listProjects(client, await workspaceOf(), args),
    'project-link': () => board.linkProject(client, need(project, 'project'), { workspaceId: workspace, ...withBot() }),
    'project-create': () => board.createProject(client, { workspaceId: need(workspace, 'workspace'), ...withBot() } as Parameters<typeof board.createProject>[1]),
    'project-rename': () => board.renameProject(client, need(project, 'project'), args.name),
    'projects-linked': () => board.listLinkedProjects(client),
    'bot-role': async () => {
      const email = botEmail();
      if (!email) throw new UsageError('bot-role needs a bot= line in ~/.config/temper/kaneo');
      return board.setBotRole(client, await workspaceOf(), email);
    },
    'project-find-grilling': async () => board.findGrilling(client, await workspaceOf()),
    'columns-ensure': () => boardFor().ensureColumns(),
    'columns-check': async () => layout.checkBoards(client, need(workspace, 'workspace')),
    'columns-fix': async () => {
      const ids = args.projects;
      if (!Array.isArray(ids) || !ids.length || !ids.every((id) => typeof id === 'string')) {
        throw new UsageError('columns-fix needs --json \'{"projects":["<id>"]}\'');
      }
      return layout.fixBoards(client, need(workspace, 'workspace'), ids);
    },
    'column-delete-todo': () => boardFor().deleteTodo(),
    'card-create': () => boardFor().createCard(args as Parameters<ReturnType<typeof board.createBoard>['createCard']>[0]),
    'card-get': () => boardFor().getCard(args.ref),
    'card-update': () => boardFor().updateCard(args.ref, args),
    'card-move': () => boardFor().moveCard(args.ref, args.column, args.note),
    'card-comment': async () => { await boardFor().comment(args.ref, args.markdown); },
    'card-comments': () => boardFor().comments(args.ref),
    'card-label': () => boardFor().label(args.ref, args.name),
    'card-unlabel': () => boardFor().unlabel(args.ref, args.name),
    'card-link': () => boardFor().link(args.source, args.target, args.type),
    cards: () => boardFor().listCards(),
    next: () => boardFor().nextCard(),
    'tree-check': async () => {
      const initiative = await boardFor().getCard(args.initiative);
      if (initiative.type !== 'initiative') throw new Error(`${initiative.ticket} is not an Initiative`);
      return checkTree(await boardFor().listCards(), initiative);
    },
    go: () => boardFor().go(args.initiative),
  };
  if (!verbs[verb]) throw new UsageError(`unknown verb ${verb}`);
  const result = await verbs[verb]();
  process.stdout.write(`${JSON.stringify(result ?? null)}\n`);
}

main().catch((err) => exitWith('temper-board', err, (m: string) => redact(m, [token as string])));
