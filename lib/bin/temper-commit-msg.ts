// git's commit-msg hook for a card session: conventional title scoped to the card, plus trailers.
import { readFileSync, writeFileSync } from 'node:fs';
import { scopeTitle, withoutClaudeCoAuthor, withTrailers } from '../conventional.ts';

const card = process.env.TEMPER_CARD;
const file = process.argv[2];
if (!card || !file) process.exit(0);

const message = readFileSync(file, 'utf8');
// The titles rebase --autosquash needs stay as they are.
if (/^(fixup|squash|amend)! /.test(message)) process.exit(0);
const [title, ...body] = withoutClaudeCoAuthor(message).split('\n');
const scoped: ReturnType<typeof scopeTitle> = /^Merge /.test(title) ? { ok: true, title } : scopeTitle(title, card);
if (!scoped.ok) {
  process.stderr.write(`temper: ${scoped.reason}\n`);
  process.exit(1);
}
const sessions = process.env.TEMPER_SESSION_ID ? [process.env.TEMPER_SESSION_ID] : [];
writeFileSync(file, withTrailers([scoped.title, ...body].join('\n'), { card, sessions }));
