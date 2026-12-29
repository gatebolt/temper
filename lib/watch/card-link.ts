import { asPlainText } from '../team/core/markdown.ts';

export type LinkedCard = { id: string; ticket: string; title: string };
type BoardAddress = { url: string; workspaceId: string; projectId: string };

const LONGEST_TITLE = 200;

// The address is the route of the board's own page. Without all of it, the card has no link.
export function cardLink({ id, ticket, title }: LinkedCard, { url, workspaceId, projectId }: BoardAddress): string {
  const name = `${ticket}: ${asPlainText(shortened(title))}`;
  if (!url || !workspaceId) return name;
  return `[${name}](${url}/dashboard/workspace/${workspaceId}/project/${projectId}/task/${id})`;
}

function shortened(title: string): string {
  const characters = [...title];
  return characters.length <= LONGEST_TITLE ? title : `${characters.slice(0, LONGEST_TITLE).join('')}…`;
}
