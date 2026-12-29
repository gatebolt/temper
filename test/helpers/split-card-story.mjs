import { count } from './watch-setup.mjs';

const namesIn = (text, before) => [...text.matchAll(new RegExp(`, ${before} (.*?):`, 'g'))].map(([, name]) => name);

// Whom temper told something, and who wrote back, on this ticket.
export const toldOn = (t, key) => namesIn(t.comment(key, 'NOTES'), 'to');
export const reportedOn = (t, key) => namesIn(t.comment(key, 'REPORTS'), 'from');
export const costOn = (t, key) => /\*\*Cost so far:\*\* (.*)$/m.exec(t.comment(key, 'STATUS'))[1];
export const hasRoleLabel = (t, key) => t.labelsNow(key).some((label) => label.startsWith('role:'));
export const timesInStatus = (t, key, text) => count(t.comment(key, 'STATUS'), text);
export const ENGINEER = 'the Engineer (task 1)';
export const ENGINEER_ENDED = 'KAN-2: The Engineer (task 1): ';
// What the parent's STATUS starts with.
export const subTicketsOn = (t) => t.comment('s', 'STATUS').split('\n**Now:**')[0].split('\n').filter((line) => line.startsWith('- KAN-'));
