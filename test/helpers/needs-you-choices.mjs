// A choice as the card shows it, written out here and not taken from lib, so that a test notices a change of it.
export const choiceText = (name, want, steps, then) =>
  [`**${name}: ${want}**`, ...steps.map((step, at) => `${at + 1}. ${step}`), '', `Then: ${then}`].join('\n');

export const PUT_CAUSE_RIGHT = 'Put the cause right, if there is something to put right';
export const MOVE_TO_READY = 'Move the card to Ready';

export const goOnText = (who, first = [PUT_CAUSE_RIGHT]) =>
  choiceText('A (recommended)', 'Go on with the card', [...first, MOVE_TO_READY], `${who} goes on where it stopped.`);
