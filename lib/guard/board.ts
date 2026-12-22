// Kaneo is reached only through temper-board, and only for the card's own project.
import { deny } from './deny.ts';
import type { Env } from './paths.ts';

// Verbs about the workspace or about projects other than the card's own, `go`, which starts an Initiative, and the
// column and bot-role changes setup makes as the user: a card session needs none.
const BOARD_NOT_FOR_CARDS = new Set(['workspaces', 'projects', 'project-create', 'project-link', 'project-rename',
  'projects-linked', 'project-find-grilling', 'go', 'column-delete-todo', 'columns-ensure',
  'columns-check', 'columns-fix', 'bot-role']);
// An allow list, so a verb added to temper-board later stays closed to a read-only session.
const BOARD_READ_VERBS = new Set(['card-get', 'card-comments', 'cards']);
const KANEO_API = /\/api\/(task|project|column|comment|label|workspace|task-relation|activity|search|time-entry)\b/;
export const HTTP_CLIENTS = new Set(['curl', 'wget', 'http', 'https', 'xh']);

// The env file keeps the token in __temper_kaneo_token.
export function checkTokenWords(words: string[]) {
  if (words.some((w) => /temper_kaneo_token/i.test(w))) deny('the Kaneo token is only for temper-board');
}

export function checkBoard(args: string[], env: Env) {
  if (env.boardAccess === 'read' && !BOARD_READ_VERBS.has(args[0])) {
    deny('Only temper changes the board. You can read cards, but not move, label or comment on them. '
      + 'Put what you want to say in your handoff.');
  }
  if (BOARD_NOT_FOR_CARDS.has(args[0])) deny(`temper-board ${args[0]} is not for a card session`);
  if (args.some((a) => a === '--workspace' || a.startsWith('--workspace='))) {
    deny('temper-board --workspace is not for a card session');
  }
  for (let i = 0; i < args.length; i++) {
    const id = args[i] === '--project' ? args[i + 1] : args[i].startsWith('--project=') ? args[i].slice(10) : undefined;
    if (id !== undefined && id !== env.projectId) deny(`temper-board is limited to project ${env.projectId}`);
  }
}

// Safety Net's rulebook can't see this: its any_args match whole words, never part of a URL.
export function checkHttp(args: string[], env: Env) {
  for (const a of args) {
    const urlish = /^[a-z]+:\/\/|^[\w.-]+(:\d+)?\//i.test(a);
    if ((env.kaneoUrl && a.includes(env.kaneoUrl)) || (urlish && KANEO_API.test(a))) {
      deny('Kaneo is reached only through temper-board');
    }
  }
}
