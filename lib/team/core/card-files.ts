import type { Role } from './types.ts';

type CardFile = 'design' | 'plan' | 'research';

const NAMES: Record<CardFile, string> = { design: 'the design', plan: 'the plan', research: 'the research notes' };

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

const WRITES: Partial<Record<Role, CardFile>> = { researcher: 'research', architect: 'design', 'tech-lead': 'plan' };

export function scratchDir(slug: string): string {
  return `.scratch/${slug}/`;
}

export function designPath(slug: string): string {
  return `${scratchDir(slug)}design.md`;
}

export function planPath(slug: string): string {
  return `${scratchDir(slug)}plan.md`;
}

function researchNotesDir(slug: string): string {
  return `${scratchDir(slug)}research/`;
}

export function researchNotePath(slug: string, topic: string): string {
  return `${researchNotesDir(slug)}${topic}.md`;
}

const READ_PATHS: Record<CardFile, (slug: string) => string> = {
  design: designPath,
  plan: planPath,
  research: researchNotesDir,
};

const WRITE_PATHS: Record<CardFile, (slug: string) => string> = {
  ...READ_PATHS,
  research: (slug) => researchNotePath(slug, '<topic>'),
};

export function cardFilesSection(role: Role, slug: string): string {
  const written = WRITES[role];
  const reads = READS[role].map((file) => `${NAMES[file]} at \`${READ_PATHS[file](slug)}\``);
  const sentences = written === undefined ? [] : [`Write ${NAMES[written]} at \`${WRITE_PATHS[written](slug)}\`.`];
  if (reads.length > 0) sentences.push(`Find ${reads.join(' and ')}.`);
  return sentences.join(' ');
}
