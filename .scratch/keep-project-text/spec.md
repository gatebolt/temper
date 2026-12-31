# TEMPER-164: the Tech writer asks before replacing text written for the project

Label: ready-for-agent

## Problem Statement

The Tech writer stops a card and asks the user whenever an edit would change over 40% of a page. It asks even when the page is starter-template text that the card itself made wrong. The card then waits in Blocked for an answer that is plainly yes.

On ROW-46 a card waited 8 hours 51 minutes, overnight, for leave to rewrite a template README. The user's view: the question should not have been asked.

The size of the edit is the wrong test. What matters is whether the edit could destroy text that someone wrote for this project.

## Solution

Four rules, agreed with the user:

1. **Wrong text gets fixed.** When a card makes text wrong, the Tech writer fixes or removes that text without asking, whoever wrote it.
2. **Good text is safe.** When a large rewrite would replace text that was written for the project and is still right, the Tech writer asks the user first.
3. **In doubt, it asks.** When it can't tell who wrote the text, it asks the user before a large rewrite.
4. **The user is told.** After a large rewrite, the pull request and the ticket both name the page, why it was rewritten and what was kept.

All of this is about docs only: Markdown files, and files under the docs and examples folders. How temper changes code stays as it is.

## User Stories

1. As a temper user, I want template text that my card made wrong to be rewritten without a question, so that the card does not wait overnight for a plain yes.
2. As a temper user, I want text that I wrote and that is still right to be kept, so that a rewrite never destroys my work.
3. As a temper user, I want to be asked before a large rewrite would replace such text, so that I decide what happens to it.
4. As a temper user, I want the part of my own page that my card made wrong to be fixed without a question, so that the docs match the change I asked for.
5. As a temper user, I want the rest of that page left as it was, so that a small change stays small.
6. As a temper user with a page that mixes template text and my own section, I want the template text replaced and my section kept, so that I need not choose between them.
7. As a temper user whose git history does not show who wrote a page, I want to be asked before a large rewrite, so that temper never replaces my text on a guess.
8. As a temper user, I want a question about a page to say what would change and why, so that I can answer it without opening the repo.
9. As a temper user, I want a rewrite to follow my repo's own decisions, so that template advice against them (such as Vercel steps) is not carried over.
10. As a reviewer of a pull request, I want its text to name each page that was rewritten, so that I need not find it in the list of changed files.
11. As a reviewer, I want to read there why the page was rewritten and what was kept, so that I know what to check.
12. As a temper user reading the ticket, I want its STATUS to say the same, so that I know what happened without opening the pull request.
13. As a reviewer, I want nothing about rewrites when no page was rewritten, so that the note means something when it is there.
14. As a temper user with a docs-only card, I want it to change as much of a page as the card asks for, as it does today.
15. As a temper user with a docs-only card, I want a large rewrite named in the same way, so that the pull request reads alike for every card.
16. As a temper maintainer, I want one rule in the brief and no line that clashes with it, so that the Tech writer has one thing to follow.
17. As a temper maintainer, I want an eval that fails with the old rule, so that I know that the change does what it says.
18. As a temper maintainer, I want an eval in which the Tech writer must still ask, so that the new rule does not remove the protection.

## Implementation Decisions

**The Tech writer's brief**

- "Never rewrite a whole file", the 40% rule and the line that sends an edit of most of a page to the user are replaced by the four rules. No two lines may clash.
- The 40% goes. The point at which the Tech writer checks where text came from is an edit that would change "most of a page". Nothing measured the 40%, so no code measures this either.
- It finds out where text came from with `git log` and `git blame`. Lines from the commit that brought the template in are the template's. Lines added later are the project's. When the history is missing or does not tell the two apart, it asks.
- A rewrite follows the repo's own decisions, such as ADRs and architecture docs. It carries over no template advice that goes against them.
- Edits otherwise stay small, and change only what the diff made wrong or left out.

**The docs-only rule**

- It no longer names the 40%. Its meaning stays: the card asks for the change, so the Tech writer changes as much of a page as the criteria take. The new rules about asking must not make a docs-only card ask about a change that its criteria ask for.

**The Tech writer's report**

- It gets one new optional key, `rewritten`: a list with one item for each page of which most was changed. Each item gives the page, why it was rewritten, and what was kept. "Nothing" is a valid answer to what was kept.
- The report is refused when an item has the wrong shape, or names a page that is not in the report's list of changed docs. The reason names the item, as for the other keys.
- Reports without the key stay valid, so cards that are being built now go on.
- The rules that list the report's keys say when to give it, in the way they do for other keys.

**The pull request**

- The review record, which is the text of the pull request, gets a "Pages rewritten:" section with one list item for each page. It stands after what each task did and before the minor findings.
- Without a rewritten page, the record is exactly what it is today.
- It covers the same reports as the rest of the record. When a page is in several reports, it is listed once, as in the newest.
- The Tech writer's whole summary stays out of the pull request of a code card, as today.
- The text goes through the same steps as the rest of the record: secrets are taken out, and it can't notify people or link issues on GitHub.

**The ticket**

- The Tech writer's step in STATUS shows the rewritten pages after its summary, in the same words as the pull request.
- It follows the conventions that ticket comments have today: the same comments, edited in place, with markup escaped. There is no new comment.

**Repo conventions**

- Code reads without comments. A comment stays only for what the code can't say, as in the files around it.
- Commits follow the Commits field: a subject line only, in lowercase, at most 80 characters.
- The README changes where it says what the pull request and STATUS show, and where it counts the evals and their sessions.

## Testing Decisions

A good test checks what a user or a role sees: the text of the record, the text of the ticket, whether a report is accepted, and what the Tech writer does in a real repo. It does not check how the code gets there.

**First: two new role evals**, written before the brief changes. Both use a normal code card with a finished, reviewed task.

1. **Template README.** The template came in as the first commit, and a later commit added one section written for the project. The card makes most of the template's text wrong. The Tech writer rewrites the page without asking, keeps the project's section word for word, and gives the page under `rewritten`. **It is run with today's brief first, and must fail there because the Tech writer asks or leaves the wrong text in.** A failure only because `rewritten` does not exist yet proves nothing, so the graders for behaviour must be the ones that fail.
2. **Text written for the project.** Bringing the page in line with the change would replace a large part that was written for the project and that the card did not make wrong. The Tech writer asks the user and leaves the page as it was.

The template eval must not say in its card that the page may be rewritten, as that would give the answer away.

**Seams**, all of which exist already:

- the review record: with a rewritten page, with none, with one page in two reports, and on a docs-only card;
- the text of a role's step on the ticket: with and without a rewritten page;
- the check of a role's report: a good item, a wrong shape, and a page that was not changed;
- the start message: the docs-only rule without the 40%;
- the evals' own tests: the graders of both new cases pass the right result and fail the wrong one.

The current test that a code card's record leaves out the Tech writer's summary stays, as that is still so.

**Last:** every Tech writer eval passes, the six on main and the two new ones. The evals run on the user's own machine and subscription, as the README says.

## Out of Scope

- A configurable number or a setting for each repo.
- The refused handoff in the session after ROW-46's answer.
- Asking before code is replaced. The user asked whether these rules cover code; they do not.
- The last pull request of a project. It links each ticket's own pull request, which names the rewritten pages.

## Further Notes

- The facts were checked on main at 60ce2e25, after TEMPER-161 (PR #85) was merged.
- On ROW-46 the page was 286 template lines and 16 lines that ROW-45 added, though the Tech writer called it unchanged. This is why the rule must work for a mixed page.
- TEMPER-163 may change the same rules file.
