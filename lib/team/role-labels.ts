import type { Board, Card } from '../board.ts';
import type { CycleOptions } from '../watch/types.ts';
import { ROLE_LABEL } from '../workflow.ts';
import type { CardTickets } from './card-tickets.ts';
import type { Role } from './core/types.ts';
import { failureForTheWatcher } from './failures.ts';
import { reasonOf } from './session-result.ts';

export type RoleLabels = {
  // `subTicket`: whose label it is. Null: the card's own.
  showRole(role: Role, subTicket: string | null): Promise<void>;
  hideRole(): Promise<void>;
};

// Shows who is at work, on the card or on one of its sub-tickets.
export function roleLabels(
  options: CycleOptions,
  board: Board,
  card: Card,
  { idOf }: Pick<CardTickets, 'idOf'>,
): RoleLabels {
  const onCard = new Set<string>();
  const onSubTickets = new Map<string, { subTicket: string; id: string; label: string }>();
  let shown: { role: Role; subTicket: string | null } | null = null;

  async function showOnSubTicket(subTicket: string, label: string): Promise<void> {
    const id = await idOf(subTicket);
    if (id === null) return;
    onSubTickets.set(`${id} ${label}`, { subTicket, id, label });
    await board.label(id, label);
  }

  // No work waits for the label of a sub-ticket, which the user can delete too. Gives whether it is right.
  async function noteIfItFails(subTicket: string, label: string, work: () => Promise<void>): Promise<boolean> {
    try {
      await work();
      return true;
    } catch (err) {
      const reason = reasonOf(err, options);
      options.noteOnce(`${card.ticket} watch: note — the label ${label} on ${subTicket} is not right: ${reason}`);
      return false;
    }
  }

  async function takeOffSubTickets(): Promise<void> {
    for (const [key, { subTicket, id, label }] of onSubTickets) {
      if (await noteIfItFails(subTicket, label, () => board.unlabel(id, label))) onSubTickets.delete(key);
    }
  }

  return {
    async showRole(role, subTicket) {
      if (shown?.role === role && shown.subTicket === subTicket) return;
      const label = `${ROLE_LABEL}${role}`;
      if (subTicket !== null) {
        if (await noteIfItFails(subTicket, label, () => showOnSubTicket(subTicket, label))) shown = { role, subTicket };
        return;
      }
      // The details of a role can go from its sub-ticket to the card while it works.
      await takeOffSubTickets();
      // Before the label is made, as Kaneo may make it without an answer.
      onCard.add(label);
      await board.label(card.id, label);
      shown = { role, subTicket };
    },
    async hideRole() {
      shown = null;
      for (const label of onCard) if (await tryToUnlabel(options, board, card, label)) onCard.delete(label);
      await takeOffSubTickets();
    },
  };
}

// Kaneo refusing it for good is a note. Gives whether the label is off.
export async function tryToUnlabel(options: CycleOptions, board: Board, card: Card, label: string): Promise<boolean> {
  try {
    await board.unlabel(card.id, label);
    return true;
  } catch (err) {
    if (failureForTheWatcher(err) !== null) throw err;
    options.noteOnce(`${card.ticket} watch: note — the label ${label} is still on the card: ${reasonOf(err, options)}`);
    return false;
  }
}
