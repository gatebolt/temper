// What brings a stopped card on: the user's answer or a move to Ready, only that move, a move of a sub-ticket, or nothing.
export type WayOn = 'answer' | 'ready' | 'sub-ticket' | 'none';

export const WAY_ON = {
  question: 'answer',
  stuck: 'answer',
  refusedAtLast: 'answer',
  fixFailedAfterDecision: 'answer',
  tooManyPoints: 'answer',
  memoryFull: 'answer',
  died: 'ready',
  brokeOffAtLast: 'ready',
  brokenTool: 'ready',
  toPutRight: 'ready',
  redOnBase: 'ready',
  branchGone: 'ready',
  othersPushed: 'ready',
  pullRequest: 'ready',
  subTicket: 'sub-ticket',
  notBuildable: 'none',
  notStarted: 'none',
  folderTaken: 'none',
  placeLost: 'none',
  wrongTree: 'none',
} as const satisfies Record<string, WayOn>;

export type Stop = keyof typeof WAY_ON;
