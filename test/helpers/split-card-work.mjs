import { planPath } from '../../lib/team/core/card-files.ts';
import { commit, planOf, report, TWO_TASKS, workOnTwoTasks, writeFile } from './build-rig.mjs';
import { session } from './fix-sessions.mjs';
import { SLUG } from './full-memory.mjs';

const SPLIT_CARD = 1;
export const PLANS_PIECE = 7;
export const LAST = '- 3 points — Import from CSV — C2';
const [FIRST] = TWO_TASKS;

// A session of the Tech lead that commits a plan of these tasks, and then reports.
export const plans = (tasks, ...reported) =>
  session(writeFile(planPath(SLUG), planOf(...tasks)), commit(planPath(SLUG)), report(...reported));
export const splits = (...edits) => plans([FIRST], SPLIT_CARD, ...edits);
export const plansSecond = (...edits) => plans(TWO_TASKS, PLANS_PIECE, ...edits);
export const TWO_PIECES = { ...workOnTwoTasks(), 'tech-lead card': [splits(), plansSecond()] };
