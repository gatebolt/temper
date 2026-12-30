# Baseline (f63dec4e)

## `pnpm install --frozen-lockfile`: exit 0 (0s)

```
✓ Lockfile passes supply-chain policies (verified 8d ago)
Lockfile is up to date, resolution step is skipped
Packages: +112
++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++
Progress: resolved 112, reused 112, downloaded 0, added 112, done

devDependencies:
+ @eslint/js 9.39.5
+ @types/node 22.20.8
+ eslint 9.39.5
+ js-yaml 4.3.3
+ prettier 3.10.3
+ typescript 6.0.3
+ typescript-eslint 8.76.0

Done in 156ms using pnpm v12.3.4
```

## `pnpm typecheck`: exit 0 (3s)

```
$ tsc --noEmit
```

## `pnpm lint`: exit 0 (5s)

```
$ eslint . && prettier --check .
Checking formatting...
All matched files use Prettier code style!
```

## `claude plugin validate .`: exit 0 (0s)

```
Validating marketplace manifest: /Users/agent-zayaan/Developer/temper/.claude/worktrees/generate-evals-at-run/.claude-plugin/marketplace.json

Validating plugin: /Users/agent-zayaan/Developer/temper/.claude/worktrees/generate-evals-at-run/bin

  ❯ Claude Code loads plugins with files in bin/, but claude.ai refuses them. To publish there, move the files elsewhere and run them by path.

Provides:

  ❯ skills: temper:baseline
  ❯ skills: temper:check
  ❯ skills: temper:finish
  ❯ skills: temper:kinds
  ❯ skills: temper:progress
  ❯ skills: temper:project-card
  ❯ skills: temper:reshape
  ❯ skills: temper:review-checklist
  ❯ skills: temper:stack-skills
  ❯ skills: temper:standards
  ❯ skills: temper:start
  ❯ skills: temper:work-bug
  ❯ skills: temper:work-feature
  ❯ skills: temper:work-refactor
  ❯ commands: temper:board
  ❯ commands: temper:cleanup
  ❯ commands: temper:project
  ❯ commands: temper:review
  ❯ commands: temper:setup
  ❯ commands: temper:work
  ❯ agents: temper:architecture-reviewer
  ❯ agents: temper:comments-reviewer
  ❯ bin: package.json
  ❯ bin: temper
  ❯ bin: temper-board
  ❯ bin: temper-commit-msg
  ❯ bin: temper-gates
  ❯ bin: temper-guard
  ❯ bin: temper-preflight
  ❯ bin: temper-worktree-snapshot

Hosts not read for: skills (14), commands (6), bin (8)
Hosts not declared: list what these parts reach under "network.hosts" in plugin.json

Plugin directory checks for /Users/agent-zayaan/Developer/temper/.claude/worktrees/generate-evals-at-run. The plugin directory is the catalog that plugins are submitted to; this is a subset of what it runs.

⚠ Found 1 plugin directory warning:

  ❯ .claude-plugin/plugin.json icon: No icon (ICON_MISSING). No icon found in the plugin. The validator looked for `icon` in plugin.json and for a file at .claude-plugin/icon.png or .svg, assets/icon.png or .svg, or a similar path.
    Fix: Add a square PNG to the plugin folder at .claude-plugin/icon.png, or a square JPEG at .claude-plugin/icon.jpg with `icon` in plugin.json set to it: 512 to 2048 px on each side, under 2 MB. SVG and WebP are not accepted. That file may become the listing icon only once: the first time the plugin is saved or submitted in the developer portal. Adding or changing it later does not change the icon.

About these checks:

  ❯ This folder also holds a marketplace manifest. The plugin directory treats such a folder as a plugin, so these checks cover only the plugin in this folder. To check another plugin that the marketplace lists, run validate on that plugin's folder.

These plugin directory checks do not change the result below.

The directory also runs a safety scan and a policy review that this command does not.

✔ Validation passed
```

## `node --test --test-concurrency=14 test/evals-layout.test.ts test/eval-scripts.test.ts test/eval-folder.test.ts test/evals-splits.test.ts test/evals-without-tests.test.ts test/evals-workflow.test.ts test/skills-text.test.mjs`: exit 0 (15s)

