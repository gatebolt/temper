import { handoffName } from './handoff-name.ts';
import type { HandoffName, Invocation, Role } from './types.ts';

type CardFile = 'design' | 'plan' | 'research';

// An answer may leave both as they are, and a piece that is too big gets no plan.
const WHERE_TO_WRITE: Record<CardFile, (path: string) => string> = {
  design: (path) => `When you write a design, write it at \`${path}\`.`,
  plan: (path) => `When you write a plan, write it at \`${path}\`.`,
  research: (path) => `Write the research notes at \`${path}\`.`,
};

// Only the plan is on every card that reads it: a bug needs no design, and few cards need research.
const WHERE_TO_FIND: Record<CardFile, (path: string) => string> = {
  design: (path) => `When the card has a design, it is at \`${path}\`.`,
  plan: (path) => `The plan is at \`${path}\`.`,
  research: (path) => `Research notes, if any, are in \`${path}\`.`,
};

const READS: Record<Role, readonly CardFile[]> = {
  researcher: [],
  architect: ['research'],
  'tech-lead': ['design', 'research'],
  engineer: ['design', 'plan'],
  reviewer: ['design', 'plan'],
  'tech-writer': ['design'],
  qa: [],
  check: ['design', 'plan'],
  investigator: [],
};

const READS_PROJECT_DESIGN: readonly Role[] = ['architect', 'tech-lead', 'check'];

const WRITES: Partial<Record<Role, CardFile>> = { researcher: 'research', architect: 'design', 'tech-lead': 'plan' };

export function scratchDir(slug: string): string {
  return `.scratch/${slug}/`;
}

export function notePathFor({ slug, ...name }: HandoffName & { slug: string }): string {
  return `${scratchDir(slug)}notes/${handoffName(name)}`;
}

export function handoffPathFor({ slug, ...name }: HandoffName & { slug: string }): string {
  return `${scratchDir(slug)}handoffs/${handoffName(name)}`;
}

export function designPath(slug: string): string {
  return `${scratchDir(slug)}design.md`;
}

// Its folder is named after the branch, as renaming the Initiative keeps that.
export function projectDesignPath(projectBranch: string): string {
  return designPath(projectBranch.slice(projectBranch.indexOf('/') + 1).toLowerCase());
}

export function planPath(slug: string): string {
  return `${scratchDir(slug)}plan.md`;
}

export function researchNotesDir(slug: string): string {
  return `${scratchDir(slug)}research/`;
}

export function sourceCopiesDir(slug: string): string {
  return `${researchNotesDir(slug)}sources/`;
}

export function screenshotsDir(slug: string): string {
  return `${scratchDir(slug)}qa/`;
}

// Where temper writes the tests of a QA card, for QA.
export function testsPath(slug: string): string {
  return `${scratchDir(slug)}tests.md`;
}

export function researchNotePath(slug: string, shortName: string): string {
  return `${researchNotesDir(slug)}${shortName}.md`;
}

const READ_PATHS: Record<CardFile, (slug: string) => string> = {
  design: designPath,
  plan: planPath,
  research: researchNotesDir,
};

const WRITE_PATHS: Record<CardFile, (slug: string) => string> = {
  ...READ_PATHS,
  research: (slug) => researchNotePath(slug, '<short-name>'),
};

type ToldOfFiles = Pick<Invocation, 'role' | 'slug' | 'docsOnly' | 'projectDesign'>;

export function cardFilesSection({ role, slug, docsOnly, projectDesign }: ToldOfFiles): string {
  const written = WRITES[role];
  const toRead = docsOnly ? [] : READS[role];
  const reads = toRead.map((file) => WHERE_TO_FIND[file](READ_PATHS[file](slug)));
  const writes = written === undefined ? [] : [WHERE_TO_WRITE[written](WRITE_PATHS[written](slug))];
  const isToldOfProject = projectDesign !== null && !docsOnly && READS_PROJECT_DESIGN.includes(role);
  const ofProject = isToldOfProject
    ? [`This card is part of a project. The project's design is at \`${projectDesign}\`.`]
    : [];
  return [...writes, ...reads, ...ofProject].join(' ');
}