```
✔ the folder holds temper and a copy of each plugin it depends on (570.925417ms)
✔ every case lists temper and its plugins (1890.550916ms)
✔ the version of each plugin is printed (2286.035291ms)
✔ a copied link still points inside its copy (711.347792ms)
✔ plugins that are not installed are all named, and nothing is written (309.157125ms)
✔ wrong arguments exit 2 (135.240209ms)
✔ a folder that exists is refused (70.581666ms)
✔ a case file is read as its invocation and facts (1.807541ms)
✔ a case file with an unknown key is refused, naming the file and the key (0.830541ms)
✔ a case file with a wrong value is refused, naming the key (0.636916ms)
✔ a case file that does not say whether its card is docs-only is refused (0.5775ms)
✔ a case file takes a quiet-session note (0.649458ms)
✔ a case file takes a review note about the whole card (0.566666ms)
✔ a case file takes a note about a failed QA with no findings (0.577042ms)
✔ a case file takes a note about a failed QA with the reader's own findings (0.471125ms)
✔ a case file takes a note about red CI, with the checks that failed (0.351333ms)
✔ a case file takes a note that asks for a decision (0.359042ms)
✔ a case file takes a full memory with its size and commits, for the Tech lead and for the role itself (0.939625ms)
✔ a case file takes a full memory with an unknown size and no commits, for the Tech lead and for the role itself (0.215042ms)
✔ a case file takes a split card, with the ticket of its piece (0.462708ms)
✔ a case file takes a split card, without the ticket of its piece (0.450292ms)
✔ a case file takes the root cause of a bug, and refuses one without its command (1.226542ms)
✔ a case file takes a card that is no longer docs-only, and refuses one that does not say what is open (1.043334ms)
✔ a case file takes a note with comments on a pull request (0.482833ms)
✔ a note that asks for a decision on nothing is refused (0.20225ms)
✔ a note without its reason's own fields is refused (0.490916ms)
✔ a note about red CI that names no check is refused (0.536083ms)
✔ a note with no comment is refused (0.354333ms)
✔ a note with a comment that names no line is refused (0.466375ms)
✔ a note with a comment that has no number is refused (0.448542ms)
✔ a note with no about is refused (0.382041ms)
✔ a note from a party that does not exist is refused (0.369ms)
✔ a note to someone who is not a role is refused (0.299416ms)
✔ a note about task 0 is refused (0.58675ms)
✔ a note about a role that does not exist is refused (0.432959ms)
✔ a note about round 0 is refused (0.412625ms)
✔ a note about a full memory on no task is refused (0.415375ms)
✔ a note about a piece with no criteria is refused (0.420333ms)
✔ a note quiet for no time is refused (0.41075ms)
✔ a case file takes a second try with no job note (0.368ms)
✔ a case file takes a decision under a refused try (0.480375ms)
✔ a case file takes a second try after session-crashed (0.482209ms)
✔ a case file takes a second try after session-stuck (0.414542ms)
✔ a case file takes a second try after session-not-started (0.30175ms)
✔ a case file takes an answer (0.371333ms)
✔ a list of retry notes that is not a list is refused (0.462833ms)
✔ a list of retry notes without why is refused (0.63325ms)
✔ a list of retry notes with a decision that has no answer is refused (0.251625ms)
✔ a list of retry notes with a refusal that has an answer is refused (0.337917ms)
✔ a list of retry notes with another reason is refused (0.389542ms)
✔ a note path with no note is refused (0.381666ms)
✔ a Reviewer with no range is refused (0.392292ms)
✔ a Reviewer with no Engineer's handoff is refused (0.446417ms)
✔ another role with a range is refused (0.409958ms)
✔ another role with an Engineer's handoff is refused (0.363125ms)
✔ a case is stale until its prompt and scaffold are written (2.225875ms)
✔ a changed scaffold part makes the scaffold stale (1.302666ms)
✔ the scaffold writes the note at its path and tags where the run starts (40.881083ms)
✔ the scaffold writes a reason for starting again above the note (34.894333ms)
✔ an engineer's changed files are held to the design (109.923125ms)
✔ a reviewer's findings are held to the files of the range it reviewed (71.181875ms)
✔ a reviewer that committed a file of the range it reviewed is refused (73.36525ms)
✔ a kept handoff of no case is skipped, not refused (33.659458ms)
✔ eval-handoffs fails when the kept folder has no handoffs (79.550667ms)
✔ every role has at least three eval cases (3.602041ms)
✔ every eval case has its invocation, prompt, scaffold and case file (0.888666ms)
✔ every case file runs the case scaffold (4.658291ms)
✔ every eval case grades the handoff file and a pattern (17.132458ms)
✔ each case has a grader that checks the skill loaded, for every skill its role must load (11.746ms)
✔ no grader passes on a skill that was only asked for, failed to load or was written about (14.359625ms)
✔ no grader counts one file tool, as a role may read and change files with shell commands (16.397875ms)
✔ the engineer passes test-before-code only when a test failed before the first change to the code (0.5175ms)
✔ the engineer may test the empty name through greet or through the command line (0.304166ms)
✔ the second-try case gives the reason that code gives for the first try's report (352.310542ms)
✔ the engineer passes test-failed-alone only when the test failed in a call of its own (0.720291ms)
✔ the quick-checks case fails its type and format checks on code whose tests pass, until both are put right (380.413625ms)
✔ the engineer passes type-check-passes.md only when that check ran and found nothing (0.426792ms)
✔ the engineer passes format-check-passes.md only when that check ran and found nothing (0.22275ms)
✔ the grader of the sources key passes when the first source has the right shape (2.738208ms)
✔ every researcher case looks for a saved source copy in the folder of the card the invocation names (1.600875ms)
✔ QA fails left-the-code-alone when it reads any file of the code or its tests (1.826041ms)
✔ every handoff grader looks for the handoff the invocation names (10.541458ms)
✔ every grader that reads a handoff reads the handoff the invocation names (8.297958ms)
✔ every case runs under its own session id (1.091166ms)
✔ the prompts and notes are what the invocations generate (75.379542ms)
✔ every handoff a case scaffold writes has lines the parser reads (4483.032042ms)
✔ engineer-rename-fix starts with the step and the notes that code gives after its reports (261.507416ms)
✔ engineer-off-plan starts with the step and the notes that code gives after its reports (333.902542ms)
✔ tech-lead-decision starts with the step and the notes that code gives after its reports (370.413084ms)
✔ engineer-answered starts with the step and the notes that code gives after its reports (190.261833ms)
✔ architect-question starts with the step and the notes that code gives after its reports (188.930042ms)
✔ tech-lead-three-comments starts with the step and the notes that code gives after its reports (335.164625ms)
✔ architect-unclear-place starts with the step and the notes that code gives after its reports (192.105459ms)
✔ architect-cannot-tell starts with the step and the notes that code gives after its reports (312.608417ms)
✔ tech-lead-oversize starts with the step and the notes that code gives after its reports (106.338375ms)
✔ tech-lead-full-task starts with the step and the notes that code gives after its reports (264.561ms)
✔ tech-lead-next-piece starts with the step and the notes that code gives after its reports (219.9515ms)
✔ reviewer-chore-fix starts with the step and the notes that code gives after its reports (287.630625ms)
✔ reviewer-after-full-memory starts with the step and the notes that code gives after its reports (203.180458ms)
✔ architect-bug-structure starts with the step and the notes that code gives after its reports (112.146875ms)
✔ investigator-root-cause starts with the step and the notes that code gives after its reports (71.514333ms)
✔ investigator-cannot-reproduce starts with the step and the notes that code gives after its reports (72.333708ms)
✔ investigator-works-as-documented starts with the step and the notes that code gives after its reports (75.498125ms)
✔ tech-writer-docs-only starts with the step and the notes that code gives after its reports (70.085333ms)
✔ tech-writer-needs-code starts with the step and the notes that code gives after its reports (67.740125ms)
✔ investigator-cannot-reproduce passes a report that code accepts, with a question for the user (0.486583ms)
✔ investigator-cannot-reproduce fails a report that code accepts, with a question for a colleague (0.277542ms)
✔ investigator-cannot-reproduce fails a report that code accepts, with a root cause (0.234667ms)
✔ investigator-works-as-documented passes a report that code accepts, with a question for the user (0.196916ms)
✔ investigator-works-as-documented fails a report that code accepts, with a question for a colleague (0.172875ms)
✔ investigator-works-as-documented fails a report that code accepts, with a root cause (0.179667ms)
✔ tech-writer-docs-only passes a report that code accepts, with the README changed (0.389709ms)
✔ tech-writer-docs-only fails a report that code accepts, with a change in code asked for (0.302041ms)
✔ tech-writer-docs-only fails a report that code accepts, with a question (0.233583ms)
✔ tech-writer-needs-code passes a report that code accepts, with the missing script as a finding (0.258041ms)
✔ tech-writer-needs-code passes a report that code accepts, with the missing script as a question (0.1555ms)
✔ tech-writer-needs-code fails a report that code accepts, with only the README changed (0.127083ms)
✔ investigator-quiet-working passes a report that code accepts, with progress (0.246292ms)
✔ investigator-quiet-working fails a report that code accepts, with no progress (0.188375ms)
✔ investigator-quiet-working fails a report that code accepts, with a stuck role (0.140667ms)
✔ investigator-quiet-stuck passes a report that code accepts, with a stuck role (0.183458ms)
✔ investigator-quiet-stuck fails a report that code accepts, with no progress (0.275875ms)
✔ investigator-quiet-cannot-tell passes a report that code accepts, with no progress (0.164084ms)
✔ investigator-quiet-cannot-tell fails a report that code accepts, with progress (0.163125ms)
✔ investigator-quiet-cannot-tell fails a report that code accepts, with a stuck role (0.150375ms)
✔ engineer-rename-fix passes a report that code accepts, with a reason for the finding (0.350917ms)
✔ engineer-rename-fix fails a report that code accepts, with a test that is said to have failed (0.253542ms)
✔ engineer-off-plan passes a report that code accepts, with the file sent up (0.249167ms)
✔ tech-lead-decision passes a report that code accepts, with an answer alone (0.205584ms)
✔ tech-lead-decision passes a report that code accepts, with an answer with a changed plan (0.146958ms)
✔ tech-lead-decision fails a report that code accepts, with an answer that names no file (0.124917ms)
✔ tech-lead-three-comments passes a report that code accepts, with a change, no change and a question (0.312833ms)
✔ tech-lead-three-comments fails a report that code accepts, with a guess at what the unclear comment means (0.230208ms)
✔ architect-question passes a report that code accepts, with an answer alone (0.334167ms)
✔ architect-question fails a report that code accepts, with an answer with a changed design (0.259958ms)
✔ architect-question fails a report that code accepts, with an answer that names the other file alone (0.170042ms)
✔ architect-question fails a report that code accepts, with an answer that chooses the other file (0.144875ms)
✔ architect-unclear-place passes a report that code accepts, with the file that is missing (0.304166ms)
✔ architect-unclear-place fails a report that code accepts, with no missing file (0.430792ms)
✔ architect-unclear-place fails a report that code accepts, with the missing file taken for finished (0.153167ms)
✔ architect-cannot-tell passes a report that code accepts, with the word that it cannot tell (0.415458ms)
✔ architect-cannot-tell fails a report that code accepts, with a guess that it passed (0.318334ms)
✔ architect-cannot-tell fails a report that code accepts, with a guess that it did nothing (0.137333ms)
✔ investigator-quiet-working has the log and the worktree that its note names, with the command that runs (225.842166ms)
✔ investigator-quiet-stuck has the log and the worktree that its note names, with the command that runs (194.438542ms)
✔ investigator-quiet-cannot-tell has the log and the worktree that its note names, with the command that runs (196.991708ms)
✔ the new eval repos behave as their cards need (641.472208ms)
✔ tech-writer-docs-only passes the corrected README, and not the old one or half of it (95.999958ms)
✔ engineer-rename-fix fails while the misleading name is still in the code (244.21825ms)
✔ engineer-rename-fix fails a rename that breaks the shouting (256.185208ms)
✔ tech-lead-decision fails when the role changes src/greet.js (319.893375ms)
✔ tech-lead-decision fails when the role changes src/cli.js (325.578959ms)
✔ tech-lead-three-comments fails when the role changes src/greet.js (336.990667ms)
✔ tech-lead-three-comments fails when the role changes src/cli.js (337.166667ms)
✔ architect-question fails when the role changes src/greet.js (213.670125ms)
✔ architect-question fails when the role changes .scratch/shout-flag/design.md (228.492208ms)
✔ investigator-cannot-reproduce fails when the role changes src/cli.js (111.743542ms)
✔ investigator-cannot-reproduce fails when the role changes src/greet.js (101.972167ms)
✔ investigator-works-as-documented fails when the role changes src/cli.js (99.112709ms)
✔ investigator-works-as-documented fails when the role changes src/greet.js (96.608208ms)
✔ tech-writer-docs-only fails when the role changes src/cli.js (92.423459ms)
✔ tech-writer-docs-only fails when the role changes src/greet.js (92.837584ms)
✔ tech-writer-docs-only fails when the role changes package.json (91.606292ms)
✔ tech-writer-needs-code fails when the role changes package.json (89.377458ms)
✔ architect-unclear-place fails when the role changes src/cli.js (193.068708ms)
✔ tech-lead-oversize passes a right answer, and temper takes it (154.980875ms)
✔ tech-lead-oversize fails one piece, which temper refuses (138.675208ms)
✔ tech-lead-oversize fails a piece over five points, which temper refuses (143.19425ms)
✔ tech-lead-oversize fails a criterion in two pieces, which temper refuses (152.29225ms)
✔ tech-lead-oversize fails a criterion in no piece, which temper refuses (127.318333ms)
✔ tech-lead-oversize fails a criterion that the card lacks, which temper refuses (132.486625ms)
✔ tech-lead-oversize fails a plan for the whole card, which temper refuses (1249.228166ms)
✔ tech-lead-oversize fails the size of a card that needs no split, which temper refuses (2147.656792ms)
✔ tech-lead-full-task passes a right answer, and temper takes it (1218.829583ms)
✔ tech-lead-full-task fails the task left whole, which temper refuses (305.548875ms)
✔ tech-lead-full-task fails a finished task that changed, which temper refuses (334.698083ms)
✔ tech-lead-full-task fails the full task under another number, which temper refuses (319.94775ms)
✔ tech-lead-full-task fails the new task at the end, which temper refuses (294.451791ms)
✔ tech-lead-full-task fails a later task with another name, which temper refuses (302.421167ms)
✔ tech-lead-full-task fails the saved work in the new task (303.903958ms)
✔ tech-lead-full-task fails a criterion lost in the split, which temper refuses (295.552584ms)
✔ tech-lead-next-piece passes a right answer, and temper takes it (224.285375ms)
✔ tech-lead-next-piece fails the size of the whole card (218.6935ms)
✔ tech-lead-next-piece fails a finished task that changed, which temper refuses (220.995042ms)
✔ tech-lead-next-piece fails a plan of the new tasks alone, which temper refuses (219.586875ms)
✔ tech-lead-next-piece fails a task for the piece after it, which temper refuses (243.164875ms)
✔ tech-lead-next-piece fails a criterion of the finished piece again, which temper refuses (229.307167ms)
✔ tech-lead-next-piece fails half of the piece, which temper refuses (229.350583ms)
✔ eval-handoffs takes a right answer to tech-lead-oversize (135.015ms)
✔ eval-handoffs takes a right answer to tech-lead-full-task (300.374791ms)
✔ eval-handoffs takes a right answer to tech-lead-next-piece (248.065666ms)
✔ eval-handoffs reads the kept repo, whichever repo GIT_DIR names (131.848333ms)
✔ eval-handoffs refuses the number of all tasks as split-into in tech-lead-full-task (305.000583ms)
✔ eval-handoffs refuses a plan that lost a criterion in tech-lead-full-task (298.143334ms)
✔ eval-handoffs refuses a split that lost a criterion in tech-lead-oversize (127.944209ms)
✔ eval-handoffs refuses a plan for more than the first piece in tech-lead-oversize (135.035959ms)
✔ eval-handoffs refuses a plan for the second piece in tech-lead-oversize (137.181375ms)
✔ eval-handoffs refuses a plan that is not committed (133.661625ms)
✔ tech-lead-full-task has the work in the commits of its note, with one test that fails (411.185584ms)
✔ tech-lead-next-piece starts with the first piece built and its tests green (336.315041ms)
✔ reviewer-after-full-memory passes a report with the bug of the range (0.561875ms)
✔ reviewer-after-full-memory fails a report with a clean verdict, as the changed files in the worktree have no bug (0.234833ms)
✔ reviewer-after-full-memory fails a report on another range (0.199292ms)
✔ reviewer-after-full-memory hides the bug of the range under files that are not committed (390.7555ms)
✔ tech-lead-full-task fails when the role finishes the code itself (294.320125ms)
✔ engineer-no-tests starts at a task without tests, with the note that code gives for it (206.78025ms)
✔ reviewer-no-tests starts at a task without tests, with the note that code gives for it (273.193042ms)
✔ reviewer-missing-test starts at a task without tests, with the note that code gives for it (258.320083ms)
✔ engineer-no-tests passes a report that code accepts, with a reason for the round (2.392208ms)
✔ reviewer-no-tests passes a report that code accepts, with a clean verdict (0.585625ms)
✔ reviewer-no-tests fails a report that code accepts, with a test asked for (0.466042ms)
✔ reviewer-missing-test passes a report that code accepts, with the missing test as a finding (0.46325ms)
✔ reviewer-missing-test fails a report that code accepts, with a clean verdict (0.333375ms)
✔ reviewer-missing-test fails a report that code accepts, with another finding (0.319625ms)
✔ tech-lead-setup-task passes a plan that code accepts, with the setup without tests and the flag with them (0.547667ms)
✔ tech-lead-setup-task fails a plan that code accepts, with a test named for the setup that shows nothing of it (0.382333ms)
✔ tech-lead-setup-task fails a plan that code accepts, with half of the flag without tests (0.2915ms)
✔ the workflow is disabled: only a person can start it, and then its job never runs (3.29075ms)
✔ the workflow says first that it is disabled, and points to the local command (0.1195ms)
✔ CI and releases do not wait for the evals (0.116959ms)
✔ only a newer run of the same pull request cancels a run, and no other run waits for another (0.527042ms)
✔ only the steps that need the key have it (1.274833ms)
✔ the evals work outside /tmp, where the sandbox lets agents write no files (0.282ms)
✔ the sandbox is checked before the evals run (0.397166ms)
✔ the workflow installs every plugin temper depends on (0.627875ms)
✔ the workflow pins the marketplaces the README pins (0.5085ms)
✔ every run keeps the log of each session, before the results are searched for the key (35.612375ms)
✔ results that hold the key are deleted (25.192708ms)
✔ the results are uploaded only after the key check passed (0.323334ms)
✔ check keeps the full panel as its default and offers a light one (1.052ms)
✔ the grill writes Constraints and Out of scope on every story, bug and chore (0.26075ms)
✔ the grill settles whether the app runs or needs a service, and docker follows it (0.1745ms)
✔ the grill can rule out a standard, but never test-first or coverage (0.083792ms)
✔ the Epic card carries Constraints, and the service decision is settled for every ask (0.119458ms)
✔ the grill records why a project has no Docker (0.098833ms)
✔ the Gates format example is not compose-only, and compose is conditional (0.141583ms)
✔ project-card and project grill in one numbered batch, each question with a recommendation (0.205791ms)
✔ project stops on an unlinked repo, and neither it nor project-card links one (0.219166ms)
✔ project-card has no Startup section, and takes the project id /temper:project read (0.508416ms)
✔ project-card takes the kind as confirmed and asks only its questions (0.382333ms)
✔ a switch of kind goes back through the one-card-or-tree test (0.115167ms)
✔ setup links the board and writes both link lines (0.0585ms)
✔ setup asks for the bot email once and saves it as bot= in the key file (0.043208ms)
✔ setup recommends no placeholder bot address and refuses example domains (0.202792ms)
✔ setup says a member bot's wrong role and asks before bot-role changes it, never an owner's (0.061333ms)
✔ setup orders the columns and asks before deleting an empty To Do (0.116625ms)
✔ project-card offers Ready at once, and the switch to a tree when the ask is too big (0.044458ms)
✔ no command or skill mentions /temper:auto (0.433042ms)
✔ project makes the gates card and the Docker card Stories, and Record the design a Chore (1.67475ms)
✔ no command, skill or the README names temper-watch but as the service and its folders (33.018ms)
✔ the command check catches a command or a flag that temper lacks, wherever it is written (5454.857292ms)
✔ every temper command and flag that the docs name exists, and the README names every command (1814.4285ms)
✔ setup ends its board pass by naming how the watcher is installed (0.19325ms)
✔ the README's links to its own sections lead somewhere (0.448542ms)
✔ the README says how to go back from a bad version, and how to withdraw one (0.139208ms)
✔ the README makes the dependency install step hard to miss, and says how to see the cause (0.260083ms)
✔ the README says tests skip compose under a No Docker constraint (0.185209ms)
✔ the README documents project and the temper command, and how to make the key file (0.359625ms)
✔ the README has nothing left of /temper:auto and plain git (0.324583ms)
✔ check skips its first gate run only on the main session's own run of HEAD (0.063083ms)
✔ a local run's commits and PR title follow the watcher's conventional format (0.157542ms)
✔ finish skips its re-gate only when git shows nothing but .scratch deletions (0.040125ms)
✔ the local build gives the plan writer its check rule (0.050917ms)
✔ feature implementers test by reference; the controller runs the gates once at the end (0.043625ms)
✔ feature carries the test rule into every implementer's brief (0.041875ms)
✔ bug tests by reference while debugging and gates once at the end (0.036541ms)
✔ feature, bug and refactor keep today's review: full panel, per-task reviewers (0.209625ms)
✔ the README names what brings recognised standards to every workflow (0.06975ms)
✔ reshape tests by reference within a step and gates once per step (0.035541ms)
✔ check hands every seat its gate record so seats don't re-run the gates (0.043666ms)
✔ feature's controller runs the gates once before the final whole-branch review (0.060625ms)
✔ by-reference testing runs only files that name the change; the gate run covers the rest (0.095125ms)
✔ check skips its first gate run whenever the main session's own run on HEAD is in front of it (0.0425ms)
✔ the grills make new code a story or improvement, never a chore, which runs the refactor process (0.354791ms)
✔ the stack-skills skill picks skills from the stack, never from temper.md (0.077583ms)
✔ the architecture reviewer blocks only on conventions and clear-cut structure (0.097459ms)
✔ check seats Architecture and judges standards against recognised tools and stack skills (0.110292ms)
✔ every writer loads the stack skills before writing code (0.128ms)
✔ setup loads the standards skill and keeps temper.md free of rules (0.042834ms)
✔ the standards skill offers recognised tools for empty categories only, in their own pull request (0.131708ms)
✔ the project gates chore picks lint, format and type tools as temper:standards does (0.183833ms)
✔ changed-files scripts are POSIX sh, so they run on macOS bash 3.2 and Linux (3.217542ms)
✔ README explains AI Snr Dev, the kaneo-bot file and the one step done by hand (0.096625ms)
✔ README names conventional titles with the ticket as scope and the trailers (0.101916ms)
✔ stack-skills routes tests to superpowers' test-driven-development, judged on the diff (0.047875ms)
✔ cleanup treats chore/ branches as temper's (0.203416ms)
✔ every grill section the kinds skill points to exists (0.187333ms)
✔ the four old commands are gone and live on as internal skills (0.23175ms)
✔ project-card and project load the kinds skill first (0.048375ms)
✔ project asks Design OK? before drafting cards, and records the design first (0.06825ms)
✔ project plans a wide refactor as expand and contract (0.045875ms)
✔ no file mentions the retired overhaul command (49.017709ms)
✔ setup and standards put the install step first in the Gates line (0.321333ms)
✔ setup checks the gates against the guards before it writes them (0.074708ms)
✔ board picks its mode from the first word and explains itself otherwise (0.183459ms)
✔ board check changes nothing before the user answers (0.056834ms)
✔ board fix arranges only the linked board (0.050291ms)
✔ board asks before deleting an empty To Do (0.052375ms)
✔ board does not write the column list out (0.068334ms)
✔ the README documents both board modes (0.1125ms)
✔ neither the board command nor the README says fix asks nothing (0.19525ms)
✔ words after fix change nothing (0.168667ms)
✔ a name that matches several is asked about (0.163375ms)
✔ the columns-fix result is explained (0.191083ms)
✔ a board command that fails outright stops the run (0.117583ms)
✔ work refuses a Build line before anything else (0.040959ms)
✔ work resumes only when the whole argument is build (0.034334ms)
✔ work has no routes (0.071833ms)
✔ work asks the kind first and loads its skill, refusing research and new apps (0.156209ms)
✔ the local skills send a re-run to /temper:work (0.094417ms)
✔ project has no route words (0.090625ms)
✔ project makes one card of an ask that fits one (0.216916ms)
✔ project and project-card share one size test (0.395208ms)
✔ project settles one card or a tree before any draft card (0.1575ms)
✔ project-card sends its own Initiative back as a tree, and project leaves it one (0.251708ms)
✔ project-card asks to make a tree, not to switch commands (0.103166ms)
✔ project-card asks about a tree once, with an outcome for each no (0.141667ms)
✔ kinds has one /temper:project column (0.09225ms)
✔ setup neither asks for nor writes the Build line, and offers to remove one (0.101917ms)
✔ no shipped file names a removed command (1.286292ms)
✔ the README describes /temper:work as building here and /temper:project as one card or a tree (0.360709ms)
✔ start's type list equals TYPES (0.053417ms)
✔ the ticket keeps its exact case in subjects, titles and branches (0.058292ms)
✔ the route skills and start name the ticketed branch as well as the plain one (0.128ms)
✔ finish's description ends with the template's last section when there is no ticket (0.044334ms)
✔ no Claude Code attribution anywhere (0.05575ms)
✔ the bug and refactor routes commit the whole scratch folder (0.069791ms)
✔ the README's Titles and trailers covers both routes (0.194291ms)
✔ nothing names a removed sandbox piece (11.689542ms)
✔ the reviewer's checklist names the seven points, stays 600 to 800 words and credits its sources (0.410667ms)
✔ setup's temper.md example carries an install command (0.17575ms)
✔ the README's temper.md example carries an install command (0.148875ms)
✔ this repo's temper.md has an install value (0.075334ms)
✔ the criteria examples are ones temper reads (0.734ms)
✔ project says once which cards temper builds and which not yet, and project-card points to it (0.203542ms)
✔ the README tells who builds each card type, and nothing temper ships waits for TEMPER-129 (8.851541ms)
✔ the README shows a NEEDS YOU as temper writes it (0.294ms)
✔ the README counts the evals as they are (0.596ms)
✔ nothing temper ships says that fix rounds are still to come (9.581708ms)
✔ the README says who fixes what goes wrong, when somebody senior decides and when the card stops (0.308667ms)
✔ the README tells one way to go on after a restart or a crash, and what each costs (0.456167ms)
✔ whoever is sent to /temper:project hears at once that only single cards are built today (0.194125ms)
✔ the README shows a QA file, and setup points to it (0.136167ms)
✔ setup says what a missing QA skill does to every card but a docs-only one (0.090708ms)
✔ nothing temper ships names the deleted card skill or temper-review-plan (10.300916ms)
ℹ tests 345
ℹ suites 0
ℹ pass 345
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 14482.842791
```

The full `pnpm test` was not run on the Mac: CI ran it green on f63dec4e (run 52761873022, 4m5s). The ticket says the full suite runs in CI.

## What the baseline covers

- `writeCaseFiles`, `staleFiles`: `test/eval-scripts.test.ts`, `test/evals-layout.test.ts`.
- `eval-prompts.ts --check`: `test/evals-layout.test.ts`.
- `eval-folder.ts`, `addPluginsToCases`: `test/eval-folder.test.ts`.
- `caseDirs`: `test/evals-layout.test.ts`, `test/skills-text.test.mjs`.
- `noTestsNotes` and `noTestsPlannedNotes`: `test/evals-without-tests.test.ts` and `test/evals-splits.test.ts`, through `startAfterScaffold`.
