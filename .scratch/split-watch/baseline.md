# Baseline (origin/feat/TEMPER-98-team 5652228)

## `pnpm install --frozen-lockfile` — exit 0 (0s)

```
✓ Lockfile passes supply-chain policies (verified 2d ago)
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

Done in 270ms using pnpm v12.3.4
```

## `pnpm typecheck` — exit 0 (2s)

```
$ tsc --noEmit
```

## `pnpm lint` — exit 0 (3s)

```
$ eslint . && prettier --check .
Checking formatting...
All matched files use Prettier code style!
```

## `claude plugin validate .` — exit 0 (1s)

```
Validating marketplace manifest: /Users/agent-zayaan/Developer/temper/.claude/worktrees/split-watch/.claude-plugin/marketplace.json

Validating plugin: /Users/agent-zayaan/Developer/temper/.claude/worktrees/split-watch/bin

  ❯ Claude Code loads plugins with files in bin/, but claude.ai refuses them. To publish there, move the files elsewhere and run them by path.

Provides:

  ❯ skills: temper:baseline
  ❯ skills: temper:card
  ❯ skills: temper:check
  ❯ skills: temper:finish
  ❯ skills: temper:kinds
  ❯ skills: temper:progress
  ❯ skills: temper:reshape
  ❯ skills: temper:stack-skills
  ❯ skills: temper:standards
  ❯ skills: temper:start
  ❯ skills: temper:work-bug
  ❯ skills: temper:work-feature
  ❯ skills: temper:work-kaneo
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
  ❯ bin: temper-review-plan

Hosts not read for: skills (14), commands (6), bin (8)
Hosts not declared: list what these parts reach under "network.hosts" in plugin.json

Plugin directory checks for /Users/agent-zayaan/Developer/temper/.claude/worktrees/split-watch. The plugin directory is the catalog that plugins are submitted to; this is a subset of what it runs.

⚠ Found 1 plugin directory warning:

  ❯ .claude-plugin/plugin.json icon: No icon (ICON_MISSING). No icon found in the plugin. The validator looked for `icon` in plugin.json and for a file at .claude-plugin/icon.png or .svg, assets/icon.png or .svg, or a similar path.
    Fix: Add a square PNG to the plugin folder at .claude-plugin/icon.png, or a square JPEG at .claude-plugin/icon.jpg with `icon` in plugin.json set to it: 512 to 2048 px on each side, under 2 MB. SVG and WebP are not accepted. That file may become the listing icon only once: the first time the plugin is saved or submitted in the developer portal. Adding or changing it later does not change the icon.

About these checks:

  ❯ This folder also holds a marketplace manifest. The plugin directory treats such a folder as a plugin, so these checks cover only the plugin in this folder. To check another plugin that the marketplace lists, run validate on that plugin's folder.

These plugin directory checks do not change the result below.

The directory also runs a safety scan and a policy review that this command does not.

✔ Validation passed
```

## `pnpm test` — exit 0 (450s)

```
$ node --test 'test/*.test.{mjs,ts}'
TAP version 13
# Subtest: marks, minutes, model and calls per line
ok 1 - marks, minutes, model and calls per line
  ---
  duration_ms: 0.881667
  type: 'test'
  ...
# Subtest: nesting indents two spaces per depth
ok 2 - nesting indents two spaces per depth
  ---
  duration_ms: 0.080625
  type: 'test'
  ...
# Subtest: now line is first line cut to 60
ok 3 - now line is first line cut to 60
  ---
  duration_ms: 0.084708
  type: 'test'
  ...
# Subtest: an Agent call is not drawn as a now line, for an agent or the root
ok 4 - an Agent call is not drawn as a now line, for an agent or the root
  ---
  duration_ms: 0.105959
  type: 'test'
  ...
# Subtest: the root's now sits under the header at depth-1 indent
ok 5 - the root's now sits under the header at depth-1 indent
  ---
  duration_ms: 0.137875
  type: 'test'
  ...
# Subtest: missing fields show ?
ok 6 - missing fields show ?
  ---
  duration_ms: 0.053583
  type: 'test'
  ...
# Subtest: a running agent is ✗ once the build is finished
ok 7 - a running agent is ✗ once the build is finished
  ---
  duration_ms: 0.120375
  type: 'test'
  ...
# Subtest: cap keeps 99 lines and says how many agents are left
ok 8 - cap keeps 99 lines and says how many agents are left
  ---
  duration_ms: 0.172333
  type: 'test'
  ...
# Subtest: the cap excludes the header
ok 9 - the cap excludes the header
  ---
  duration_ms: 0.230875
  type: 'test'
  ...
# Subtest: the real nested fixture draws without ?
ok 10 - the real nested fixture draws without ?
  ---
  duration_ms: 10.809083
  type: 'test'
  ...
# Subtest: a finished tree ends open agents at its last write, not the clock
ok 11 - a finished tree ends open agents at its last write, not the clock
  ---
  duration_ms: 0.13075
  type: 'test'
  ...
# Subtest: agentLine is the tree line of one agent
ok 12 - agentLine is the tree line of one agent
  ---
  duration_ms: 0.04625
  type: 'test'
  ...
# Subtest: agentLine for the root has no indent
ok 13 - agentLine for the root has no indent
  ---
  duration_ms: 0.031458
  type: 'test'
  ...
# Subtest: every case has files
ok 14 - every case has files
  ---
  duration_ms: 2.597084
  type: 'test'
  ...
# Subtest: every fixture file parses
ok 15 - every fixture file parses
  ---
  duration_ms: 5.2
  type: 'test'
  ...
# Subtest: no fixture holds a private path, name, address or secret
ok 16 - no fixture holds a private path, name, address or secret
  ---
  duration_ms: 15.39175
  type: 'test'
  ...
# Subtest: every meta carries toolUseId, description and spawnDepth
ok 17 - every meta carries toolUseId, description and spawnDepth
  ---
  duration_ms: 0.894125
  type: 'test'
  ...
# Subtest: only message lines and task notifications carry text, and it is blanked
ok 18 - only message lines and task notifications carry text, and it is blanked
  ---
  duration_ms: 4.2035
  type: 'test'
  ...
# Subtest: installFixture copies a case under projects/<folder>
ok 19 - installFixture copies a case under projects/<folder>
  ---
  duration_ms: 8.371375
  type: 'test'
  ...
# Subtest: FIXTURE_FACTS describes every case, and the nested one holds a depth-2 agent
ok 20 - FIXTURE_FACTS describes every case, and the nested one holds a depth-2 agent
  ---
  duration_ms: 0.193917
  type: 'test'
  ...
# Subtest: mutations change an installed copy
ok 21 - mutations change an installed copy
  ---
  duration_ms: 13.114375
  type: 'test'
  ...
# Subtest: nested: depth 1 and 2 agents sit under their parents
ok 22 - nested: depth 1 and 2 agents sit under their parents
  ---
  duration_ms: 9.143875
  type: 'test'
  ...
# Subtest: depth 3 links the same way
ok 23 - depth 3 links the same way
  ---
  duration_ms: 7.506375
  type: 'test'
  ...
# Subtest: an agent starts at its parent's Agent call, not its own first line
ok 24 - an agent starts at its parent's Agent call, not its own first line
  ---
  duration_ms: 5.176542
  type: 'test'
  ...
# Subtest: children are ordered by startedAt
ok 25 - children are ordered by startedAt
  ---
  duration_ms: 5.799333
  type: 'test'
  ...
# Subtest: background agent ends at its task-notification
ok 26 - background agent ends at its task-notification
  ---
  duration_ms: 7.354542
  type: 'test'
  ...
# Subtest: a foreground agent ends at its result
ok 27 - a foreground agent ends at its result
  ---
  duration_ms: 7.346875
  type: 'test'
  ...
# Subtest: failed: error result and stopped by user are failed
ok 28 - failed: error result and stopped by user are failed
  ---
  duration_ms: 7.302041
  type: 'test'
  ...
# Subtest: older: no model and no finished give null model and the status from the parent's log
ok 29 - older: no model and no finished give null model and the status from the parent's log
  ---
  duration_ms: 3.946958
  type: 'test'
  ...
# Subtest: a fork's replayed lines are not its own calls
ok 30 - a fork's replayed lines are not its own calls
  ---
  duration_ms: 6.494125
  type: 'test'
  ...
# Subtest: running: an agent with no result is running, with now from its last open call
ok 31 - running: an agent with no result is running, with now from its last open call
  ---
  duration_ms: 5.810166
  type: 'test'
  ...
# Subtest: a finished session is not waiting
ok 32 - a finished session is not waiting
  ---
  duration_ms: 5.1075
  type: 'test'
  ...
# Subtest: a call other than Bash shows its tool name and first string input
ok 33 - a call other than Bash shows its tool name and first string input
  ---
  duration_ms: 5.738959
  type: 'test'
  ...
# Subtest: calls count each tool call once
ok 34 - calls count each tool call once
  ---
  duration_ms: 3.01075
  type: 'test'
  ...
# Subtest: the root carries its first line, its last model and no status
ok 35 - the root carries its first line, its last model and no status
  ---
  duration_ms: 22.0935
  type: 'test'
  ...
# Subtest: session without agents
ok 36 - session without agents
  ---
  duration_ms: 3.85475
  type: 'test'
  ...
# Subtest: lastWrite is the latest mtime among the files
ok 37 - lastWrite is the latest mtime among the files
  ---
  duration_ms: 3.627
  type: 'test'
  ...
# Subtest: a half-written last line is ignored and read whole once complete
ok 38 - a half-written last line is ignored and read whole once complete
  ---
  duration_ms: 6.568208
  type: 'test'
  ...
# Subtest: a broken line mid-file stops the tree
ok 39 - a broken line mid-file stops the tree
  ---
  duration_ms: 3.390833
  type: 'test'
  ...
# Subtest: a line that is JSON but not an object stops the tree
ok 40 - a line that is JSON but not an object stops the tree
  ---
  duration_ms: 3.324542
  type: 'test'
  ...
# Subtest: a meta that is not a JSON object stops the tree, with its agent log's version
ok 41 - a meta that is not a JSON object stops the tree, with its agent log's version
  ---
  duration_ms: 4.427209
  type: 'test'
  ...
# Subtest: a meta error falls back to the session log's version when the agent has no log
ok 42 - a meta error falls back to the session log's version when the agent has no log
  ---
  duration_ms: 3.4455
  type: 'test'
  ...
# Subtest: a meta without toolUseId stops the tree
ok 43 - a meta without toolUseId stops the tree
  ---
  duration_ms: 4.514042
  type: 'test'
  ...
# Subtest: a meta without description stops the tree
ok 44 - a meta without description stops the tree
  ---
  duration_ms: 4.722834
  type: 'test'
  ...
# Subtest: a meta without spawnDepth still reads
ok 45 - a meta without spawnDepth still reads
  ---
  duration_ms: 3.703291
  type: 'test'
  ...
# Subtest: an agent whose toolUseId matches no call stops the tree
ok 46 - an agent whose toolUseId matches no call stops the tree
  ---
  duration_ms: 7.163667
  type: 'test'
  ...
# Subtest: a parentAgentId that disagrees stops the tree
ok 47 - a parentAgentId that disagrees stops the tree
  ---
  duration_ms: 5.469083
  type: 'test'
  ...
# Subtest: a path that is not a regular file stops the tree
ok 48 - a path that is not a regular file stops the tree
  ---
  duration_ms: 4.078417
  type: 'test'
  ...
# Subtest: a subagents folder that is a link is not followed
ok 49 - a subagents folder that is a link is not followed
  ---
  duration_ms: 8.217166
  type: 'test'
  ...
# Subtest: never writes
ok 50 - never writes
  ---
  duration_ms: 6.429625
  type: 'test'
  ...
# Subtest: a second readTree after an append reads the new lines
ok 51 - a second readTree after an append reads the new lines
  ---
  duration_ms: 7.012292
  type: 'test'
  ...
# Subtest: a file rewritten shorter is read again from the start
ok 52 - a file rewritten shorter is read again from the start
  ---
  duration_ms: 9.968709
  type: 'test'
  ...
# Subtest: a file rewritten at the same length is read again from the start
ok 53 - a file rewritten at the same length is read again from the start
  ---
  duration_ms: 5.120834
  type: 'test'
  ...
# Subtest: an incomplete last line is read whole once completed, through the cache
ok 54 - an incomplete last line is read whole once completed, through the cache
  ---
  duration_ms: 7.783541
  type: 'test'
  ...
# Subtest: a broken last line that more lines follow stops the tree, through the cache
ok 55 - a broken last line that more lines follow stops the tree, through the cache
  ---
  duration_ms: 3.745667
  type: 'test'
  ...
# Subtest: a broken last line that ends in a newline stops the tree
ok 56 - a broken last line that ends in a newline stops the tree
  ---
  duration_ms: 4.878584
  type: 'test'
  ...
# Subtest: readEvents: the root log in file order, a call per tool use and a result per call
ok 57 - readEvents: the root log in file order, a call per tool use and a result per call
  ---
  duration_ms: 2.989583
  type: 'test'
  ...
# Subtest: readEvents: a call carries its tool name and the tree's description of it
ok 58 - readEvents: a call carries its tool name and the tree's description of it
  ---
  duration_ms: 3.055792
  type: 'test'
  ...
# Subtest: readEvents: thinking shows only when not blank, results keep string content and is_error
ok 59 - readEvents: thinking shows only when not blank, results keep string content and is_error
  ---
  duration_ms: 2.823875
  type: 'test'
  ...
# Subtest: readEvents: Claude Code's untimed request records are not the session's lines
ok 60 - readEvents: Claude Code's untimed request records are not the session's lines
  ---
  duration_ms: 2.67175
  type: 'test'
  ...
# Subtest: readEvents: a fork's replayed parent lines are left out
ok 61 - readEvents: a fork's replayed parent lines are left out
  ---
  duration_ms: 2.333792
  type: 'test'
  ...
# Subtest: readEvents: an agent that is not a fork reads its whole log
ok 62 - readEvents: an agent that is not a fork reads its whole log
  ---
  duration_ms: 2.273584
  type: 'test'
  ...
# Subtest: agentLogFile names the session log for the root and the agent log otherwise
ok 63 - agentLogFile names the session log for the root and the agent log otherwise
  ---
  duration_ms: 2.136125
  type: 'test'
  ...
# Subtest: readEvents: a half-written last line is not returned
ok 64 - readEvents: a half-written last line is not returned
  ---
  duration_ms: 2.387583
  type: 'test'
  ...
# Subtest: readEvents: a broken line mid-file throws
ok 65 - readEvents: a broken line mid-file throws
  ---
  duration_ms: 2.409083
  type: 'test'
  ...
# Subtest: readEvents: a second read after an append reads only the appended bytes
ok 66 - readEvents: a second read after an append reads only the appended bytes
  ---
  duration_ms: 5.473375
  type: 'test'
  ...
# Subtest: readEvents: a file rewritten, not appended, is read again whole
ok 67 - readEvents: a file rewritten, not appended, is read again whole
  ---
  duration_ms: 7.493084
  type: 'test'
  ...
# Subtest: a board with Kaneo's default columns
ok 68 - a board with Kaneo's default columns
  ---
  duration_ms: 147.477959
  type: 'test'
  ...
# Subtest: the github repo comes from the project description
ok 69 - the github repo comes from the project description
  ---
  duration_ms: 131.204542
  type: 'test'
  ...
# Subtest: the right columns in an old order
ok 70 - the right columns in an old order
  ---
  duration_ms: 158.614083
  type: 'test'
  ...
# Subtest: an empty To Do beside a Backlog
ok 71 - an empty To Do beside a Backlog
  ---
  duration_ms: 254.4515
  type: 'test'
  ...
# Subtest: the user's own columns
ok 72 - the user's own columns
  ---
  duration_ms: 234.730334
  type: 'test'
  ...
# Subtest: a wrong final flag
ok 73 - a wrong final flag
  ---
  duration_ms: 237.49925
  type: 'test'
  ...
# Subtest: a column in another case is temper's
ok 74 - a column in another case is temper's
  ---
  duration_ms: 135.460167
  type: 'test'
  ...
# Subtest: a board with no columns
ok 75 - a board with no columns
  ---
  duration_ms: 125.894541
  type: 'test'
  ...
# Subtest: a workspace with no boards
ok 76 - a workspace with no boards
  ---
  duration_ms: 95.056167
  type: 'test'
  ...
# Subtest: one unreadable board
ok 77 - one unreadable board
  ---
  duration_ms: 129.87625
  type: 'test'
  ...
# Subtest: check only reads, and only the workspace it is given
ok 78 - check only reads, and only the workspace it is given
  ---
  duration_ms: 119.756
  type: 'test'
  ...
# Subtest: columns-check needs --workspace
ok 79 - columns-check needs --workspace
  ---
  duration_ms: 63.652333
  type: 'test'
  ...
# Subtest: columns-fix arranges a default board and reports what was off
ok 80 - columns-fix arranges a default board and reports what was off
  ---
  duration_ms: 250.591125
  type: 'test'
  ...
# Subtest: after a fix, check finds the board right and a second fix writes nothing
ok 81 - after a fix, check finds the board right and a second fix writes nothing
  ---
  duration_ms: 574.82525
  type: 'test'
  ...
# Subtest: a gap in the positions is not a wrong order
ok 82 - a gap in the positions is not a wrong order
  ---
  duration_ms: 216.85525
  type: 'test'
  ...
# Subtest: a fix touches nothing but columns
ok 83 - a fix touches nothing but columns
  ---
  duration_ms: 114.616917
  type: 'test'
  ...
# Subtest: the user's columns stay after temper's
ok 84 - the user's columns stay after temper's
  ---
  duration_ms: 113.499042
  type: 'test'
  ...
# Subtest: an empty To Do beside a Backlog is kept
ok 85 - an empty To Do beside a Backlog is kept
  ---
  duration_ms: 110.937959
  type: 'test'
  ...
# Subtest: one failing board doesn't stop the others, and a second run finishes it
ok 86 - one failing board doesn't stop the others, and a second run finishes it
  ---
  duration_ms: 655.297875
  type: 'test'
  ...
# Subtest: a board outside the workspace is refused before any write
ok 87 - a board outside the workspace is refused before any write
  ---
  duration_ms: 79.205166
  type: 'test'
  ...
# Subtest: columns-fix needs a list of projects
ok 88 - columns-fix needs a list of projects
  ---
  duration_ms: 181.58175
  type: 'test'
  ...
# Subtest: AI Snr Dev is refused
ok 89 - AI Snr Dev is refused
  ---
  duration_ms: 113.100334
  type: 'test'
  ...
# Subtest: columns-ensure creates the eight columns in order
ok 90 - columns-ensure creates the eight columns in order
  ---
  duration_ms: 147.667334
  type: 'test'
  ...
# Subtest: card-create labels the type and links the parent
ok 91 - card-create labels the type and links the parent
  ---
  duration_ms: 557.490875
  type: 'test'
  ...
# Subtest: card-create refuses an unknown or missing type, names the valid ones, and creates nothing
ok 92 - card-create refuses an unknown or missing type, names the valid ones, and creates nothing
  ---
  duration_ms: 246.517417
  type: 'test'
  ...
# Subtest: a write by task id reads that one card, never the whole board
ok 93 - a write by task id reads that one card, never the whole board
  ---
  duration_ms: 1856.52025
  type: 'test'
  ...
# Subtest: card-move emits a column event and a milestone comment
ok 94 - card-move emits a column event and a milestone comment
  ---
  duration_ms: 668.170125
  type: 'test'
  ...
# Subtest: a card already in the column is neither moved nor logged, and a note is still said
ok 95 - a card already in the column is neither moved nor logged, and a note is still said
  ---
  duration_ms: 545.998167
  type: 'test'
  ...
# Subtest: log lines name the card by its ticket, so one board's \#1 isn't another's
ok 96 - log lines name the card by its ticket, so one board's \#1 isn't another's
  ---
  duration_ms: 546.486917
  type: 'test'
  ...
# Subtest: every card write appends one event line, never a description or comment body
ok 97 - every card write appends one event line, never a description or comment body
  ---
  duration_ms: 1065.457666
  type: 'test'
  ...
# Subtest: next picks lowest Ready card whose blockers are Done
ok 98 - next picks lowest Ready card whose blockers are Done
  ---
  duration_ms: 318.94375
  type: 'test'
  ...
# Subtest: next skips ready-to-land cards
ok 99 - next skips ready-to-land cards
  ---
  duration_ms: 207.535375
  type: 'test'
  ...
# Subtest: next prefers an interrupted In Progress card
ok 100 - next prefers an interrupted In Progress card
  ---
  duration_ms: 210.96525
  type: 'test'
  ...
# Subtest: next returns an epic in Testing
ok 101 - next returns an epic in Testing
  ---
  duration_ms: 205.788291
  type: 'test'
  ...
# Subtest: next resumes In Progress before Ready and never picks In Review
ok 102 - next resumes In Progress before Ready and never picks In Review
  ---
  duration_ms: 309.556833
  type: 'test'
  ...
# Subtest: next treats a card as blocked while its epic has a blocker that is not Done
ok 103 - next treats a card as blocked while its epic has a blocker that is not Done
  ---
  duration_ms: 307.387458
  type: 'test'
  ...
# Subtest: next never picks the Initiative or an epic before Testing
ok 104 - next never picks the Initiative or an epic before Testing
  ---
  duration_ms: 307.139125
  type: 'test'
  ...
# Subtest: next skips an epic In Progress while a child is unfinished, and resumes it once they are Done
ok 105 - next skips an epic In Progress while a child is unfinished, and resumes it once they are Done
  ---
  duration_ms: 310.398625
  type: 'test'
  ...
# Subtest: the workspace verbs take the workspace from --project when --workspace is left out
ok 106 - the workspace verbs take the workspace from --project when --workspace is left out
  ---
  duration_ms: 244.973125
  type: 'test'
  ...
# Subtest: next is not stopped by a Paused initiative with no tree on the board
ok 107 - next is not stopped by a Paused initiative with no tree on the board
  ---
  duration_ms: 208.769042
  type: 'test'
  ...
# Subtest: cards follows pagination
ok 108 - cards follows pagination
  ---
  duration_ms: 211.540416
  type: 'test'
  ...
# Subtest: retries after 429 using Retry-After
ok 109 - retries after 429 using Retry-After
  ---
  duration_ms: 1077.530791
  type: 'test'
  ...
# Subtest: a Kaneo that never answers, or stops mid-body, is a network error once the timeout passes
ok 110 - a Kaneo that never answers, or stops mid-body, is a network error once the timeout passes
  ---
  duration_ms: 405.868792
  type: 'test'
  ...
# Subtest: card-comments lists a card's comments, ours and hand-written
ok 111 - card-comments lists a card's comments, ours and hand-written
  ---
  duration_ms: 309.958125
  type: 'test'
  ...
# Subtest: 401 exits 1 without printing the token
ok 112 - 401 exits 1 without printing the token
  ---
  duration_ms: 71.432917
  type: 'test'
  ...
# Subtest: the token never reaches events.log or request bodies
ok 113 - the token never reaches events.log or request bodies
  ---
  duration_ms: 1475.807292
  type: 'test'
  ...
# Subtest: card-create never sends the token, even in a description or title
ok 114 - card-create never sends the token, even in a description or title
  ---
  duration_ms: 386.657
  type: 'test'
  ...
# Subtest: a ticket whose project key has dashes is parsed by its trailing number
ok 115 - a ticket whose project key has dashes is parsed by its trailing number
  ---
  duration_ms: 1660.720042
  type: 'test'
  ...
# Subtest: a ticket whose project key has digits is found, and another project's ticket is not
ok 116 - a ticket whose project key has digits is found, and another project's ticket is not
  ---
  duration_ms: 875.025292
  type: 'test'
  ...
# Subtest: project-create and project-link refuse a key a ticket can't carry, and change nothing
ok 117 - project-create and project-link refuse a key a ticket can't carry, and change nothing
  ---
  duration_ms: 547.378375
  type: 'test'
  ...
# Subtest: project-create adds the temper columns and the workspace labels, as project-link does
ok 118 - project-create adds the temper columns and the workspace labels, as project-link does
  ---
  duration_ms: 107.834167
  type: 'test'
  ...
# Subtest: project-rename keeps slug, icon and description
ok 119 - project-rename keeps slug, icon and description
  ---
  duration_ms: 185.05725
  type: 'test'
  ...
# Subtest: project-find-grilling returns projects with an initiative in Grilling
ok 120 - project-find-grilling returns projects with an initiative in Grilling
  ---
  duration_ms: 216.147167
  type: 'test'
  ...
# Subtest: every comment carries a temper marker, and only a move carries the move marker
ok 121 - every comment carries a temper marker, and only a move carries the move marker
  ---
  duration_ms: 549.926042
  type: 'test'
  ...
# Subtest: project-link renames To Do to Backlog, adds temper's columns and orders them by flow
ok 122 - project-link renames To Do to Backlog, adds temper's columns and orders them by flow
  ---
  duration_ms: 221.232291
  type: 'test'
  ...
# Subtest: a board already renamed renames nothing
ok 123 - a board already renamed renames nothing
  ---
  duration_ms: 219.997958
  type: 'test'
  ...
# Subtest: project-link keeps a project whose icon is null, and keeps a temper column it already has
ok 124 - project-link keeps a project whose icon is null, and keeps a temper column it already has
  ---
  duration_ms: 107.622917
  type: 'test'
  ...
# Subtest: a project's own final column is left final and reported
ok 125 - a project's own final column is left final and reported
  ---
  duration_ms: 208.569458
  type: 'test'
  ...
# Subtest: a duplicate-named user column marked final is left final and reported under its own name
ok 126 - a duplicate-named user column marked final is left final and reported under its own name
  ---
  duration_ms: 110.520417
  type: 'test'
  ...
# Subtest: project-link with To Do and Backlog keeps To Do after temper's columns and reports it
ok 127 - project-link with To Do and Backlog keeps To Do after temper's columns and reports it
  ---
  duration_ms: 219.963375
  type: 'test'
  ...
# Subtest: column-delete-todo deletes an empty To Do next to a Backlog
ok 128 - column-delete-todo deletes an empty To Do next to a Backlog
  ---
  duration_ms: 107.093625
  type: 'test'
  ...
# Subtest: column-delete-todo refuses a To Do that holds cards
ok 129 - column-delete-todo refuses a To Do that holds cards
  ---
  duration_ms: 109.248083
  type: 'test'
  ...
# Subtest: column-delete-todo refuses when there is no separate Backlog
ok 130 - column-delete-todo refuses when there is no separate Backlog
  ---
  duration_ms: 287.491375
  type: 'test'
  ...
# Subtest: AI Snr Dev cannot delete To Do, nor reorder or add columns
ok 131 - AI Snr Dev cannot delete To Do, nor reorder or add columns
  ---
  duration_ms: 203.327083
  type: 'test'
  ...
# Subtest: column-delete-todo reports Kaneo's 409
ok 132 - column-delete-todo reports Kaneo's 409
  ---
  duration_ms: 112.170958
  type: 'test'
  ...
# Subtest: user columns keep their order after temper's
ok 133 - user columns keep their order after temper's
  ---
  duration_ms: 114.896625
  type: 'test'
  ...
# Subtest: a column named in another case is temper's
ok 134 - a column named in another case is temper's
  ---
  duration_ms: 116.603625
  type: 'test'
  ...
# Subtest: card moves work on both kinds of Backlog
ok 135 - card moves work on both kinds of Backlog
  ---
  duration_ms: 1667.922625
  type: 'test'
  ...
# Subtest: projects lists the workspace's projects
ok 136 - projects lists the workspace's projects
  ---
  duration_ms: 89.601292
  type: 'test'
  ...
# Subtest: next never picks a card in a column temper does not know, nor a card with no type
ok 137 - next never picks a card in a column temper does not know, nor a card with no type
  ---
  duration_ms: 523.906083
  type: 'test'
  ...
# Subtest: card-update sets the title and the description through their own PUT routes
ok 138 - card-update sets the title and the description through their own PUT routes
  ---
  duration_ms: 491.67425
  type: 'test'
  ...
# Subtest: a deferred description is read in full, page by page
ok 139 - a deferred description is read in full, page by page
  ---
  duration_ms: 236.016083
  type: 'test'
  ...
# Subtest: labels spread over related pages are all read
ok 140 - labels spread over related pages are all read
  ---
  duration_ms: 217.504791
  type: 'test'
  ...
# Subtest: a comment longer than Kaneo allows is cut to fit
ok 141 - a comment longer than Kaneo allows is cut to fit
  ---
  duration_ms: 214.870875
  type: 'test'
  ...
# Subtest: linkProject writes the GitHub line and drops old link lines
ok 142 - linkProject writes the GitHub line and drops old link lines
  ---
  duration_ms: 110.068917
  type: 'test'
  ...
# Subtest: linkProject refuses a project linked to another repo
ok 143 - linkProject refuses a project linked to another repo
  ---
  duration_ms: 79.913792
  type: 'test'
  ...
# Subtest: linkProject on the same repo again is a no-op link
ok 144 - linkProject on the same repo again is a no-op link
  ---
  duration_ms: 224.42525
  type: 'test'
  ...
# Subtest: githubRepoOf reads owner/repo from GitHub remotes only
ok 145 - githubRepoOf reads owner/repo from GitHub remotes only
  ---
  duration_ms: 0.378584
  type: 'test'
  ...
# Subtest: listLinkedProjects returns only projects with a GitHub line, across the workspaces it is a member of
ok 146 - listLinkedProjects returns only projects with a GitHub line, across the workspaces it is a member of
  ---
  duration_ms: 120.521042
  type: 'test'
  ...
# Subtest: cards carry their position in the column
ok 147 - cards carry their position in the column
  ---
  duration_ms: 342.673209
  type: 'test'
  ...
# Subtest: projects marks the projects another repo is linked to, with their line
ok 148 - projects marks the projects another repo is linked to, with their line
  ---
  duration_ms: 178.207125
  type: 'test'
  ...
# Subtest: column names match whatever their case and surrounding spaces, for linking and for the loop
ok 149 - column names match whatever their case and surrounding spaces, for linking and for the loop
  ---
  duration_ms: 866.094041
  type: 'test'
  ...
# Subtest: a description whose pages stop advancing is an error, not a loop
ok 150 - a description whose pages stop advancing is an error, not a loop
  ---
  duration_ms: 296.005125
  type: 'test'
  ...
# Subtest: a usage error exits 2 and a failure exits 1
ok 151 - a usage error exits 2 and a failure exits 1
  ---
  duration_ms: 504.438666
  type: 'test'
  ...
# Subtest: go readies the Initiative's Backlog tree, starts the Initiative last, and can run again
ok 152 - go readies the Initiative's Backlog tree, starts the Initiative last, and can run again
  ---
  duration_ms: 1002.628958
  type: 'test'
  ...
# Subtest: go readies a Backlog Chore with no parent that blocks a card in the tree, and leaves the user's own cards
ok 153 - go readies a Backlog Chore with no parent that blocks a card in the tree, and leaves the user's own cards
  ---
  duration_ms: 474.408
  type: 'test'
  ...
# Subtest: project-link creates the ai-snr-dev role with exactly the bot rights and invites the bot email
ok 154 - project-link creates the ai-snr-dev role with exactly the bot rights and invites the bot email
  ---
  duration_ms: 203.207542
  type: 'test'
  ...
# Subtest: project-link run again creates and invites nothing
ok 155 - project-link run again creates and invites nothing
  ---
  duration_ms: 242.508125
  type: 'test'
  ...
# Subtest: project-link skips the invite when the bot is already a member
ok 156 - project-link skips the invite when the bot is already a member
  ---
  duration_ms: 112.593125
  type: 'test'
  ...
# Subtest: project-link leaves a bot already in the workspace with another role as it is, and says the role
ok 157 - project-link leaves a bot already in the workspace with another role as it is, and says the role
  ---
  duration_ms: 113.3885
  type: 'test'
  ...
# Subtest: bot-role changes a member bot to exactly ai-snr-dev, and again changes nothing
ok 158 - bot-role changes a member bot to exactly ai-snr-dev, and again changes nothing
  ---
  duration_ms: 263.198708
  type: 'test'
  ...
# Subtest: bot-role never changes an owner's role, and refuses a bot that isn't a member
ok 159 - bot-role never changes an owner's role, and refuses a bot that isn't a member
  ---
  duration_ms: 228.99975
  type: 'test'
  ...
# Subtest: project-link and bot-role refuse a placeholder bot email before changing anything
ok 160 - project-link and bot-role refuse a placeholder bot email before changing anything
  ---
  duration_ms: 349.735375
  type: 'test'
  ...
# Subtest: addBot takes an invite refused as already a member as nothing to do
ok 161 - addBot takes an invite refused as already a member as nothing to do
  ---
  duration_ms: 0.256333
  type: 'test'
  ...
# Subtest: project-link with no bot email changes no role or member
ok 162 - project-link with no bot email changes no role or member
  ---
  duration_ms: 110.246583
  type: 'test'
  ...
# Subtest: whoSaidGo picks the last non-bot move to Ready, else the creator, else null
ok 163 - whoSaidGo picks the last non-bot move to Ready, else the creator, else null
  ---
  duration_ms: 5.600083
  type: 'test'
  ...
# Subtest: timeEntry posts the card, ISO start and end, and the description
ok 164 - timeEntry posts the card, ISO start and end, and the description
  ---
  duration_ms: 4.8405
  type: 'test'
  ...
# Subtest: timeEntry rejects when Kaneo refuses it
ok 165 - timeEntry rejects when Kaneo refuses it
  ---
  duration_ms: 3.767416
  type: 'test'
  ...
# Subtest: workspaceOwner and addBot read every page of list-members
ok 166 - workspaceOwner and addBot read every page of list-members
  ---
  duration_ms: 6.09925
  type: 'test'
  ...
# Subtest: list-members answered in an unexpected shape names the call
ok 167 - list-members answered in an unexpected shape names the call
  ---
  duration_ms: 0.1335
  type: 'test'
  ...
# Subtest: feat: add x becomes feat(KAN-1): add x with both trailers
ok 168 - feat: add x becomes feat(KAN-1): add x with both trailers
  ---
  duration_ms: 3931.6775
  type: 'test'
  ...
# Subtest: a title with no valid type is refused and says the form
ok 169 - a title with no valid type is refused and says the form
  ---
  duration_ms: 6501.4175
  type: 'test'
  ...
# Subtest: a title already scoped with the ticket is left as it is
ok 170 - a title already scoped with the ticket is left as it is
  ---
  duration_ms: 10007.433583
  type: 'test'
  ...
# Subtest: a title with another scope gets the ticket as its scope
ok 171 - a title with another scope gets the ticket as its scope
  ---
  duration_ms: 9410.379458
  type: 'test'
  ...
# Subtest: fix!: drop y keeps the bang
ok 172 - fix!: drop y keeps the bang
  ---
  duration_ms: 7023.744083
  type: 'test'
  ...
# Subtest: a second session's commit on the same card merges Temper-Sessions without duplicates
ok 173 - a second session's commit on the same card merges Temper-Sessions without duplicates
  ---
  duration_ms: 6259.393917
  type: 'test'
  ...
# Subtest: withTrailers joins an existing final trailer block rather than starting a second
ok 174 - withTrailers joins an existing final trailer block rather than starting a second
  ---
  duration_ms: 0.137
  type: 'test'
  ...
# Subtest: a Claude Co-Authored-By is stripped; the scoped title and temper's trailers stay
ok 175 - a Claude Co-Authored-By is stripped; the scoped title and temper's trailers stay
  ---
  duration_ms: 5866.628625
  type: 'test'
  ...
# Subtest: a Claude co-author in any case is stripped, and a body above it is kept
ok 176 - a Claude co-author in any case is stripped, and a body above it is kept
  ---
  duration_ms: 4896.862
  type: 'test'
  ...
# Subtest: a bare Co-Authored-By: Claude with no email is stripped
ok 177 - a bare Co-Authored-By: Claude with no email is stripped
  ---
  duration_ms: 3450.046375
  type: 'test'
  ...
# Subtest: a person's Co-Authored-By is kept, even one named Claudette
ok 178 - a person's Co-Authored-By is kept, even one named Claudette
  ---
  duration_ms: 2914.102125
  type: 'test'
  ...
# Subtest: a repo's own hooks in .husky/_ still run, and its commit-msg sees the scoped title and trailers
ok 179 - a repo's own hooks in .husky/_ still run, and its commit-msg sees the scoped title and trailers
  ---
  duration_ms: 3074.913292
  type: 'test'
  ...
# Subtest: a repo's own hooks in .git/hooks still run, and its commit-msg sees the scoped title and trailers
ok 180 - a repo's own hooks in .git/hooks still run, and its commit-msg sees the scoped title and trailers
  ---
  duration_ms: 4070.759125
  type: 'test'
  ...
# Subtest: a repo's own commit-msg refusing refuses the commit; temper's refusal comes first
ok 181 - a repo's own commit-msg refusing refuses the commit; temper's refusal comes first
  ---
  duration_ms: 2388.820167
  type: 'test'
  ...
# Subtest: a repo whose hooksPath points at temper's hooks folder does not loop
ok 182 - a repo whose hooksPath points at temper's hooks folder does not loop
  ---
  duration_ms: 2263.091916
  type: 'test'
  ...
# Subtest: a Merge title is left alone but gets trailers, and no TEMPER_CARD leaves any message alone
ok 183 - a Merge title is left alone but gets trailers, and no TEMPER_CARD leaves any message alone
  ---
  duration_ms: 4529.645958
  type: 'test'
  ...
# Subtest: prTitle maps each card type
ok 184 - prTitle maps each card type
  ---
  duration_ms: 0.441958
  type: 'test'
  ...
# Subtest: fixup!, squash! and amend! titles are left alone
ok 185 - fixup!, squash! and amend! titles are left alone
  ---
  duration_ms: 2271.131666
  type: 'test'
  ...
# Subtest: the leak check catches the forms the token rule forbids
ok 186 - the leak check catches the forms the token rule forbids
  ---
  duration_ms: 1.052958
  type: 'test'
  ...
# Subtest: skills/work-kaneo/SKILL.md never puts the Kaneo token in a command or asks for it
ok 187 - skills/work-kaneo/SKILL.md never puts the Kaneo token in a command or asks for it
  ---
  duration_ms: 2.799417
  type: 'test'
  ...
# Subtest: commands/project.md never puts the Kaneo token in a command or asks for it
ok 188 - commands/project.md never puts the Kaneo token in a command or asks for it
  ---
  duration_ms: 0.339125
  type: 'test'
  ...
# Subtest: commands/setup.md never puts the Kaneo token in a command or asks for it
ok 189 - commands/setup.md never puts the Kaneo token in a command or asks for it
  ---
  duration_ms: 2.588625
  type: 'test'
  ...
# Subtest: skills/card/SKILL.md never puts the Kaneo token in a command or asks for it
ok 190 - skills/card/SKILL.md never puts the Kaneo token in a command or asks for it
  ---
  duration_ms: 1.1755
  type: 'test'
  ...
# Subtest: the bot password and the GitHub token are given to temper install, never put in a file by hand
ok 191 - the bot password and the GitHub token are given to temper install, never put in a file by hand
  ---
  duration_ms: 4.75525
  type: 'test'
  ...
# Subtest: removes the project's containers, networks, volumes and images, by label, with plain docker commands
ok 192 - removes the project's containers, networks, volumes and images, by label, with plain docker commands
  ---
  duration_ms: 0.860667
  type: 'test'
  ...
# Subtest: does nothing with a name compose wouldn't make, and finds nothing when docker fails
ok 193 - does nothing with a name compose wouldn't make, and finds nothing when docker fails
  ---
  duration_ms: 0.108916
  type: 'test'
  ...
# Subtest: compose project names are lowercase and per ticket and purpose
ok 194 - compose project names are lowercase and per ticket and purpose
  ---
  duration_ms: 0.071333
  type: 'test'
  ...
# Subtest: a gate runs as a plain command in its cwd
ok 195 - a gate runs as a plain command in its cwd
  ---
  duration_ms: 188.466916
  type: 'test'
  ...
# Subtest: stops at the first failing gate, and prints its output to stderr
ok 196 - stops at the first failing gate, and prints its output to stderr
  ---
  duration_ms: 234.617208
  type: 'test'
  ...
# Subtest: --result-file says how the gates went and names the gate that did not pass
ok 197 - --result-file says how the gates went and names the gate that did not pass
  ---
  duration_ms: 969.782917
  type: 'test'
  ...
# Subtest: temper-gates reads the Gates line and reports each gate
ok 198 - temper-gates reads the Gates line and reports each gate
  ---
  duration_ms: 249.381291
  type: 'test'
  ...
# Subtest: temper-gates with Gates: none passes with no commands
ok 199 - temper-gates with Gates: none passes with no commands
  ---
  duration_ms: 80.63075
  type: 'test'
  ...
# Subtest: --gates runs the given line instead of the cwd's Gates line
ok 200 - --gates runs the given line instead of the cwd's Gates line
  ---
  duration_ms: 307.853708
  type: 'test'
  ...
# Subtest: a gate inherits the environment less the Kaneo variables, and gets its compose project
ok 201 - a gate inherits the environment less the Kaneo variables, and gets its compose project
  ---
  duration_ms: 221.351625
  type: 'test'
  ...
# Subtest: a process a gate started outside its process group is gone once temper-gates exits
ok 202 - a process a gate started outside its process group is gone once temper-gates exits
  ---
  duration_ms: 1331.537833
  type: 'test'
  ...
# Subtest: temper-gates reports a timed-out gate, fails, and what the gate started goes with it
ok 203 - temper-gates reports a timed-out gate, fails, and what the gate started goes with it
  ---
  duration_ms: 1331.59725
  type: 'test'
  ...
# Subtest: SIGTERM to temper-gates stops the gate it is running
ok 204 - SIGTERM to temper-gates stops the gate it is running
  ---
  duration_ms: 854.981667
  type: 'test'
  ...
# Subtest: a signal stops temper-gates with 128 plus its number
ok 205 - a signal stops temper-gates with 128 plus its number
  ---
  duration_ms: 428.620375
  type: 'test'
  ...
# Subtest: --fresh: gates that pass only on what is not committed fail before landing
ok 206 - --fresh: gates that pass only on what is not committed fail before landing
  ---
  duration_ms: 402.807625
  type: 'test'
  ...
# Subtest: --fresh runs the committed Gates line, so a line that installs first passes
ok 207 - --fresh runs the committed Gates line, so a line that installs first passes
  ---
  duration_ms: 347.732458
  type: 'test'
  ...
# Subtest: --fresh clones a linked worktree at its own HEAD
ok 208 - --fresh clones a linked worktree at its own HEAD
  ---
  duration_ms: 306.094792
  type: 'test'
  ...
# Subtest: --fresh refuses a folder with uncommitted changes
ok 209 - --fresh refuses a folder with uncommitted changes
  ---
  duration_ms: 114.069875
  type: 'test'
  ...
# warning: config remote shorthand cannot begin with '/': /private/var/folders/b_/v4n4cpmj15ddvgq5xmp_bcy40000gn/T/temper-githost-LRNPoB/remote.git.url
# warning: config remote shorthand cannot begin with '/': /private/var/folders/b_/v4n4cpmj15ddvgq5xmp_bcy40000gn/T/temper-githost-LRNPoB/remote.git.pushurl
# Subtest: github host: ensureClone makes the clone from the mirror once, on main, and refuses a clone of another repo
ok 210 - github host: ensureClone makes the clone from the mirror once, on main, and refuses a clone of another repo
  ---
  duration_ms: 1087.176125
  type: 'test'
  ...
# Subtest: github host: ensureClone leaves nothing half made when main is missing
ok 211 - github host: ensureClone leaves nothing half made when main is missing
  ---
  duration_ms: 981.529125
  type: 'test'
  ...
# Subtest: github host: ensureClone matches ssh and https urls of one repo
ok 212 - github host: ensureClone matches ssh and https urls of one repo
  ---
  duration_ms: 80.55875
  type: 'test'
  ...
# Subtest: github host: createBranch pushes the remote's own main, never a clone ref a card could write
ok 213 - github host: createBranch pushes the remote's own main, never a clone ref a card could write
  ---
  duration_ms: 1688.759125
  type: 'test'
  ...
# Subtest: github host: pushBranch takes the branch into the mirror and pushes it from there, without force
ok 214 - github host: pushBranch takes the branch into the mirror and pushes it from there, without force
  ---
  duration_ms: 1919.305833
  type: 'test'
  ...
# Subtest: github host: the network git never reads a clone's config: a proxy, a url rewrite or a remote named as the url
ok 215 - github host: the network git never reads a clone's config: a proxy, a url rewrite or a remote named as the url
  ---
  duration_ms: 3932.808542
  type: 'test'
  ...
# Subtest: github host: createBranch takes main from GitHub, not from a remote a clone names by GitHub's url
ok 216 - github host: createBranch takes main from GitHub, not from a remote a clone names by GitHub's url
  ---
  duration_ms: 2923.5895
  type: 'test'
  ...
# Subtest: github host: no hook in a clone runs, from its hooks dir or a core.hooksPath, when the host takes from it
ok 217 - github host: no hook in a clone runs, from its hooks dir or a core.hooksPath, when the host takes from it
  ---
  duration_ms: 2825.742292
  type: 'test'
  ...
# Subtest: github host: a mirror with a proxy in its config is refused before any GitHub call
ok 218 - github host: a mirror with a proxy in its config is refused before any GitHub call
  ---
  duration_ms: 3156.665625
  type: 'test'
  ...
# Subtest: github host: a mirror with a url rewrite in its config is refused, and nothing reaches the rewrite
ok 219 - github host: a mirror with a url rewrite in its config is refused, and nothing reaches the rewrite
  ---
  duration_ms: 2132.525875
  type: 'test'
  ...
# Subtest: github host: a watcher key with a value the watcher never writes is refused
ok 220 - github host: a watcher key with a value the watcher never writes is refused
  ---
  duration_ms: 1954.633125
  type: 'test'
  ...
# Subtest: github host: a mirror planted before the watcher made one is refused, not adopted
ok 221 - github host: a mirror planted before the watcher made one is refused, not adopted
  ---
  duration_ms: 245.260625
  type: 'test'
  ...
# Subtest: github host: a mirror with a objects/info/alternates file is refused
ok 222 - github host: a mirror with a objects/info/alternates file is refused
  ---
  duration_ms: 2111.695917
  type: 'test'
  ...
# Subtest: github host: a mirror with a commondir file is refused
ok 223 - github host: a mirror with a commondir file is refused
  ---
  duration_ms: 1706.509208
  type: 'test'
  ...
# Subtest: github host: a mirror with a gitdir file is refused
ok 224 - github host: a mirror with a gitdir file is refused
  ---
  duration_ms: 2956.22675
  type: 'test'
  ...
# Subtest: github host: a mirror with a info/grafts file is refused
ok 225 - github host: a mirror with a info/grafts file is refused
  ---
  duration_ms: 3222.558791
  type: 'test'
  ...
# Subtest: github host: a mirror reached through a symlink, at the mirror or its owner folder, is refused
ok 226 - github host: a mirror reached through a symlink, at the mirror or its owner folder, is refused
  ---
  duration_ms: 3836.115625
  type: 'test'
  ...
# Subtest: github host: a mirror whose config is a symlink is refused
ok 227 - github host: a mirror whose config is a symlink is refused
  ---
  duration_ms: 1578.033667
  type: 'test'
  ...
# Subtest: github host: openPr sends the body on stdin and returns the number and url
ok 228 - github host: openPr sends the body on stdin and returns the number and url
  ---
  duration_ms: 1671.115792
  type: 'test'
  ...
# Subtest: github host: findPr finds an existing PR for the head, any state
ok 229 - github host: findPr finds an existing PR for the head, any state
  ---
  duration_ms: 1335.611625
  type: 'test'
  ...
# Subtest: github host: prState maps OPEN, MERGED, CLOSED
ok 230 - github host: prState maps OPEN, MERGED, CLOSED
  ---
  duration_ms: 649.052875
  type: 'test'
  ...
# Subtest: github host: checks reads the buckets
ok 231 - github host: checks reads the buckets
  ---
  duration_ms: 1277.105166
  type: 'test'
  ...
# Subtest: github host: failedLog returns the last failed run log tail
ok 232 - github host: failedLog returns the last failed run log tail
  ---
  duration_ms: 1169.593458
  type: 'test'
  ...
# Subtest: github host: failedLog skips newer runs that passed and prefers the PR head
ok 233 - github host: failedLog skips newer runs that passed and prefers the PR head
  ---
  duration_ms: 1105.586208
  type: 'test'
  ...
# Subtest: github host: gh and network git failures are HostErrors; a non-fast-forward push is rejected
ok 234 - github host: gh and network git failures are HostErrors; a non-fast-forward push is rejected
  ---
  duration_ms: 2502.385208
  type: 'test'
  ...
# Subtest: github host: checks reads actions runs and commit statuses on the head commit, never gh pr checks
ok 235 - github host: checks reads actions runs and commit statuses on the head commit, never gh pr checks
  ---
  duration_ms: 1313.961625
  type: 'test'
  ...
# Subtest: github host: checks reads only the newest run of each workflow, and refuses a pr with no head commit
ok 236 - github host: checks reads only the newest run of each workflow, and refuses a pr with no head commit
  ---
  duration_ms: 1909.042834
  type: 'test'
  ...
# Subtest: github host: failedLog survives a log over 1 MiB
ok 237 - github host: failedLog survives a log over 1 MiB
  ---
  duration_ms: 961.171417
  type: 'test'
  ...
# Subtest: github host: openPr and prState refuse output they cannot read
ok 238 - github host: openPr and prState refuse output they cannot read
  ---
  duration_ms: 1229.606084
  type: 'test'
  ...
# Subtest: denies every form of git push, after global options and wrappers too
ok 239 - denies every form of git push, after global options and wrappers too
  ---
  duration_ms: 733.283208
  type: 'test'
  ...
# Subtest: denies git credential in any form, so no session can read a stored token
ok 240 - denies git credential in any form, so no session can read a stored token
  ---
  duration_ms: 300.980917
  type: 'test'
  ...
# Subtest: denies every form of remote rewiring
ok 241 - denies every form of remote rewiring
  ---
  duration_ms: 784.779084
  type: 'test'
  ...
# Subtest: denies a call hidden behind shell flags, wrappers, find -exec and piped shells
ok 242 - denies a call hidden behind shell flags, wrappers, find -exec and piped shells
  ---
  duration_ms: 1407.098417
  type: 'test'
  ...
# Subtest: denies git --config-env of a refused key, glued or separate
ok 243 - denies git --config-env of a refused key, glued or separate
  ---
  duration_ms: 336.468416
  type: 'test'
  ...
# Subtest: denies setting the variables git reads config, credentials or ssh from, before any command
ok 244 - denies setting the variables git reads config, credentials or ssh from, before any command
  ---
  duration_ms: 879.119417
  type: 'test'
  ...
# Subtest: denies changing or dropping the commit hook's environment
ok 245 - denies changing or dropping the commit hook's environment
  ---
  duration_ms: 1534.587625
  type: 'test'
  ...
# Subtest: denies git config writes of aliases and remote URLs in every syntax
ok 246 - denies git config writes of aliases and remote URLs in every syntax
  ---
  duration_ms: 653.616209
  type: 'test'
  ...
# Subtest: denies git config keys that make git run a program, in every syntax
ok 247 - denies git config keys that make git run a program, in every syntax
  ---
  duration_ms: 1936.467
  type: 'test'
  ...
# Subtest: denies writes to config files a later session in the clone would load
ok 248 - denies writes to config files a later session in the clone would load
  ---
  duration_ms: 500.045292
  type: 'test'
  ...
# Subtest: denies gh calls other than the default-branch query
ok 249 - denies gh calls other than the default-branch query
  ---
  duration_ms: 130.06075
  type: 'test'
  ...
# Subtest: denies writes into the clone outside its worktrees
ok 250 - denies writes into the clone outside its worktrees
  ---
  duration_ms: 314.159084
  type: 'test'
  ...
# Subtest: a write to the safety net folder is denied
ok 251 - a write to the safety net folder is denied
  ---
  duration_ms: 321.544708
  type: 'test'
  ...
# Subtest: a write to the watcher state dir is denied
ok 252 - a write to the watcher state dir is denied
  ---
  duration_ms: 254.893666
  type: 'test'
  ...
# Subtest: a write to the watcher's mirrors is denied
ok 253 - a write to the watcher's mirrors is denied
  ---
  duration_ms: 318.096083
  type: 'test'
  ...
# Subtest: a write to where temper prune puts things back from is denied
ok 254 - a write to where temper prune puts things back from is denied
  ---
  duration_ms: 251.382375
  type: 'test'
  ...
# Subtest: a write to the wrappers or the commit hook is denied
ok 255 - a write to the wrappers or the commit hook is denied
  ---
  duration_ms: 377.71575
  type: 'test'
  ...
# Subtest: git commit may not skip the commit-msg hook
ok 256 - git commit may not skip the commit-msg hook
  ---
  duration_ms: 890.71025
  type: 'test'
  ...
# Subtest: denies file-tool writes outside the worktrees and the temp dir
ok 257 - denies file-tool writes outside the worktrees and the temp dir
  ---
  duration_ms: 601.465584
  type: 'test'
  ...
# Subtest: allows file-tool writes in the worktree and the temp dir
ok 258 - allows file-tool writes in the worktree and the temp dir
  ---
  duration_ms: 205.085875
  type: 'test'
  ...
# Subtest: denies the cheap ways to the session's token: its shell variable and a process environment
ok 259 - denies the cheap ways to the session's token: its shell variable and a process environment
  ---
  duration_ms: 657.077333
  type: 'test'
  ...
# Subtest: denies rm aimed outside the card's worktree
ok 260 - denies rm aimed outside the card's worktree
  ---
  duration_ms: 531.845625
  type: 'test'
  ...
# Subtest: denies compose aimed at another project than the card's
ok 261 - denies compose aimed at another project than the card's
  ---
  duration_ms: 749.315292
  type: 'test'
  ...
# Subtest: Monitor and PowerShell commands get the Bash checks
ok 262 - Monitor and PowerShell commands get the Bash checks
  ---
  duration_ms: 264.500916
  type: 'test'
  ...
# Subtest: denies GIT_DIR and --git-dir aimed outside the clone
ok 263 - denies GIT_DIR and --git-dir aimed outside the clone
  ---
  duration_ms: 333.499541
  type: 'test'
  ...
# Subtest: denies cloud and deploy CLIs
ok 264 - denies cloud and deploy CLIs
  ---
  duration_ms: 328.713209
  type: 'test'
  ...
# Subtest: denies Kaneo calls that bypass the adapter
ok 265 - denies Kaneo calls that bypass the adapter
  ---
  duration_ms: 196.266333
  type: 'test'
  ...
# Subtest: denies temper-board verbs about the workspace or other projects, and go
ok 266 - denies temper-board verbs about the workspace or other projects, and go
  ---
  duration_ms: 1084.901792
  type: 'test'
  ...
# Subtest: denies the watcher to a card session, however it is started
ok 267 - denies the watcher to a card session, however it is started
  ---
  duration_ms: 5322.554708
  type: 'test'
  ...
# Subtest: allows temper's helpers, and names that only hold the word
ok 268 - allows temper's helpers, and names that only hold the word
  ---
  duration_ms: 3016.110542
  type: 'test'
  ...
# Subtest: allows ordinary card work
ok 269 - allows ordinary card work
  ---
  duration_ms: 749.260291
  type: 'test'
  ...
# Subtest: malformed input is denied
ok 270 - malformed input is denied
  ---
  duration_ms: 388.8295
  type: 'test'
  ...
# Subtest: denies docker runs that hand a container the host
ok 271 - denies docker runs that hand a container the host
  ---
  duration_ms: 2708.981709
  type: 'test'
  ...
# Subtest: allows the compose lifecycle, named volumes and mounts from the worktree
ok 272 - allows the compose lifecycle, named volumes and mounts from the worktree
  ---
  duration_ms: 877.63225
  type: 'test'
  ...
# Subtest: known pass-throughs the guard does not see
ok 273 - known pass-throughs the guard does not see
  ---
  duration_ms: 328.648583
  type: 'test'
  ...
# Subtest: the guard launcher denies when its body cannot load
ok 274 - the guard launcher denies when its body cannot load
  ---
  duration_ms: 23.365833
  type: 'test'
  ...
# Subtest: hermeticGit refuses a missing, relative or outside target before git runs
ok 275 - hermeticGit refuses a missing, relative or outside target before git runs
  ---
  duration_ms: 12.965208
  type: 'test'
  ...
# Subtest: tempRoot and assertInside accept only paths under one temp root
ok 276 - tempRoot and assertInside accept only paths under one temp root
  ---
  duration_ms: 0.723667
  type: 'test'
  ...
# Subtest: hermeticEnv drops repo-locating git variables, keeps identity, and sets the ceiling
ok 277 - hermeticEnv drops repo-locating git variables, keeps identity, and sets the ceiling
  ---
  duration_ms: 0.498333
  type: 'test'
  ...
# Subtest: an inherited GIT_DIR cannot redirect a test git to another repo
ok 278 - an inherited GIT_DIR cannot redirect a test git to another repo
  ---
  duration_ms: 134.496042
  type: 'test'
  ...
# Subtest: no plain-git leftovers
ok 279 - no plain-git leftovers
  ---
  duration_ms: 132.4735
  type: 'test'
  ...
# Subtest: the fixtures refuse an undefined or outside dir
ok 280 - the fixtures refuse an undefined or outside dir
  ---
  duration_ms: 0.307208
  type: 'test'
  ...
# Subtest: a test's temp folders go when its file ends, one closed to it too, and stay when asked for
ok 281 - a test's temp folders go when its file ends, one closed to it too, and stay when asked for
  ---
  duration_ms: 124.336333
  type: 'test'
  ...
# Subtest: withSession signs in, runs fn, and signs out even when fn throws
ok 282 - withSession signs in, runs fn, and signs out even when fn throws
  ---
  duration_ms: 21.018375
  type: 'test'
  ...
# Subtest: a wrong password is a BotLoginError SIGN_IN, and the password is not in its message
ok 283 - a wrong password is a BotLoginError SIGN_IN, and the password is not in its message
  ---
  duration_ms: 5.108292
  type: 'test'
  ...
# Subtest: a refusal carries Kaneo's status and code, and an error without an answer neither
ok 284 - a refusal carries Kaneo's status and code, and an error without an answer neither
  ---
  duration_ms: 21.223
  type: 'test'
  ...
# Subtest: the session's own token reads Kaneo as the bot, until it ends
ok 285 - the session's own token reads Kaneo as the bot, until it ends
  ---
  duration_ms: 18.008
  type: 'test'
  ...
# Subtest: an unreachable server is a BotLoginError NETWORK
ok 286 - an unreachable server is a BotLoginError NETWORK
  ---
  duration_ms: 0.333917
  type: 'test'
  ...
# Subtest: a sign-in answered 5xx or 429 is a BotLoginError NETWORK, not SIGN_IN
ok 287 - a sign-in answered 5xx or 429 is a BotLoginError NETWORK, not SIGN_IN
  ---
  duration_ms: 0.461166
  type: 'test'
  ...
# Subtest: createKey makes a 1-day key named as given, and the key authenticates REST calls as the bot
ok 288 - createKey makes a 1-day key named as given, and the key authenticates REST calls as the bot
  ---
  duration_ms: 6.027959
  type: 'test'
  ...
# Subtest: a key can't manage keys: Kaneo wants a session
ok 289 - a key can't manage keys: Kaneo wants a session
  ---
  duration_ms: 8.112417
  type: 'test'
  ...
# Subtest: createKey below a day is refused by the server
ok 290 - createKey below a day is refused by the server
  ---
  duration_ms: 2.56825
  type: 'test'
  ...
# Subtest: listKeys and deleteKey see and remove only the bot's keys; a refused delete is REQUEST
ok 291 - listKeys and deleteKey see and remove only the bot's keys; a refused delete is REQUEST
  ---
  duration_ms: 10.089292
  type: 'test'
  ...
# Subtest: an expired key is refused
ok 292 - an expired key is refused
  ---
  duration_ms: 6.287458
  type: 'test'
  ...
# Subtest: listInvites and acceptInvite work for the bot
ok 293 - listInvites and acceptInvite work for the bot
  ---
  duration_ms: 5.335417
  type: 'test'
  ...
# Subtest: listKeys reads every page of { apiKeys, total }
ok 294 - listKeys reads every page of { apiKeys, total }
  ---
  duration_ms: 6.34675
  type: 'test'
  ...
# Subtest: an unexpected answer is a REQUEST error naming the call, not a TypeError
ok 295 - an unexpected answer is a REQUEST error naming the call, not a TypeError
  ---
  duration_ms: 15.301458
  type: 'test'
  ...
# Subtest: a bot whose email is not verified cannot list its invites
ok 296 - a bot whose email is not verified cannot list its invites
  ---
  duration_ms: 4.820209
  type: 'test'
  ...
# Subtest: a watcher start whose key list fails creates no key, so retries leak none
ok 297 - a watcher start whose key list fails creates no key, so retries leak none
  ---
  duration_ms: 7.243458
  type: 'test'
  ...
# Subtest: a key name over 32 characters is refused, as better-auth does by default
ok 298 - a key name over 32 characters is refused, as better-auth does by default
  ---
  duration_ms: 7.385541
  type: 'test'
  ...
# Subtest: key names fit in 32 characters whatever the host or ticket, and `ours` knows only this host's
ok 299 - key names fit in 32 characters whatever the host or ticket, and `ours` knows only this host's
  ---
  duration_ms: 0.563875
  type: 'test'
  ...
# Subtest: a sign-in sends Kaneo's own origin, which better-auth wants once Node's fetch sends Fetch Metadata
ok 300 - a sign-in sends Kaneo's own origin, which better-auth wants once Node's fetch sends Fetch Metadata
  ---
  duration_ms: 3.951625
  type: 'test'
  ...
# Subtest: the fake holds a key to 100 requests a minute, as Kaneo does
ok 301 - the fake holds a key to 100 requests a minute, as Kaneo does
  ---
  duration_ms: 109.410209
  type: 'test'
  ...
# Subtest: the 80th request in a minute waits for the window
ok 302 - the 80th request in a minute waits for the window
  ---
  duration_ms: 2.027458
  type: 'test'
  ...
# Subtest: requests spread over a minute never wait
ok 303 - requests spread over a minute never wait
  ---
  duration_ms: 3.511334
  type: 'test'
  ...
# Subtest: recentRequests counts the last minute
ok 304 - recentRequests counts the last minute
  ---
  duration_ms: 0.131792
  type: 'test'
  ...
# Subtest: a 429 still backs off by retry-after
ok 305 - a 429 still backs off by retry-after
  ---
  duration_ms: 0.126583
  type: 'test'
  ...
# Subtest: the key file lives at ~/.config/temper/kaneo
ok 306 - the key file lives at ~/.config/temper/kaneo
  ---
  duration_ms: 0.518291
  type: 'test'
  ...
# Subtest: reads url and key from a 0600 file
ok 307 - reads url and key from a 0600 file
  ---
  duration_ms: 1.865916
  type: 'test'
  ...
# Subtest: accepts 0400
ok 308 - accepts 0400
  ---
  duration_ms: 0.816833
  type: 'test'
  ...
# Subtest: refuses 0640, 0604 and 0644
ok 309 - refuses 0640, 0604 and 0644
  ---
  duration_ms: 2.596458
  type: 'test'
  ...
# Subtest: judges a symlink by its target
ok 310 - judges a symlink by its target
  ---
  duration_ms: 1.38825
  type: 'test'
  ...
# Subtest: a missing file says how to create it
ok 311 - a missing file says how to create it
  ---
  duration_ms: 0.451917
  type: 'test'
  ...
# Subtest: a file without url= or key= is refused
ok 312 - a file without url= or key= is refused
  ---
  duration_ms: 0.877291
  type: 'test'
  ...
# Subtest: the message never holds the key
ok 313 - the message never holds the key
  ---
  duration_ms: 1.406125
  type: 'test'
  ...
# Subtest: kaneoCredentials prefers the hand-off variables, else the file
ok 314 - kaneoCredentials prefers the hand-off variables, else the file
  ---
  duration_ms: 0.837917
  type: 'test'
  ...
# Subtest: a card session never falls back to the user's key file
ok 315 - a card session never falls back to the user's key file
  ---
  duration_ms: 0.720167
  type: 'test'
  ...
# Subtest: the bot login lives at ~/.config/temper/kaneo-bot and reads url, email, password
ok 316 - the bot login lives at ~/.config/temper/kaneo-bot and reads url, email, password
  ---
  duration_ms: 0.876667
  type: 'test'
  ...
# Subtest: bot login: refused at 0640, 0604 and 0644, accepted at 0600 and 0400
ok 317 - bot login: refused at 0640, 0604 and 0644, accepted at 0600 and 0400
  ---
  duration_ms: 3.880417
  type: 'test'
  ...
# Subtest: bot login: a missing file gives the hidden-prompt hint
ok 318 - bot login: a missing file gives the hidden-prompt hint
  ---
  duration_ms: 0.494875
  type: 'test'
  ...
# Subtest: bot login: a missing email= or password= line is named
ok 319 - bot login: a missing email= or password= line is named
  ---
  duration_ms: 1.541791
  type: 'test'
  ...
# Subtest: bot login: the password never appears in any error message
ok 320 - bot login: the password never appears in any error message
  ---
  duration_ms: 1.074625
  type: 'test'
  ...
# Subtest: readBotEmail returns the bot= line, or null
ok 321 - readBotEmail returns the bot= line, or null
  ---
  duration_ms: 0.851542
  type: 'test'
  ...
# Subtest: readBotEmail refuses a placeholder or malformed bot= line, naming the file
ok 322 - readBotEmail refuses a placeholder or malformed bot= line, naming the file
  ---
  duration_ms: 1.871667
  type: 'test'
  ...
# Subtest: kaneoCredentials reads TEMPER_KANEO_KEY_FILE when set, and re-reads it on every call
ok 323 - kaneoCredentials reads TEMPER_KANEO_KEY_FILE when set, and re-reads it on every call
  ---
  duration_ms: 0.904875
  type: 'test'
  ...
# Subtest: kaneoCredentials refuses a TEMPER_KANEO_KEY_FILE looser than 0600, naming that file
ok 324 - kaneoCredentials refuses a TEMPER_KANEO_KEY_FILE looser than 0600, naming that file
  ---
  duration_ms: 0.734084
  type: 'test'
  ...
# Subtest: temper-board with no env reads the file
ok 325 - temper-board with no env reads the file
  ---
  duration_ms: 206.183417
  type: 'test'
  ...
# Subtest: a ticket is pushed and a PR opened
ok 326 - a ticket is pushed and a PR opened
  ---
  duration_ms: 2883.709209
  type: 'test'
  ...
# Subtest: the PR comment says which temper opened it, and the description only the link
ok 327 - the PR comment says which temper opened it, and the description only the link
  ---
  duration_ms: 9333.420083
  type: 'test'
  ...
# Subtest: the project PR's comment says which temper opened it
ok 328 - the project PR's comment says which temper opened it
  ---
  duration_ms: 1858.141167
  type: 'test'
  ...
# Subtest: an existing open PR for the head is reused
ok 329 - an existing open PR for the head is reused
  ---
  duration_ms: 5924.284458
  type: 'test'
  ...
# Subtest: a red gate sends a ticket back with Land failed
ok 330 - a red gate sends a ticket back with Land failed
  ---
  duration_ms: 5044.517208
  type: 'test'
  ...
# Subtest: the gates get the scratch clone, main's Gates: line and a compose project, and never the Kaneo token
ok 331 - the gates get the scratch clone, main's Gates: line and a compose project, and never the Kaneo token
  ---
  duration_ms: 6180.265792
  type: 'test'
  ...
# Subtest: a stop signal mid-gates leaves the card labelled for the next land, and nothing is pushed
ok 332 - a stop signal mid-gates leaves the card labelled for the next land, and nothing is pushed
  ---
  duration_ms: 4334.860833
  type: 'test'
  ...
# Subtest: repo config that would run a command blocks the land, and nothing is pushed
ok 333 - repo config that would run a command blocks the land, and nothing is pushed
  ---
  duration_ms: 1122.708875
  type: 'test'
  ...
# Subtest: a clone whose origin is not the host's remote blocks the land
ok 334 - a clone whose origin is not the host's remote blocks the land
  ---
  duration_ms: 1577.461375
  type: 'test'
  ...
# Subtest: a labelled ticket in Done or Blocked is skipped and unlabelled
ok 335 - a labelled ticket in Done or Blocked is skipped and unlabelled
  ---
  duration_ms: 2379.886875
  type: 'test'
  ...
# Subtest: a project card's squash commit is conventional and lists every session
ok 336 - a project card's squash commit is conventional and lists every session
  ---
  duration_ms: 3540.470542
  type: 'test'
  ...
# Subtest: a card with no recorded sessions gets no Temper-Sessions line
ok 337 - a card with no recorded sessions gets no Temper-Sessions line
  ---
  duration_ms: 2993.069541
  type: 'test'
  ...
# Subtest: a bug card's PR is a fix
ok 338 - a bug card's PR is a fix
  ---
  duration_ms: 2997.570666
  type: 'test'
  ...
# Subtest: a project card is squash-merged onto the project branch and goes to Done
ok 339 - a project card is squash-merged onto the project branch and goes to Done
  ---
  duration_ms: 4643.756708
  type: 'test'
  ...
# Subtest: a project card already merged is finished, not merged twice
ok 340 - a project card already merged is finished, not merged twice
  ---
  duration_ms: 4538.338583
  type: 'test'
  ...
# Subtest: a rebase conflict with the project branch sends the card back
ok 341 - a rebase conflict with the project branch sends the card back
  ---
  duration_ms: 1926.616708
  type: 'test'
  ...
# Subtest: a project card that changes a file Claude Code loads is Blocked, the project branch untouched
ok 342 - a project card that changes a file Claude Code loads is Blocked, the project branch untouched
  ---
  duration_ms: 2187.537167
  type: 'test'
  ...
# Subtest: an Initiative fix is gated and pushed onto its project branch
ok 343 - an Initiative fix is gated and pushed onto its project branch
  ---
  duration_ms: 2958.660583
  type: 'test'
  ...
# Subtest: openProjectPr opens one PR from the project branch to main
ok 344 - openProjectPr opens one PR from the project branch to main
  ---
  duration_ms: 641.357958
  type: 'test'
  ...
# Subtest: pushes are never forced
ok 345 - pushes are never forced
  ---
  duration_ms: 5694.010666
  type: 'test'
  ...
# Subtest: a card's commits reach GitHub only from the host's mirror, and no hook in the clone runs
ok 346 - a card's commits reach GitHub only from the host's mirror, and no hook in the clone runs
  ---
  duration_ms: 6719.053708
  type: 'test'
  ...
# Subtest: a gate that commits onto the branch is refused, and nothing it made reaches the remote
ok 347 - a gate that commits onto the branch is refused, and nothing it made reaches the remote
  ---
  duration_ms: 2981.238333
  type: 'test'
  ...
# Subtest: a default branch gh cannot tell is a land error, and a labelled Done card is left labelled
ok 348 - a default branch gh cannot tell is a land error, and a labelled Done card is left labelled
  ---
  duration_ms: 460.278667
  type: 'test'
  ...
# Subtest: openProjectPr replaces a closed PR's record with the new one, keeping its fix tries
ok 349 - openProjectPr replaces a closed PR's record with the new one, keeping its fix tries
  ---
  duration_ms: 602.655125
  type: 'test'
  ...
# Subtest: a gh failure while landing leaves the card labelled for the next land, which opens the PR
ok 350 - a gh failure while landing leaves the card labelled for the next land, which opens the PR
  ---
  duration_ms: 2262.800583
  type: 'test'
  ...
# Subtest: a mirror a card session changed leaves the card labelled, and nothing is pushed
ok 351 - a mirror a card session changed leaves the card labelled, and nothing is pushed
  ---
  duration_ms: 482.685709
  type: 'test'
  ...
# Subtest: a project card pushes the squash merge it made, never what the scratch branch holds after
ok 352 - a project card pushes the squash merge it made, never what the scratch branch holds after
  ---
  duration_ms: 1682.520709
  type: 'test'
  ...
# Subtest: a ticket branch left on GitHub by an earlier PR blocks the land with what to do
ok 353 - a ticket branch left on GitHub by an earlier PR blocks the land with what to do
  ---
  duration_ms: 1445.020542
  type: 'test'
  ...
# Subtest: an Initiative fix that merged main in is not blamed for main's .claude changes
ok 354 - an Initiative fix that merged main in is not blamed for main's .claude changes
  ---
  duration_ms: 2280.465125
  type: 'test'
  ...
# Subtest: the lock is taken when free, refused while a live loop holds it, and released only by its holder
ok 355 - the lock is taken when free, refused while a live loop holds it, and released only by its holder
  ---
  duration_ms: 2.404834
  type: 'test'
  ...
# Subtest: a stale lock is replaced, and a corrupt one too
ok 356 - a stale lock is replaced, and a corrupt one too
  ---
  duration_ms: 4.296833
  type: 'test'
  ...
# Subtest: a starter that comes between the making of a file and the writing of it does not take the lock too
ok 357 - a starter that comes between the making of a file and the writing of it does not take the lock too
  ---
  duration_ms: 2.50975
  type: 'test'
  ...
# Subtest: an empty lock file, and what a starter that died left beside it, hold up nobody
ok 358 - an empty lock file, and what a starter that died left beside it, hold up nobody
  ---
  duration_ms: 2.65875
  type: 'test'
  ...
# Subtest: a lock another loop took after this one judged it stale is left to that loop
ok 359 - a lock another loop took after this one judged it stale is left to that loop
  ---
  duration_ms: 2.042583
  type: 'test'
  ...
# Subtest: a takeover file a crashed starter left behind holds up a new one only until it is old
ok 360 - a takeover file a crashed starter left behind holds up a new one only until it is old
  ---
  duration_ms: 33.506166
  type: 'test'
  ...
# Subtest: only a live process started as a watcher holds the lock
ok 361 - only a live process started as a watcher holds the lock
  ---
  duration_ms: 26.258417
  type: 'test'
  ...
# Subtest: only node that runs temper counts as one of its commands
ok 362 - only node that runs temper counts as one of its commands
  ---
  duration_ms: 0.241584
  type: 'test'
  ...
# Subtest: a live process whose command line can not be read holds the lock
ok 363 - a live process whose command line can not be read holds the lock
  ---
  duration_ms: 0.228959
  type: 'test'
  ...
# npm notice
# npm notice New major version of npm available! 10.9.4 -> 12.2.3
# npm notice Changelog: https://github.com/npm/cli/releases/tag/v12.2.3
# npm notice To update run: npm install -g npm@12.2.3
# npm notice
# Subtest: an internal helper runs from inside node_modules
ok 364 - an internal helper runs from inside node_modules
  ---
  duration_ms: 28.475416
  type: 'test'
  ...
# Subtest: the package carries what a card session loads
ok 365 - the package carries what a card session loads
  ---
  duration_ms: 2.873584
  type: 'test'
  ...
# Subtest: the package carries no source, tests or scratch files
ok 366 - the package carries no source, tests or scratch files
  ---
  duration_ms: 0.160584
  type: 'test'
  ...
# Subtest: the compiled guard itself allows and refuses
ok 367 - the compiled guard itself allows and refuses
  ---
  duration_ms: 57.868458
  type: 'test'
  ...
# Subtest: no launcher names a .ts file
ok 368 - no launcher names a .ts file
  ---
  duration_ms: 0.504584
  type: 'test'
  ...
# Subtest: readVersion gives null when the version can not be read
ok 369 - readVersion gives null when the version can not be read
  ---
  duration_ms: 0.730667
  type: 'test'
  ...
# Subtest: temper-preflight still runs as CommonJS and finds its key file loader
ok 370 - temper-preflight still runs as CommonJS and finds its key file loader
  ---
  duration_ms: 45.735083
  type: 'test'
  ...
# Subtest: the plugin folder resolves to dist from the compiled modules
ok 371 - the plugin folder resolves to dist from the compiled modules
  ---
  duration_ms: 4.418709
  type: 'test'
  ...
# Subtest: temper is the only command for the watcher
ok 372 - temper is the only command for the watcher
  ---
  duration_ms: 0.312417
  type: 'test'
  ...
# Subtest: on an old Node every temper command says which one it needs, and loads nothing else
ok 373 - on an old Node every temper command says which one it needs, and loads nothing else
  ---
  duration_ms: 87.921292
  type: 'test'
  ...
# Subtest: what an old Node reads of temper is in syntax it knows
ok 374 - what an old Node reads of temper is in syntax it knows
  ---
  duration_ms: 17.194834
  type: 'test'
  ...
# Subtest: the temper command runs from the unpacked package, as npm links it
ok 375 - the temper command runs from the unpacked package, as npm links it
  ---
  duration_ms: 1159.158
  type: 'test'
  ...
# Subtest: a repo's mirror is a bare repo under the watcher's mirrors folder, apart from its clone
ok 376 - a repo's mirror is a bare repo under the watcher's mirrors folder, apart from its clone
  ---
  duration_ms: 0.555666
  type: 'test'
  ...
# Subtest: mirrorDir refuses what is not owner/repo, as cloneDir does
ok 377 - mirrorDir refuses what is not owner/repo, as cloneDir does
  ---
  duration_ms: 0.282958
  type: 'test'
  ...
# Subtest: sessions.jsonl is a known state file beside events.log
ok 378 - sessions.jsonl is a known state file beside events.log
  ---
  duration_ms: 0.245208
  type: 'test'
  ...
# Subtest: a pause is read back as it was written, and is gone once cleared
ok 379 - a pause is read back as it was written, and is gone once cleared
  ---
  duration_ms: 6.528125
  type: 'test'
  ...
# Subtest: a pause by a command names its process, so a wait whose command died can be told from a live one
ok 380 - a pause by a command names its process, so a wait whose command died can be told from a live one
  ---
  duration_ms: 2.19975
  type: 'test'
  ...
# Subtest: a pause file left by: "sandbox" reads as the user's pause
ok 381 - a pause file left by: "sandbox" reads as the user's pause
  ---
  duration_ms: 0.847625
  type: 'test'
  ...
# Subtest: an unreadable pause file is a pause by the user, with the same start each time it is read
ok 382 - an unreadable pause file is a pause by the user, with the same start each time it is read
  ---
  duration_ms: 8.128041
  type: 'test'
  ...
# Subtest: a pause file that can not be opened is still a pause
ok 383 - a pause file that can not be opened is still a pause
  ---
  duration_ms: 0.68475
  type: 'test'
  ...
# Subtest: macOS is refused, with no way round it; Linux passes
ok 384 - macOS is refused, with no way round it; Linux passes
  ---
  duration_ms: 27.908958
  type: 'test'
  ...
# Subtest: node below 22.21, and 23, are refused with the clear message
ok 385 - node below 22.21, and 23, are refused with the clear message
  ---
  duration_ms: 190.612792
  type: 'test'
  ...
# Subtest: gh below 2.50.0, or none, is refused with how to upgrade
ok 386 - gh below 2.50.0, or none, is refused with how to upgrade
  ---
  duration_ms: 536.144709
  type: 'test'
  ...
# Subtest: creds with no key file and no hand-off variables says how to create the file
ok 387 - creds with no key file and no hand-off variables says how to create the file
  ---
  duration_ms: 183.668417
  type: 'test'
  ...
# Subtest: creds reads the key file, and refuses one others can read
ok 388 - creds reads the key file, and refuses one others can read
  ---
  duration_ms: 143.172959
  type: 'test'
  ...
# Subtest: creds against Kaneo prints only OK, or the HTTP status, and never the token
ok 389 - creds against Kaneo prints only OK, or the HTTP status, and never the token
  ---
  duration_ms: 245.390709
  type: 'test'
  ...
# Subtest: creds goes through HTTP_PROXY when one is set
ok 390 - creds goes through HTTP_PROXY when one is set
  ---
  duration_ms: 139.218125
  type: 'test'
  ...
# Subtest: npm and the plugin share one version
ok 391 - npm and the plugin share one version
  ---
  duration_ms: 1.506458
  type: 'test'
  ...
# Subtest: the package has no runtime dependencies
ok 392 - the package has no runtime dependencies
  ---
  duration_ms: 0.147333
  type: 'test'
  ...
# Subtest: temper-preflight still runs as CommonJS beside a module package
ok 393 - temper-preflight still runs as CommonJS beside a module package
  ---
  duration_ms: 37.929125
  type: 'test'
  ...
# Subtest: an empty store has no records
ok 394 - an empty store has no records
  ---
  duration_ms: 2.696834
  type: 'test'
  ...
# Subtest: track records a pr waiting on ci, and persists it
ok 395 - track records a pr waiting on ci, and persists it
  ---
  duration_ms: 1.28725
  type: 'test'
  ...
# Subtest: tracking a card again keeps its fix tries and waits on ci again
ok 396 - tracking a card again keeps its fix tries and waits on ci again
  ---
  duration_ms: 1.955583
  type: 'test'
  ...
# Subtest: update changes one record, drop removes it
ok 397 - update changes one record, drop removes it
  ---
  duration_ms: 3.31275
  type: 'test'
  ...
# Subtest: the process tree walk finds the root, its descendants, and the runner's ancestors; zombies are left out
ok 398 - the process tree walk finds the root, its descendants, and the runner's ancestors; zombies are left out
  ---
  duration_ms: 0.772875
  type: 'test'
  ...
# Subtest: a reap kills the descendants and the marked processes, never the runner or its ancestors
ok 399 - a reap kills the descendants and the marked processes, never the runner or its ancestors
  ---
  duration_ms: 0.325792
  type: 'test'
  ...
# Subtest: a progress line gets the ticket prefix
ok 400 - a progress line gets the ticket prefix
  ---
  duration_ms: 0.826584
  type: 'test'
  ...
# Subtest: prose mixed with two progress lines gives only the two
ok 401 - prose mixed with two progress lines gives only the two
  ---
  duration_ms: 0.100834
  type: 'test'
  ...
# Subtest: tool use and other events give no lines
ok 402 - tool use and other events give no lines
  ---
  duration_ms: 0.065834
  type: 'test'
  ...
# Subtest: the init event gives the versions of Claude Code and the two plugins
ok 403 - the init event gives the versions of Claude Code and the two plugins
  ---
  duration_ms: 0.137292
  type: 'test'
  ...
# Subtest: a version the init event does not say is null, whatever is there instead
ok 404 - a version the init event does not say is null, whatever is there instead
  ---
  duration_ms: 0.105708
  type: 'test'
  ...
# Subtest: a result event gives usage and done
ok 405 - a result event gives usage and done
  ---
  duration_ms: 0.107667
  type: 'test'
  ...
# Subtest: usage counts cached input tokens as input
ok 406 - usage counts cached input tokens as input
  ---
  duration_ms: 0.106709
  type: 'test'
  ...
# Subtest: a result counts every model in modelUsage, subagents included, and the total cost
ok 407 - a result counts every model in modelUsage, subagents included, and the total cost
  ---
  duration_ms: 0.077792
  type: 'test'
  ...
# Subtest: a result with no modelUsage has no models
ok 408 - a result with no modelUsage has no models
  ---
  duration_ms: 0.197083
  type: 'test'
  ...
# Subtest: without total_cost_usd the cost is the sum of the models' costs
ok 409 - without total_cost_usd the cost is the sum of the models' costs
  ---
  duration_ms: 0.262625
  type: 'test'
  ...
# Subtest: an error result is done but not ok
ok 410 - an error result is done but not ok
  ---
  duration_ms: 0.087541
  type: 'test'
  ...
# Subtest: malformed JSON gives no lines
ok 411 - malformed JSON gives no lines
  ---
  duration_ms: 0.057709
  type: 'test'
  ...
# Subtest: any JSON event is activity, and garbage is not
ok 412 - any JSON event is activity, and garbage is not
  ---
  duration_ms: 0.07025
  type: 'test'
  ...
# Subtest: a patch bump changes only the version in both manifests
ok 413 - a patch bump changes only the version in both manifests
  ---
  duration_ms: 70.132
  type: 'test'
  ...
# Subtest: a minor bump changes only the version in both manifests
ok 414 - a minor bump changes only the version in both manifests
  ---
  duration_ms: 73.759417
  type: 'test'
  ...
# Subtest: a major bump changes only the version in both manifests
ok 415 - a major bump changes only the version in both manifests
  ---
  duration_ms: 58.02875
  type: 'test'
  ...
# Subtest: a bump resets the numbers below it
ok 416 - a bump resets the numbers below it
  ---
  duration_ms: 177.151167
  type: 'test'
  ...
# Subtest: any other argument exits 2 and changes nothing
ok 417 - any other argument exits 2 and changes nothing
  ---
  duration_ms: 268.4485
  type: 'test'
  ...
# Subtest: a bump refuses manifests whose versions differ
ok 418 - a bump refuses manifests whose versions differ
  ---
  duration_ms: 57.27325
  type: 'test'
  ...
# Subtest: a bump refuses a version it can not raise
ok 419 - a bump refuses a version it can not raise
  ---
  duration_ms: 57.914792
  type: 'test'
  ...
# Subtest: a bump stops when the first version in a file is not its own
ok 420 - a bump stops when the first version in a file is not its own
  ---
  duration_ms: 54.591166
  type: 'test'
  ...
# Subtest: the release runs only by hand, offering patch first
ok 421 - the release runs only by hand, offering patch first
  ---
  duration_ms: 2.625375
  type: 'test'
  ...
# Subtest: each job waits for the one before it: main only, CI, version, publish, release
ok 422 - each job waits for the one before it: main only, CI, version, publish, release
  ---
  duration_ms: 2.695708
  type: 'test'
  ...
# Subtest: each job gets only the permissions it needs
ok 423 - each job gets only the permissions it needs
  ---
  duration_ms: 1.114125
  type: 'test'
  ...
# Subtest: only the publish job runs in the environment that npm trusts
ok 424 - only the publish job runs in the environment that npm trusts
  ---
  duration_ms: 0.672416
  type: 'test'
  ...
# Subtest: CI runs on pull requests, as the release waits for it on its version pull request
ok 425 - CI runs on pull requests, as the release waits for it on its version pull request
  ---
  duration_ms: 0.245917
  type: 'test'
  ...
# Subtest: CI can only read the repository
ok 426 - CI can only read the repository
  ---
  duration_ms: 0.19125
  type: 'test'
  ...
# Subtest: no npm token is named
ok 427 - no npm token is named
  ---
  duration_ms: 0.112708
  type: 'test'
  ...
# Subtest: every action is pinned by commit, with its version beside it
ok 428 - every action is pinned by commit, with its version beside it
  ---
  duration_ms: 0.218292
  type: 'test'
  ...
# Subtest: no script holds an expression
ok 429 - no script holds an expression
  ---
  duration_ms: 0.723292
  type: 'test'
  ...
# Subtest: the released commit is tested before it is published, tagged and released
ok 430 - the released commit is tested before it is published, tagged and released
  ---
  duration_ms: 0.807417
  type: 'test'
  ...
# Subtest: the version reaches main through a pull request
ok 431 - the version reaches main through a pull request
  ---
  duration_ms: 3462.591833
  type: 'test'
  ...
# Subtest: the version job approves CI on its pull request and merges once it passes
ok 432 - the version job approves CI on its pull request and merges once it passes
  ---
  duration_ms: 6098.251125
  type: 'test'
  ...
# Subtest: a CI run someone already approved and passed goes straight to the merge
ok 433 - a CI run someone already approved and passed goes straight to the merge
  ---
  duration_ms: 3644.246375
  type: 'test'
  ...
# Subtest: a CI run already under way is watched, not approved or re-run
ok 434 - a CI run already under way is watched, not approved or re-run
  ---
  duration_ms: 5539.087792
  type: 'test'
  ...
# Subtest: a CI run that shows up late is still found
ok 435 - a CI run that shows up late is still found
  ---
  duration_ms: 5395.722917
  type: 'test'
  ...
# Subtest: CI failing on the version pull request stops the release, and running again re-runs it
ok 436 - CI failing on the version pull request stops the release, and running again re-runs it
  ---
  duration_ms: 7435.075125
  type: 'test'
  ...
# Subtest: a CI run GitHub never shows starting again stops the release with a link to it
ok 437 - a CI run GitHub never shows starting again stops the release with a link to it
  ---
  duration_ms: 3993.373375
  type: 'test'
  ...
# Subtest: no CI run on the version pull request stops the release before the merge
ok 438 - no CI run on the version pull request stops the release before the merge
  ---
  duration_ms: 4776.173084
  type: 'test'
  ...
# Subtest: a refused approval says to approve the run by hand, and running again carries on
ok 439 - a refused approval says to approve the run by hand, and running again carries on
  ---
  duration_ms: 3994.531167
  type: 'test'
  ...
# Subtest: a refused re-run says to re-run CI by hand, and running again carries on
ok 440 - a refused re-run says to re-run CI by hand, and running again carries on
  ---
  duration_ms: 4676.4595
  type: 'test'
  ...
# Subtest: a version job run again after it merged gives the same commit
ok 441 - a version job run again after it merged gives the same commit
  ---
  duration_ms: 3855.720458
  type: 'test'
  ...
# Subtest: main moving after CI stops the release before a pull request is made
ok 442 - main moving after CI stops the release before a pull request is made
  ---
  duration_ms: 952.329792
  type: 'test'
  ...
# Subtest: main moving while the pull request merges stops the release
ok 443 - main moving while the pull request merges stops the release
  ---
  duration_ms: 3661.676833
  type: 'test'
  ...
# Subtest: a refused pull request names the setting, and running again carries on
ok 444 - a refused pull request names the setting, and running again carries on
  ---
  duration_ms: 2496.597833
  type: 'test'
  ...
# Subtest: a refused merge says to merge by hand, and running again then carries on
ok 445 - a refused merge says to merge by hand, and running again then carries on
  ---
  duration_ms: 2355.842833
  type: 'test'
  ...
# Subtest: a stale branch with an open pull request gets a new branch and pull request
ok 446 - a stale branch with an open pull request gets a new branch and pull request
  ---
  duration_ms: 2938.894084
  type: 'test'
  ...
# Subtest: a stale branch with no pull request gets a new branch and pull request
ok 447 - a stale branch with no pull request gets a new branch and pull request
  ---
  duration_ms: 1805.583709
  type: 'test'
  ...
# Subtest: an attempt that stopped after closing the stale pull request is carried on
ok 448 - an attempt that stopped after closing the stale pull request is carried on
  ---
  duration_ms: 2432.171083
  type: 'test'
  ...
# Subtest: an attempt that stopped after deleting the stale branch is carried on
ok 449 - an attempt that stopped after deleting the stale branch is carried on
  ---
  duration_ms: 2428.238375
  type: 'test'
  ...
# Subtest: an attempt that stopped after pushing the new branch is carried on
ok 450 - an attempt that stopped after pushing the new branch is carried on
  ---
  duration_ms: 2224.071959
  type: 'test'
  ...
# Subtest: publishing, then publishing again, does each step once
ok 451 - publishing, then publishing again, does each step once
  ---
  duration_ms: 2944.354417
  type: 'test'
  ...
# Subtest: a tag on another commit stops the release before npm gets it
ok 452 - a tag on another commit stops the release before npm gets it
  ---
  duration_ms: 1492.574917
  type: 'test'
  ...
# Subtest: a GitHub that does not answer is not taken for a missing tag
ok 453 - a GitHub that does not answer is not taken for a missing tag
  ---
  duration_ms: 1410.039083
  type: 'test'
  ...
# Subtest: a publish whose tag was never made is finished
ok 454 - a publish whose tag was never made is finished
  ---
  duration_ms: 1565.993167
  type: 'test'
  ...
# Subtest: a version npm has from another commit is not taken for this release
ok 455 - a version npm has from another commit is not taken for this release
  ---
  duration_ms: 1330.881291
  type: 'test'
  ...
# Subtest: a version npm has from no known commit is not taken for this release
ok 456 - a version npm has from no known commit is not taken for this release
  ---
  duration_ms: 1355.569417
  type: 'test'
  ...
# Subtest: a small code change is light, with quality
ok 457 - a small code change is light, with quality
  ---
  duration_ms: 443.11
  type: 'test'
  ...
# Subtest: a card's own .scratch files are not counted or treated as code
ok 458 - a card's own .scratch files are not counted or treated as code
  ---
  duration_ms: 894.42925
  type: 'test'
  ...
# Subtest: over 150 hand-written lines is full
ok 459 - over 150 hand-written lines is full
  ---
  duration_ms: 777.661917
  type: 'test'
  ...
# Subtest: test lines, lockfiles and generated files are not counted
ok 460 - test lines, lockfiles and generated files are not counted
  ---
  duration_ms: 317.999
  type: 'test'
  ...
# Subtest: build/ and dist/ are generated only at the top level
ok 461 - build/ and dist/ are generated only at the top level
  ---
  duration_ms: 672.927042
  type: 'test'
  ...
# Subtest: a branch cannot unmark its own risky paths
ok 462 - a branch cannot unmark its own risky paths
  ---
  duration_ms: 345.518875
  type: 'test'
  ...
# Subtest: a risky path is full whatever its size
ok 463 - a risky path is full whatever its size
  ---
  duration_ms: 345.255083
  type: 'test'
  ...
# Subtest: test-only and config-only diffs get no quality seat
ok 464 - test-only and config-only diffs get no quality seat
  ---
  duration_ms: 991.845958
  type: 'test'
  ...
# Subtest: a whole-branch review already ran: no quality seat
ok 465 - a whole-branch review already ran: no quality seat
  ---
  duration_ms: 347.303916
  type: 'test'
  ...
# Subtest: a reviewed ancestor is the fixed point, and only the fix counts
ok 466 - a reviewed ancestor is the fixed point, and only the fix counts
  ---
  duration_ms: 411.338042
  type: 'test'
  ...
# Subtest: a reviewed sha that is not an ancestor (rebased branch) falls back to the merge-base
ok 467 - a reviewed sha that is not an ancestor (rebased branch) falls back to the merge-base
  ---
  duration_ms: 513.413917
  type: 'test'
  ...
# Subtest: a reviewed value that is no commit falls back to the merge-base
ok 468 - a reviewed value that is no commit falls back to the merge-base
  ---
  duration_ms: 335.039875
  type: 'test'
  ...
# Subtest: Risky paths: none or missing means nothing is risky
ok 469 - Risky paths: none or missing means nothing is risky
  ---
  duration_ms: 845.315584
  type: 'test'
  ...
# Subtest: without origin/<main> it uses the local main, and with neither it throws
ok 470 - without origin/<main> it uses the local main, and with neither it throws
  ---
  duration_ms: 361.927708
  type: 'test'
  ...
# Subtest: riskyPathsValue and riskyGlobs
ok 471 - riskyPathsValue and riskyGlobs
  ---
  duration_ms: 0.085125
  type: 'test'
  ...
# Subtest: matchesGlob
ok 472 - matchesGlob
  ---
  duration_ms: 0.264209
  type: 'test'
  ...
# Subtest: the CLI prints the four lines and --json the object
ok 473 - the CLI prints the four lines and --json the object
  ---
  duration_ms: 554.922209
  type: 'test'
  ...
# Subtest: a branch of only docs is docs only
ok 474 - a branch of only docs is docs only
  ---
  duration_ms: 279.986125
  type: 'test'
  ...
# Subtest: one code file makes it not docs only
ok 475 - one code file makes it not docs only
  ---
  duration_ms: 278.148791
  type: 'test'
  ...
# Subtest: config beside docs is not docs only
ok 476 - config beside docs is not docs only
  ---
  duration_ms: 296.495542
  type: 'test'
  ...
# Subtest: only .scratch changes are not docs only
ok 477 - only .scratch changes are not docs only
  ---
  duration_ms: 284.21375
  type: 'test'
  ...
# Subtest: the CLI prints the docs only line fourth
ok 478 - the CLI prints the docs only line fourth
  ---
  duration_ms: 342.8695
  type: 'test'
  ...
# Subtest: the exact role passes
ok 479 - the exact role passes
  ---
  duration_ms: 46.68675
  type: 'test'
  ...
# Subtest: an extra right is named
ok 480 - an extra right is named
  ---
  duration_ms: 32.581292
  type: 'test'
  ...
# Subtest: a missing right is named
ok 481 - a missing right is named
  ---
  duration_ms: 21.690334
  type: 'test'
  ...
# Subtest: a non-member is refused with every bot right missing
ok 482 - a non-member is refused with every bot right missing
  ---
  duration_ms: 17.73425
  type: 'test'
  ...
# Subtest: the owner's login is refused
ok 483 - the owner's login is refused
  ---
  duration_ms: 11.991333
  type: 'test'
  ...
# Subtest: the fake refuses a card delete and a project update to a role without the right
ok 484 - the fake refuses a card delete and a project update to a role without the right
  ---
  duration_ms: 3.768791
  type: 'test'
  ...
# Subtest: has-permission answered in an unexpected shape names the call
ok 485 - has-permission answered in an unexpected shape names the call
  ---
  duration_ms: 0.378084
  type: 'test'
  ...
# Subtest: every git the watcher runs ignores global and system config, whatever env it is given
ok 486 - every git the watcher runs ignores global and system config, whatever env it is given
  ---
  duration_ms: 236.931875
  type: 'test'
  ...
# Subtest: safeGit ignores replace refs
ok 487 - safeGit ignores replace refs
  ---
  duration_ms: 267.998792
  type: 'test'
  ...
# Subtest: distrustedConfig reports a replace ref and a grafts file
ok 488 - distrustedConfig reports a replace ref and a grafts file
  ---
  duration_ms: 492.780667
  type: 'test'
  ...
# Subtest: distrustedConfig refuses a commondir or gitdir file planted in a main checkout's .git
ok 489 - distrustedConfig refuses a commondir or gitdir file planted in a main checkout's .git
  ---
  duration_ms: 289.555042
  type: 'test'
  ...
# Subtest: distrustedConfig accepts a clone whose origin is the github url
ok 490 - distrustedConfig accepts a clone whose origin is the github url
  ---
  duration_ms: 400.6925
  type: 'test'
  ...
# Subtest: worktreesDirProblem names a .claude or .claude/worktrees that is not a real folder
ok 491 - worktreesDirProblem names a .claude or .claude/worktrees that is not a real folder
  ---
  duration_ms: 118.779333
  type: 'test'
  ...
# Subtest: distrustedConfig names a config key that runs a command
ok 492 - distrustedConfig names a config key that runs a command
  ---
  duration_ms: 161.381709
  type: 'test'
  ...
# Subtest: distrustedConfig names a remote fetch refspec other than the default
ok 493 - distrustedConfig names a remote fetch refspec other than the default
  ---
  duration_ms: 172.130542
  type: 'test'
  ...
# Subtest: distrustedConfig names http config, which would send the watcher's credential through a proxy
ok 494 - distrustedConfig names http config, which would send the watcher's credential through a proxy
  ---
  duration_ms: 505.993667
  type: 'test'
  ...
# Subtest: distrustedConfig names a url for any remote but origin, a github url as its name included
ok 495 - distrustedConfig names a url for any remote but origin, a github url as its name included
  ---
  duration_ms: 305.176916
  type: 'test'
  ...
# Subtest: distrustedConfig names every key that would run a program in the user's own git
ok 496 - distrustedConfig names every key that would run a program in the user's own git
  ---
  duration_ms: 2507.962417
  type: 'test'
  ...
# Subtest: distrustedConfig calls a config too big to read risky, and reads past many replace refs, without failing
ok 497 - distrustedConfig calls a config too big to read risky, and reads past many replace refs, without failing
  ---
  duration_ms: 225.721167
  type: 'test'
  ...
# Subtest: the runner refuses an undefined or blank repo path instead of running git in the cwd
ok 498 - the runner refuses an undefined or blank repo path instead of running git in the cwd
  ---
  duration_ms: 83.140875
  type: 'test'
  ...
# Subtest: a card's branches are named <kind>/<ticket>-<slug>, as the card skill names them
ok 499 - a card's branches are named <kind>/<ticket>-<slug>, as the card skill names them
  ---
  duration_ms: 193.460334
  type: 'test'
  ...
# Subtest: no file in lib/ or bin/ but lib/safe-git.ts starts git itself
ok 500 - no file in lib/ or bin/ but lib/safe-git.ts starts git itself
  ---
  duration_ms: 88.166333
  type: 'test'
  ...
# Subtest: the runner's git env drops an inherited GIT_DIR
ok 501 - the runner's git env drops an inherited GIT_DIR
  ---
  duration_ms: 84.4155
  type: 'test'
  ...
# Subtest: card sessions and gates get no GitHub token and no ssh agent
ok 502 - card sessions and gates get no GitHub token and no ssh agent
  ---
  duration_ms: 99.01625
  type: 'test'
  ...
# Subtest: Safety Net denies the bot login file, and the one it is written to first
ok 503 - Safety Net denies the bot login file, and the one it is written to first
  ---
  duration_ms: 1.776542
  type: 'test'
  ...
# Subtest: writes policy, rule.json and the temper rulebook
ok 504 - writes policy, rule.json and the temper rulebook
  ---
  duration_ms: 2.171167
  type: 'test'
  ...
# Subtest: the hook blocks on failure and pins the version
ok 505 - the hook blocks on failure and pins the version
  ---
  duration_ms: 0.423917
  type: 'test'
  ...
# Subtest: ensureSafetyNet installs once
ok 506 - ensureSafetyNet installs once
  ---
  duration_ms: 675.253334
  type: 'test'
  ...
# Subtest: lists every field
ok 507 - lists every field
  ---
  duration_ms: 1.733459
  type: 'test'
  ...
# Subtest: cuts the file list at 20 and says how many more
ok 508 - cuts the file list at 20 and says how many more
  ---
  duration_ms: 0.778792
  type: 'test'
  ...
# Subtest: says none for no commits and not run for no check
ok 509 - says none for no commits and not run for no check
  ---
  duration_ms: 0.199334
  type: 'test'
  ...
# Subtest: says unknown for a cost and tokens the session never reported, never $0.00
ok 510 - says unknown for a cost and tokens the session never reported, never $0.00
  ---
  duration_ms: 0.095125
  type: 'test'
  ...
# Subtest: checkResult reads the Result of temper's Check verdict comment, and nothing else
ok 511 - checkResult reads the Result of temper's Check verdict comment, and nothing else
  ---
  duration_ms: 0.2295
  type: 'test'
  ...
# Subtest: the tree follows the time line in a code block
ok 512 - the tree follows the time line in a code block
  ---
  duration_ms: 0.415667
  type: 'test'
  ...
# Subtest: a tree note is one line
ok 513 - a tree note is one line
  ---
  duration_ms: 0.079917
  type: 'test'
  ...
# Subtest: no tree, or one with no lines, adds nothing
ok 514 - no tree, or one with no lines, adds nothing
  ---
  duration_ms: 0.168625
  type: 'test'
  ...
# Subtest: the summary follows the tree in its own code block, without its heading
ok 515 - the summary follows the tree in its own code block, without its heading
  ---
  duration_ms: 9.178208
  type: 'test'
  ...
# Subtest: an empty summary adds nothing
ok 516 - an empty summary adds nothing
  ---
  duration_ms: 0.268083
  type: 'test'
  ...
# Subtest: over the limit, the timeline gives way first and the whole tree stays
ok 517 - over the limit, the timeline gives way first and the whole tree stays
  ---
  duration_ms: 64.246834
  type: 'test'
  ...
# Subtest: a 60+ agent build keeps the end-of-session comment under 10,000 characters with both the tree and the summary
ok 518 - a 60+ agent build keeps the end-of-session comment under 10,000 characters with both the tree and the summary
  ---
  duration_ms: 4.075875
  type: 'test'
  ...
# Subtest: the Transcript line links the readable record after the raw parts, or says why it is not attached
ok 519 - the Transcript line links the readable record after the raw parts, or says why it is not attached
  ---
  duration_ms: 0.155625
  type: 'test'
  ...
# Subtest: a cut summary points to the readable record only when it is attached
ok 520 - a cut summary points to the readable record only when it is attached
  ---
  duration_ms: 259.389334
  type: 'test'
  ...
# Subtest: a tree that throws while it is drawn is a note, and the comment is still made
ok 521 - a tree that throws while it is drawn is a note, and the comment is still made
  ---
  duration_ms: 0.121042
  type: 'test'
  ...
# Subtest: appendSession adds one line per call and readSession reads each back
ok 522 - appendSession adds one line per call and readSession reads each back
  ---
  duration_ms: 2.434417
  type: 'test'
  ...
# Subtest: a secret in a record is redacted
ok 523 - a secret in a record is redacted
  ---
  duration_ms: 0.824042
  type: 'test'
  ...
# Subtest: readSession is null for a line that is not a record
ok 524 - readSession is null for a line that is not a record
  ---
  duration_ms: 0.132042
  type: 'test'
  ...
# Subtest: a secret with a quote or a backslash is redacted too
ok 525 - a secret with a quote or a backslash is redacted too
  ---
  duration_ms: 0.859209
  type: 'test'
  ...
# Subtest: sections: the main session first, then the tree depth first, each under its tree line
ok 526 - sections: the main session first, then the tree depth first, each under its tree line
  ---
  duration_ms: 18.784584
  type: 'test'
  ...
# Subtest: lines: calls and results cut at 200, an error result marked, text whole with continuations
ok 527 - lines: calls and results cut at 200, an error result marked, text whole with continuations
  ---
  duration_ms: 5.468833
  type: 'test'
  ...
# Subtest: summary: the five slowest commands, longest first, each timed to its own result
ok 528 - summary: the five slowest commands, longest first, each timed to its own result
  ---
  duration_ms: 5.103959
  type: 'test'
  ...
# Subtest: summary: an Agent call is not a command, however long it takes
ok 529 - summary: an Agent call is not a command, however long it takes
  ---
  duration_ms: 5.35675
  type: 'test'
  ...
# Subtest: summary: a silence over 3 minutes is found, one of 2 minutes is not
ok 530 - summary: a silence over 3 minutes is found, one of 2 minutes is not
  ---
  duration_ms: 11.657792
  type: 'test'
  ...
# Subtest: summary: a gap while a command runs is not a silence
ok 531 - summary: a gap while a command runs is not a silence
  ---
  duration_ms: 4.529
  type: 'test'
  ...
# Subtest: summary: a command with no result is listed as (no result), timed to the log's last event
ok 532 - summary: a command with no result is listed as (no result), timed to the log's last event
  ---
  duration_ms: 4.109541
  type: 'test'
  ...
# Subtest: summary: a gap after a command with no result is still a silence
ok 533 - summary: a gap after a command with no result is still a silence
  ---
  duration_ms: 4.242917
  type: 'test'
  ...
# Subtest: summary: a gap while an Agent call is open is not a silence
ok 534 - summary: a gap while an Agent call is open is not a silence
  ---
  duration_ms: 4.552417
  type: 'test'
  ...
# Subtest: summary: progress lines and commits make the timeline
ok 535 - summary: progress lines and commits make the timeline
  ---
  duration_ms: 5.333208
  type: 'test'
  ...
# Subtest: summary: a command's output is not progress unless temper-gates printed it
ok 536 - summary: a command's output is not progress unless temper-gates printed it
  ---
  duration_ms: 4.52075
  type: 'test'
  ...
# Subtest: summaryLines: none under an empty heading, durations in minutes and seconds
ok 537 - summaryLines: none under an empty heading, durations in minutes and seconds
  ---
  duration_ms: 0.103958
  type: 'test'
  ...
# Subtest: recordText: the file starts with the summary; agent and interleaved views
ok 538 - recordText: the file starts with the summary; agent and interleaved views
  ---
  duration_ms: 5.686709
  type: 'test'
  ...
# Subtest: recordParts: a secret and its JSON-escaped form are redacted, even across a cut
ok 539 - recordParts: a secret and its JSON-escaped form are redacted, even across a cut
  ---
  duration_ms: 4.909375
  type: 'test'
  ...
# Subtest: recordParts: split at event boundaries into named parts that join back whole
ok 540 - recordParts: split at event boundaries into named parts that join back whole
  ---
  duration_ms: 6.482042
  type: 'test'
  ...
# Subtest: recordParts: past 5 parts only the first and last are kept, and part 1 names the cut lines
ok 541 - recordParts: past 5 parts only the first and last are kept, and part 1 names the cut lines
  ---
  duration_ms: 1.187458
  type: 'test'
  ...
# Subtest: recordParts: part 1 holds the cut note within the part size when the summary nearly fills it
ok 542 - recordParts: part 1 holds the cut note within the part size when the summary nearly fills it
  ---
  duration_ms: 1.775541
  type: 'test'
  ...
# Subtest: recordParts: a line longer than a part is cut into parts that each fit and join back whole
ok 543 - recordParts: a line longer than a part is cut into parts that each fit and join back whole
  ---
  duration_ms: 5.036958
  type: 'test'
  ...
# Subtest: recordParts: a cut through a long line never splits a multi-byte character
ok 544 - recordParts: a cut through a long line never splits a multi-byte character
  ---
  duration_ms: 5.68925
  type: 'test'
  ...
# Subtest: recordParts: a record under the limit is one part
ok 545 - recordParts: a record under the limit is one part
  ---
  duration_ms: 7.916667
  type: 'test'
  ...
# Subtest: buildRecord: a broken line mid-file is a format error naming the file
ok 546 - buildRecord: a broken line mid-file is a format error naming the file
  ---
  duration_ms: 4.77425
  type: 'test'
  ...
# Subtest: a session whose pid file can not be written is stopped, as nothing would find it again
ok 547 - a session whose pid file can not be written is stopped, as nothing would find it again
  ---
  duration_ms: 782.667166
  type: 'test'
  ...
# Subtest: a session is running until every process it left is gone
ok 548 - a session is running until every process it left is gone
  ---
  duration_ms: 431.989291
  type: 'test'
  ...
# Subtest: the settings hold the deny rules, the guard hook and Node's proxy setting, and nothing else
ok 549 - the settings hold the deny rules, the guard hook and Node's proxy setting, and nothing else
  ---
  duration_ms: 80.328458
  type: 'test'
  ...
# Subtest: deny rules
ok 550 - deny rules
  ---
  duration_ms: 0.121542
  type: 'test'
  ...
# Subtest: the key file and safety net folder are denied
ok 551 - the key file and safety net folder are denied
  ---
  duration_ms: 0.067417
  type: 'test'
  ...
# Subtest: card settings deny reading the bot login file
ok 552 - card settings deny reading the bot login file
  ---
  duration_ms: 3.579708
  type: 'test'
  ...
# Subtest: settings hold the safety net hook before the temper guard
ok 553 - settings hold the safety net hook before the temper guard
  ---
  duration_ms: 0.184583
  type: 'test'
  ...
# Subtest: session settings refuse a Kaneo URL that does not parse
ok 554 - session settings refuse a Kaneo URL that does not parse
  ---
  duration_ms: 0.231917
  type: 'test'
  ...
# Subtest: hook registration
ok 555 - hook registration
  ---
  duration_ms: 0.09175
  type: 'test'
  ...
# Subtest: the hook command runs with no node on PATH and denies a gh pr call
ok 556 - the hook command runs with no node on PATH and denies a gh pr call
  ---
  duration_ms: 91.918291
  type: 'test'
  ...
# Subtest: the hook command quotes paths with spaces and shell characters
ok 557 - the hook command quotes paths with spaces and shell characters
  ---
  duration_ms: 7.782875
  type: 'test'
  ...
# Subtest: context file holds the watcher facts
ok 558 - context file holds the watcher facts
  ---
  duration_ms: 0.820667
  type: 'test'
  ...
# Subtest: settings never contain the token
ok 559 - settings never contain the token
  ---
  duration_ms: 1.244917
  type: 'test'
  ...
# Subtest: the env file names the compose project and nothing of the token
ok 560 - the env file names the compose project and nothing of the token
  ---
  duration_ms: 0.661709
  type: 'test'
  ...
# Subtest: check keeps the full panel as its default and offers a light one
ok 561 - check keeps the full panel as its default and offers a light one
  ---
  duration_ms: 1.70775
  type: 'test'
  ...
# Subtest: the card skill scales its review to the diff with temper-review-plan
ok 562 - the card skill scales its review to the diff with temper-review-plan
  ---
  duration_ms: 0.727709
  type: 'test'
  ...
# Subtest: the card skill says commit titles are conventional and the hook adds scope and trailers
ok 563 - the card skill says commit titles are conventional and the hook adds scope and trailers
  ---
  duration_ms: 0.190417
  type: 'test'
  ...
# Subtest: the card skill's branch kind for each card type is the type its PR title and commits get
ok 564 - the card skill's branch kind for each card type is the type its PR title and commits get
  ---
  duration_ms: 0.220834
  type: 'test'
  ...
# Subtest: the card skill builds a plan of 3 tasks or fewer inline
ok 565 - the card skill builds a plan of 3 tasks or fewer inline
  ---
  duration_ms: 0.164458
  type: 'test'
  ...
# Subtest: a clean check records its sha, and later fixes are reviewed from it
ok 566 - a clean check records its sha, and later fixes are reviewed from it
  ---
  duration_ms: 0.162583
  type: 'test'
  ...
# Subtest: a check fixed from --reviewed judges the fix against its finding, not the whole spec
ok 567 - a check fixed from --reviewed judges the fix against its finding, not the whole spec
  ---
  duration_ms: 0.197541
  type: 'test'
  ...
# Subtest: the grill writes Constraints and Out of scope on every story, bug and chore
ok 568 - the grill writes Constraints and Out of scope on every story, bug and chore
  ---
  duration_ms: 0.191125
  type: 'test'
  ...
# Subtest: the grill settles whether the app runs or needs a service, and docker follows it
ok 569 - the grill settles whether the app runs or needs a service, and docker follows it
  ---
  duration_ms: 0.335584
  type: 'test'
  ...
# Subtest: the grill can rule out a standard, but never test-first or coverage
ok 570 - the grill can rule out a standard, but never test-first or coverage
  ---
  duration_ms: 0.327625
  type: 'test'
  ...
# Subtest: a card fixes a breach of its constraints or out of scope before landing
ok 571 - a card fixes a breach of its constraints or out of scope before landing
  ---
  duration_ms: 0.864666
  type: 'test'
  ...
# Subtest: the welcome extras are listed, limited, and never a breach
ok 572 - the welcome extras are listed, limited, and never a breach
  ---
  duration_ms: 0.225541
  type: 'test'
  ...
# Subtest: a No Docker card tests the built program directly, under $TMPDIR
ok 573 - a No Docker card tests the built program directly, under $TMPDIR
  ---
  duration_ms: 0.236458
  type: 'test'
  ...
# Subtest: the Epic card carries Constraints, and the service decision is settled for every ask
ok 574 - the Epic card carries Constraints, and the service decision is settled for every ask
  ---
  duration_ms: 0.100042
  type: 'test'
  ...
# Subtest: cards a session creates copy Constraints, and the epic check intent carries them
ok 575 - cards a session creates copy Constraints, and the epic check intent carries them
  ---
  duration_ms: 0.198708
  type: 'test'
  ...
# Subtest: the bug review intent carries Out of scope and Constraints
ok 576 - the bug review intent carries Out of scope and Constraints
  ---
  duration_ms: 0.141708
  type: 'test'
  ...
# Subtest: a breach is judged on what the branch changes, loses to no criterion, and blocks on budget
ok 577 - a breach is judged on what the branch changes, loses to no criterion, and blocks on budget
  ---
  duration_ms: 0.176792
  type: 'test'
  ...
# Subtest: the Gates format example is not compose-only, and compose is conditional
ok 578 - the Gates format example is not compose-only, and compose is conditional
  ---
  duration_ms: 0.223375
  type: 'test'
  ...
# Subtest: ticket and project grill in one numbered batch, each question with a recommendation
ok 579 - ticket and project grill in one numbered batch, each question with a recommendation
  ---
  duration_ms: 0.207875
  type: 'test'
  ...
# Subtest: ticket and project stop on an unlinked repo, and never link it themselves
ok 580 - ticket and project stop on an unlinked repo, and never link it themselves
  ---
  duration_ms: 0.516334
  type: 'test'
  ...
# Subtest: setup links the board and writes both link lines
ok 581 - setup links the board and writes both link lines
  ---
  duration_ms: 0.128042
  type: 'test'
  ...
# Subtest: setup asks for the bot email once and saves it as bot= in the key file
ok 582 - setup asks for the bot email once and saves it as bot= in the key file
  ---
  duration_ms: 0.074
  type: 'test'
  ...
# Subtest: setup recommends no placeholder bot address and refuses example domains
ok 583 - setup recommends no placeholder bot address and refuses example domains
  ---
  duration_ms: 0.280458
  type: 'test'
  ...
# Subtest: setup says a member bot's wrong role and asks before bot-role changes it, never an owner's
ok 584 - setup says a member bot's wrong role and asks before bot-role changes it, never an owner's
  ---
  duration_ms: 0.091708
  type: 'test'
  ...
# Subtest: setup orders the columns and asks before deleting an empty To Do
ok 585 - setup orders the columns and asks before deleting an empty To Do
  ---
  duration_ms: 0.11725
  type: 'test'
  ...
# Subtest: ticket offers Ready at once, and the switch to a project when the ask is too big
ok 586 - ticket offers Ready at once, and the switch to a project when the ask is too big
  ---
  duration_ms: 0.058
  type: 'test'
  ...
# Subtest: the card skill branches from the base it is given and reads the watcher's comments
ok 587 - the card skill branches from the base it is given and reads the watcher's comments
  ---
  duration_ms: 0.220125
  type: 'test'
  ...
# Subtest: a watcher send-back is the fix round: the resumed session posts no second fixes line
ok 588 - a watcher send-back is the fix round: the resumed session posts no second fixes line
  ---
  duration_ms: 0.140958
  type: 'test'
  ...
# Subtest: no command or skill mentions /temper:auto
ok 589 - no command or skill mentions /temper:auto
  ---
  duration_ms: 0.627333
  type: 'test'
  ...
# Subtest: project makes the gates card and the Docker card Stories, and Record the design a Chore
ok 590 - project makes the gates card and the Docker card Stories, and Record the design a Chore
  ---
  duration_ms: 1.350542
  type: 'test'
  ...
# Subtest: no command, skill or the README names temper-watch but as the service and its folders
ok 591 - no command, skill or the README names temper-watch but as the service and its folders
  ---
  duration_ms: 27.910542
  type: 'test'
  ...
# Subtest: the command check catches a command or a flag that temper lacks, wherever it is written
ok 592 - the command check catches a command or a flag that temper lacks, wherever it is written
  ---
  duration_ms: 2032.502459
  type: 'test'
  ...
# Subtest: every temper command and flag that the docs name exists, and the README names every command
ok 593 - every temper command and flag that the docs name exists, and the README names every command
  ---
  duration_ms: 1924.889583
  type: 'test'
  ...
# Subtest: setup ends its board pass by naming how the watcher is installed
ok 594 - setup ends its board pass by naming how the watcher is installed
  ---
  duration_ms: 0.119834
  type: 'test'
  ...
# Subtest: the README's links to its own sections lead somewhere
ok 595 - the README's links to its own sections lead somewhere
  ---
  duration_ms: 0.4175
  type: 'test'
  ...
# Subtest: the README says how to go back from a bad version, and how to withdraw one
ok 596 - the README says how to go back from a bad version, and how to withdraw one
  ---
  duration_ms: 0.204833
  type: 'test'
  ...
# Subtest: the README makes the dependency install step hard to miss, and says how to see the cause
ok 597 - the README makes the dependency install step hard to miss, and says how to see the cause
  ---
  duration_ms: 0.228083
  type: 'test'
  ...
# Subtest: the README says tests skip compose under a No Docker constraint
ok 598 - the README says tests skip compose under a No Docker constraint
  ---
  duration_ms: 0.246
  type: 'test'
  ...
# Subtest: the README documents ticket, project and the temper command, and how to make the key file
ok 599 - the README documents ticket, project and the temper command, and how to make the key file
  ---
  duration_ms: 0.424667
  type: 'test'
  ...
# Subtest: the README has nothing left of /temper:auto and plain git
ok 600 - the README has nothing left of /temper:auto and plain git
  ---
  duration_ms: 0.3245
  type: 'test'
  ...
# Subtest: check skips its first gate run only on the main session's own run of HEAD
ok 601 - check skips its first gate run only on the main session's own run of HEAD
  ---
  duration_ms: 0.092208
  type: 'test'
  ...
# Subtest: a local run's commits and PR title follow the watcher's conventional format
ok 602 - a local run's commits and PR title follow the watcher's conventional format
  ---
  duration_ms: 0.210458
  type: 'test'
  ...
# Subtest: finish skips its re-gate only when git shows nothing but .scratch deletions
ok 603 - finish skips its re-gate only when git shows nothing but .scratch deletions
  ---
  duration_ms: 0.058833
  type: 'test'
  ...
# Subtest: the local build and the card give the plan writer the same check rule, word for word
ok 604 - the local build and the card give the plan writer the same check rule, word for word
  ---
  duration_ms: 0.171958
  type: 'test'
  ...
# Subtest: feature implementers test by reference; the controller runs the gates once at the end
ok 605 - feature implementers test by reference; the controller runs the gates once at the end
  ---
  duration_ms: 0.079167
  type: 'test'
  ...
# Subtest: feature carries the test rule into every implementer's brief
ok 606 - feature carries the test rule into every implementer's brief
  ---
  duration_ms: 0.068916
  type: 'test'
  ...
# Subtest: bug tests by reference while debugging and gates once at the end
ok 607 - bug tests by reference while debugging and gates once at the end
  ---
  duration_ms: 0.050708
  type: 'test'
  ...
# Subtest: feature, bug and refactor keep today's review: full panel, per-task reviewers
ok 608 - feature, bug and refactor keep today's review: full panel, per-task reviewers
  ---
  duration_ms: 0.332209
  type: 'test'
  ...
# Subtest: the README names what brings recognised standards to every workflow
ok 609 - the README names what brings recognised standards to every workflow
  ---
  duration_ms: 0.13125
  type: 'test'
  ...
# Subtest: reshape tests by reference within a step and gates once per step
ok 610 - reshape tests by reference within a step and gates once per step
  ---
  duration_ms: 0.070292
  type: 'test'
  ...
# Subtest: check hands every seat its gate record so seats don't re-run the gates
ok 611 - check hands every seat its gate record so seats don't re-run the gates
  ---
  duration_ms: 0.075791
  type: 'test'
  ...
# Subtest: feature's controller runs the gates once before the final whole-branch review
ok 612 - feature's controller runs the gates once before the final whole-branch review
  ---
  duration_ms: 0.079625
  type: 'test'
  ...
# Subtest: by-reference testing runs only files that name the change; the gate run covers the rest
ok 613 - by-reference testing runs only files that name the change; the gate run covers the rest
  ---
  duration_ms: 0.148333
  type: 'test'
  ...
# Subtest: check skips its first gate run whenever the main session's own run on HEAD is in front of it
ok 614 - check skips its first gate run whenever the main session's own run on HEAD is in front of it
  ---
  duration_ms: 0.072625
  type: 'test'
  ...
# Subtest: the card skill names the one gh call exactly as the guard allows it
ok 615 - the card skill names the one gh call exactly as the guard allows it
  ---
  duration_ms: 0.152292
  type: 'test'
  ...
# Subtest: a resumed wrap-up adds only what the earlier one left out
ok 616 - a resumed wrap-up adds only what the earlier one left out
  ---
  duration_ms: 0.117042
  type: 'test'
  ...
# Subtest: the grills make new code a story or improvement, never a chore, which runs the refactor process
ok 617 - the grills make new code a story or improvement, never a chore, which runs the refactor process
  ---
  duration_ms: 0.275375
  type: 'test'
  ...
# Subtest: the stack-skills skill picks skills from the stack, never from temper.md
ok 618 - the stack-skills skill picks skills from the stack, never from temper.md
  ---
  duration_ms: 0.087375
  type: 'test'
  ...
# Subtest: the architecture reviewer blocks only on conventions and clear-cut structure
ok 619 - the architecture reviewer blocks only on conventions and clear-cut structure
  ---
  duration_ms: 0.123292
  type: 'test'
  ...
# Subtest: check seats Architecture and judges standards against recognised tools and stack skills
ok 620 - check seats Architecture and judges standards against recognised tools and stack skills
  ---
  duration_ms: 0.134625
  type: 'test'
  ...
# Subtest: every writer loads the stack skills before writing code
ok 621 - every writer loads the stack skills before writing code
  ---
  duration_ms: 0.244333
  type: 'test'
  ...
# Subtest: setup loads the standards skill and keeps temper.md free of rules
ok 622 - setup loads the standards skill and keeps temper.md free of rules
  ---
  duration_ms: 0.063417
  type: 'test'
  ...
# Subtest: the standards skill offers recognised tools for empty categories only, in their own pull request
ok 623 - the standards skill offers recognised tools for empty categories only, in their own pull request
  ---
  duration_ms: 0.14925
  type: 'test'
  ...
# Subtest: the project gates chore picks lint, format and type tools as temper:standards does
ok 624 - the project gates chore picks lint, format and type tools as temper:standards does
  ---
  duration_ms: 0.675667
  type: 'test'
  ...
# Subtest: changed-files scripts are POSIX sh, so they run on macOS bash 3.2 and Linux
ok 625 - changed-files scripts are POSIX sh, so they run on macOS bash 3.2 and Linux
  ---
  duration_ms: 4.347375
  type: 'test'
  ...
# Subtest: README explains AI Snr Dev, the kaneo-bot file and the one step done by hand
ok 626 - README explains AI Snr Dev, the kaneo-bot file and the one step done by hand
  ---
  duration_ms: 0.197166
  type: 'test'
  ...
# Subtest: README names conventional titles with the ticket as scope and the trailers
ok 627 - README names conventional titles with the ticket as scope and the trailers
  ---
  duration_ms: 0.147
  type: 'test'
  ...
# Subtest: an Epic's end-state move comes last and it stops its background work
ok 628 - an Epic's end-state move comes last and it stops its background work
  ---
  duration_ms: 0.1735
  type: 'test'
  ...
# Subtest: stack-skills routes tests to superpowers' test-driven-development, judged on the diff
ok 629 - stack-skills routes tests to superpowers' test-driven-development, judged on the diff
  ---
  duration_ms: 0.090417
  type: 'test'
  ...
# Subtest: cleanup treats chore/ branches as temper's
ok 630 - cleanup treats chore/ branches as temper's
  ---
  duration_ms: 0.266459
  type: 'test'
  ...
# Subtest: the card skill runs a docs-only Chore without tests or a live run
ok 631 - the card skill runs a docs-only Chore without tests or a live run
  ---
  duration_ms: 0.114875
  type: 'test'
  ...
# Subtest: card sessions read docs/architecture.md before planning
ok 632 - card sessions read docs/architecture.md before planning
  ---
  duration_ms: 0.159292
  type: 'test'
  ...
# Subtest: every grill section the kinds skill points to exists
ok 633 - every grill section the kinds skill points to exists
  ---
  duration_ms: 0.219708
  type: 'test'
  ...
# Subtest: the four old commands are gone and live on as internal skills
ok 634 - the four old commands are gone and live on as internal skills
  ---
  duration_ms: 0.303625
  type: 'test'
  ...
# Subtest: ticket and project load the kinds skill first
ok 635 - ticket and project load the kinds skill first
  ---
  duration_ms: 0.09025
  type: 'test'
  ...
# Subtest: project asks Design OK? before drafting cards, and records the design first
ok 636 - project asks Design OK? before drafting cards, and records the design first
  ---
  duration_ms: 0.105917
  type: 'test'
  ...
# Subtest: project plans a wide refactor as expand and contract
ok 637 - project plans a wide refactor as expand and contract
  ---
  duration_ms: 0.077417
  type: 'test'
  ...
# Subtest: no file mentions the retired overhaul command
ok 638 - no file mentions the retired overhaul command
  ---
  duration_ms: 30.721834
  type: 'test'
  ...
# Subtest: setup and standards put the install step first in the Gates line
ok 639 - setup and standards put the install step first in the Gates line
  ---
  duration_ms: 0.224125
  type: 'test'
  ...
# Subtest: board picks its mode from the first word and explains itself otherwise
ok 640 - board picks its mode from the first word and explains itself otherwise
  ---
  duration_ms: 0.194916
  type: 'test'
  ...
# Subtest: board check changes nothing before the user answers
ok 641 - board check changes nothing before the user answers
  ---
  duration_ms: 0.07675
  type: 'test'
  ...
# Subtest: board fix arranges only the linked board
ok 642 - board fix arranges only the linked board
  ---
  duration_ms: 0.071333
  type: 'test'
  ...
# Subtest: board asks before deleting an empty To Do
ok 643 - board asks before deleting an empty To Do
  ---
  duration_ms: 0.058166
  type: 'test'
  ...
# Subtest: board does not write the column list out
ok 644 - board does not write the column list out
  ---
  duration_ms: 0.061209
  type: 'test'
  ...
# Subtest: the README documents both board modes
ok 645 - the README documents both board modes
  ---
  duration_ms: 0.175458
  type: 'test'
  ...
# Subtest: neither the board command nor the README says fix asks nothing
ok 646 - neither the board command nor the README says fix asks nothing
  ---
  duration_ms: 0.273584
  type: 'test'
  ...
# Subtest: words after fix change nothing
ok 647 - words after fix change nothing
  ---
  duration_ms: 0.235625
  type: 'test'
  ...
# Subtest: a name that matches several is asked about
ok 648 - a name that matches several is asked about
  ---
  duration_ms: 0.331459
  type: 'test'
  ...
# Subtest: the columns-fix result is explained
ok 649 - the columns-fix result is explained
  ---
  duration_ms: 0.231833
  type: 'test'
  ...
# Subtest: a board command that fails outright stops the run
ok 650 - a board command that fails outright stops the run
  ---
  duration_ms: 0.167208
  type: 'test'
  ...
# Subtest: the card skill budgets name no fixed stall or cost, and count any streamed event
ok 651 - the card skill budgets name no fixed stall or cost, and count any streamed event
  ---
  duration_ms: 0.150167
  type: 'test'
  ...
# Subtest: work picks its route: a typed word, then the Build line, then local
ok 652 - work picks its route: a typed word, then the Build line, then local
  ---
  duration_ms: 0.065167
  type: 'test'
  ...
# Subtest: work resumes only when the whole argument is build
ok 653 - work resumes only when the whole argument is build
  ---
  duration_ms: 0.053583
  type: 'test'
  ...
# Subtest: work asks the kind first on the local route and loads its skill, refusing research and new apps
ok 654 - work asks the kind first on the local route and loads its skill, refusing research and new apps
  ---
  duration_ms: 0.137375
  type: 'test'
  ...
# Subtest: work hands the kaneo route to the work-kaneo skill
ok 655 - work hands the kaneo route to the work-kaneo skill
  ---
  duration_ms: 0.04575
  type: 'test'
  ...
# Subtest: project refuses local before any board call, whatever the Build line, and drops kaneo
ok 656 - project refuses local before any board call, whatever the Build line, and drops kaneo
  ---
  duration_ms: 0.101625
  type: 'test'
  ...
# Subtest: setup always writes the Build line, suggesting local
ok 657 - setup always writes the Build line, suggesting local
  ---
  duration_ms: 0.174459
  type: 'test'
  ...
# Subtest: no shipped file names a removed command
ok 658 - no shipped file names a removed command
  ---
  duration_ms: 1.013834
  type: 'test'
  ...
# Subtest: the README explains the work routes and the Build line
ok 659 - the README explains the work routes and the Build line
  ---
  duration_ms: 0.257333
  type: 'test'
  ...
# Subtest: start's and card's type lists equal TYPES
ok 660 - start's and card's type lists equal TYPES
  ---
  duration_ms: 0.536625
  type: 'test'
  ...
# Subtest: the ticket keeps its exact case in subjects, titles and branches, local and watcher alike
ok 661 - the ticket keeps its exact case in subjects, titles and branches, local and watcher alike
  ---
  duration_ms: 0.178125
  type: 'test'
  ...
# Subtest: the route skills and start name the ticketed branch as well as the plain one
ok 662 - the route skills and start name the ticketed branch as well as the plain one
  ---
  duration_ms: 0.168083
  type: 'test'
  ...
# Subtest: finish's description ends with the template's last section when there is no ticket
ok 663 - finish's description ends with the template's last section when there is no ticket
  ---
  duration_ms: 0.070625
  type: 'test'
  ...
# Subtest: no Claude Code attribution anywhere
ok 664 - no Claude Code attribution anywhere
  ---
  duration_ms: 0.14675
  type: 'test'
  ...
# Subtest: the bug and refactor routes commit the whole scratch folder
ok 665 - the bug and refactor routes commit the whole scratch folder
  ---
  duration_ms: 0.098459
  type: 'test'
  ...
# Subtest: the README's Titles and trailers covers both routes
ok 666 - the README's Titles and trailers covers both routes
  ---
  duration_ms: 0.221
  type: 'test'
  ...
# Subtest: the card tells the plan writer the Gates line runs once, after the last task
ok 667 - the card tells the plan writer the Gates line runs once, after the last task
  ---
  duration_ms: 0.132417
  type: 'test'
  ...
# Subtest: the card controller runs every gate once after the last task, and check reuses it
ok 668 - the card controller runs every gate once after the last task, and check reuses it
  ---
  duration_ms: 0.098584
  type: 'test'
  ...
# Subtest: every card writer checks narrowly; a reshape step keeps its gates
ok 669 - every card writer checks narrowly; a reshape step keeps its gates
  ---
  duration_ms: 0.104542
  type: 'test'
  ...
# Subtest: the watcher's still-running lines are not progress
ok 670 - the watcher's still-running lines are not progress
  ---
  duration_ms: 0.096708
  type: 'test'
  ...
# Subtest: nothing names a removed sandbox piece
ok 671 - nothing names a removed sandbox piece
  ---
  duration_ms: 17.506458
  type: 'test'
  ...
# Subtest: the Gates: value splits on "; " only
ok 672 - the Gates: value splits on "; " only
  ---
  duration_ms: 1.071709
  type: 'test'
  ...
# Subtest: adds up the whole tree, counting each session once
ok 673 - adds up the whole tree, counting each session once
  ---
  duration_ms: 10.109458
  type: 'test'
  ...
# Subtest: an unknown cost is said, never counted as zero
ok 674 - an unknown cost is said, never counted as zero
  ---
  duration_ms: 0.599125
  type: 'test'
  ...
# Subtest: an epic's own sessions are in its subtotal and in the total, once; nested cards count at any depth
ok 675 - an epic's own sessions are in its subtotal and in the total, once; nested cards count at any depth
  ---
  duration_ms: 0.373417
  type: 'test'
  ...
# Subtest: entries a person logged are left out, and a title can't break the table
ok 676 - entries a person logged are left out, and a title can't break the table
  ---
  duration_ms: 0.193375
  type: 'test'
  ...
# Subtest: the section is added once, then replaced in place, and the rest is left alone
ok 677 - the section is added once, then replaced in place, and the rest is left alone
  ---
  duration_ms: 0.646625
  type: 'test'
  ...
# Subtest: missing figures are unknown, and a real zero is zero
ok 678 - missing figures are unknown, and a real zero is zero
  ---
  duration_ms: 0.182875
  type: 'test'
  ...
# Subtest: uploadParts redacts every known secret as [redacted] and gzips
ok 679 - uploadParts redacts every known secret as [redacted] and gzips
  ---
  duration_ms: 3.187292
  type: 'test'
  ...
# Subtest: uploadParts redacts a secret stored JSON-escaped in the transcript
ok 680 - uploadParts redacts a secret stored JSON-escaped in the transcript
  ---
  duration_ms: 1.019791
  type: 'test'
  ...
# Subtest: a file over the limit is split into numbered parts that join back to the gzip
ok 681 - a file over the limit is split into numbered parts that join back to the gzip
  ---
  duration_ms: 9.171416
  type: 'test'
  ...
# Subtest: findTranscript finds the session's file and returns null when there is none
ok 682 - findTranscript finds the session's file and returns null when there is none
  ---
  duration_ms: 2.376458
  type: 'test'
  ...
# Subtest: keepTranscript copies it to transcripts/<ticket>/<session id>.jsonl
ok 683 - keepTranscript copies it to transcripts/<ticket>/<session id>.jsonl
  ---
  duration_ms: 1.241958
  type: 'test'
  ...
# Subtest: keepTranscript also copies the subagents' transcripts, and is fine with none
ok 684 - keepTranscript also copies the subagents' transcripts, and is fine with none
  ---
  duration_ms: 3.512292
  type: 'test'
  ...
# Subtest: keepTranscript copies the agents' meta files, so the kept copy reads as the same tree
ok 685 - keepTranscript copies the agents' meta files, so the kept copy reads as the same tree
  ---
  duration_ms: 8.255041
  type: 'test'
  ...
# Subtest: keepTranscript does not copy a meta file that is a symlink
ok 686 - keepTranscript does not copy a meta file that is a symlink
  ---
  duration_ms: 1.042458
  type: 'test'
  ...
# Subtest: transcriptUsage counts each message once, by its last copy
ok 687 - transcriptUsage counts each message once, by its last copy
  ---
  duration_ms: 1.668875
  type: 'test'
  ...
# Subtest: transcriptUsage adds the subagents' transcripts, per model
ok 688 - transcriptUsage adds the subagents' transcripts, per model
  ---
  duration_ms: 1.090334
  type: 'test'
  ...
# Subtest: transcriptUsage skips lines that are not JSON or lack usage or model, and is null with nothing to count
ok 689 - transcriptUsage skips lines that are not JSON or lack usage or model, and is null with nothing to count
  ---
  duration_ms: 0.826417
  type: 'test'
  ...
# Subtest: transcriptUsage skips a subagent entry it cannot read, and any file that is not agent-*.jsonl
ok 690 - transcriptUsage skips a subagent entry it cannot read, and any file that is not agent-*.jsonl
  ---
  duration_ms: 0.797834
  type: 'test'
  ...
# Subtest: keepTranscript copies only agent-*.jsonl from the subagents folder
ok 691 - keepTranscript copies only agent-*.jsonl from the subagents folder
  ---
  duration_ms: 1.131166
  type: 'test'
  ...
# Subtest: transcriptUsage skips a symlink or FIFO named like a subagent file, without hanging
ok 692 - transcriptUsage skips a symlink or FIFO named like a subagent file, without hanging
  ---
  duration_ms: 5.600917
  type: 'test'
  ...
# Subtest: keepTranscript copies only regular subagent files
ok 693 - keepTranscript copies only regular subagent files
  ---
  duration_ms: 6.186958
  type: 'test'
  ...
# Subtest: a main transcript that is a symlink is refused by both functions
ok 694 - a main transcript that is a symlink is refused by both functions
  ---
  duration_ms: 0.633084
  type: 'test'
  ...
# Subtest: merged goes to Done and cleans up
ok 695 - merged goes to Done and cleans up
  ---
  duration_ms: 2389.008584
  type: 'test'
  ...
# Subtest: merged while pending goes to Done
ok 696 - merged while pending goes to Done
  ---
  duration_ms: 2163.969916
  type: 'test'
  ...
# Subtest: closed unmerged goes to Backlog
ok 697 - closed unmerged goes to Backlog
  ---
  duration_ms: 5160.014416
  type: 'test'
  ...
# Subtest: green moves to In Review with the link
ok 698 - green moves to In Review with the link
  ---
  duration_ms: 3900.817458
  type: 'test'
  ...
# Subtest: a freshly landed In Progress ticket moves to In Review on green
ok 699 - a freshly landed In Progress ticket moves to In Review on green
  ---
  duration_ms: 4465.406917
  type: 'test'
  ...
# Subtest: no checks moves to In Review only when seen twice running
ok 700 - no checks moves to In Review only when seen twice running
  ---
  duration_ms: 3020.493583
  type: 'test'
  ...
# Subtest: a checks result between two empty ones starts the count again
ok 701 - a checks result between two empty ones starts the count again
  ---
  duration_ms: 3824.105625
  type: 'test'
  ...
# Subtest: a push starts the empty-checks count again
ok 702 - a push starts the empty-checks count again
  ---
  duration_ms: 7109.918292
  type: 'test'
  ...
# Subtest: pending waits
ok 703 - pending waits
  ---
  duration_ms: 2849.007458
  type: 'test'
  ...
# Subtest: red posts the failed log and asks for a fix; the third red blocks
ok 704 - red posts the failed log and asks for a fix; the third red blocks
  ---
  duration_ms: 2977.938625
  type: 'test'
  ...
# Subtest: main moved merges main in and pushes without force
ok 705 - main moved merges main in and pushes without force
  ---
  duration_ms: 3433.497084
  type: 'test'
  ...
# Subtest: a blocked PR is still followed to Done
ok 706 - a blocked PR is still followed to Done
  ---
  duration_ms: 2804.541792
  type: 'test'
  ...
# Subtest: a conflict comments the files and moves to In Progress
ok 707 - a conflict comments the files and moves to In Progress
  ---
  duration_ms: 3131.037083
  type: 'test'
  ...
# Subtest: a conflict on a card already In Progress leaves it there, with no move logged
ok 708 - a conflict on a card already In Progress leaves it there, with no move logged
  ---
  duration_ms: 3709.876541
  type: 'test'
  ...
# Subtest: upkeep leaves a card being fixed alone (phase fixing)
ok 709 - upkeep leaves a card being fixed alone (phase fixing)
  ---
  duration_ms: 1652.286417
  type: 'test'
  ...
# Subtest: a card labelled ready-to-land is left alone
ok 710 - a card labelled ready-to-land is left alone
  ---
  duration_ms: 1932.428167
  type: 'test'
  ...
# Subtest: the project PR's top card follows the same rules
ok 711 - the project PR's top card follows the same rules
  ---
  duration_ms: 2920.568833
  type: 'test'
  ...
# Subtest: a watcher cycle with node only on an fnm-style PATH runs the card, its hook and the board
ok 712 - a watcher cycle with node only on an fnm-style PATH runs the card, its hook and the board
  ---
  duration_ms: 14725.678292
  type: 'test'
  ...
# Subtest: landing runs the gates through temper-gates with node only on the fnm-style PATH
ok 713 - landing runs the gates through temper-gates with node only on the fnm-style PATH
  ---
  duration_ms: 16320.506833
  type: 'test'
  ...
# Subtest: no argument says it is on when watch.json has no autoUpdate
ok 714 - no argument says it is on when watch.json has no autoUpdate
  ---
  duration_ms: 766.747083
  type: 'test'
  ...
# Subtest: off writes the setting, keeps the other settings, removes the timer and logs it
ok 715 - off writes the setting, keeps the other settings, removes the timer and logs it
  ---
  duration_ms: 84.043833
  type: 'test'
  ...
# Subtest: on writes the setting, creates and enables the timer and logs it
ok 716 - on writes the setting, creates and enables the timer and logs it
  ---
  duration_ms: 44.264792
  type: 'test'
  ...
# Subtest: on without a watcher writes the setting and says install sets up the timer
ok 717 - on without a watcher writes the setting and says install sets up the timer
  ---
  duration_ms: 4.065459
  type: 'test'
  ...
# Subtest: already on with the timer there changes nothing
ok 718 - already on with the timer there changes nothing
  ---
  duration_ms: 82.356125
  type: 'test'
  ...
# Subtest: on again with the timer missing puts it back
ok 719 - on again with the timer missing puts it back
  ---
  duration_ms: 42.593875
  type: 'test'
  ...
# Subtest: a bad argument is wrong usage (exit 2)
ok 720 - a bad argument is wrong usage (exit 2)
  ---
  duration_ms: 51.516
  type: 'test'
  ...
# Subtest: an unreadable watch.json changes nothing
ok 721 - an unreadable watch.json changes nothing
  ---
  duration_ms: 14.663375
  type: 'test'
  ...
# Subtest: a linked watch.json changes nothing
ok 722 - a linked watch.json changes nothing
  ---
  duration_ms: 12.807
  type: 'test'
  ...
# Subtest: every key auto-update writes to watch.json is one temper knows
ok 723 - every key auto-update writes to watch.json is one temper knows
  ---
  duration_ms: 15.036833
  type: 'test'
  ...
# Subtest: with no argument it lists what the bot can see and what is watched
ok 724 - with no argument it lists what the bot can see and what is watched
  ---
  duration_ms: 929.131708
  type: 'test'
  ...
# Subtest: with no argument, an entry that matches nothing is printed and the exit is 1
ok 725 - with no argument, an entry that matches nothing is printed and the exit is 1
  ---
  duration_ms: 25.568083
  type: 'test'
  ...
# Subtest: with no argument, a watch.json that cannot be read is said
ok 726 - with no argument, a watch.json that cannot be read is said
  ---
  duration_ms: 24.918083
  type: 'test'
  ...
# Subtest: it saves a list and keeps other settings
ok 727 - it saves a list and keeps other settings
  ---
  duration_ms: 29.735666
  type: 'test'
  ...
# Subtest: a missing watch.json is made, for the watcher alone
ok 728 - a missing watch.json is made, for the watcher alone
  ---
  duration_ms: 31.325
  type: 'test'
  ...
# Subtest: a bad entry is refused and nothing is written
ok 729 - a bad entry is refused and nothing is written
  ---
  duration_ms: 24.498834
  type: 'test'
  ...
# Subtest: a malformed entry is refused
ok 730 - a malformed entry is refused
  ---
  duration_ms: 26.349417
  type: 'test'
  ...
# Subtest: dropping a board with unfinished cards warns and asks
ok 731 - dropping a board with unfinished cards warns and asks
  ---
  duration_ms: 105.414
  type: 'test'
  ...
# Subtest: dropping a board from all boards counts what each one has
ok 732 - dropping a board from all boards counts what each one has
  ---
  duration_ms: 30.75225
  type: 'test'
  ...
# Subtest: dropping a board with no unfinished cards does not ask
ok 733 - dropping a board with no unfinished cards does not ask
  ---
  duration_ms: 26.090583
  type: 'test'
  ...
# Subtest: a wrong watch key is replaced, with no boards counted as watched
ok 734 - a wrong watch key is replaced, with no boards counted as watched
  ---
  duration_ms: 25.748625
  type: 'test'
  ...
# Subtest: a card count that fails is said, and the save is still asked about
ok 735 - a card count that fails is said, and the save is still asked about
  ---
  duration_ms: 50.762458
  type: 'test'
  ...
# Subtest: the same list again changes nothing
ok 736 - the same list again changes nothing
  ---
  duration_ms: 28.1505
  type: 'test'
  ...
# Subtest: --all removes the key
ok 737 - --all removes the key
  ---
  duration_ms: 24.429583
  type: 'test'
  ...
# Subtest: --all when nothing is set says so
ok 738 - --all when nothing is set says so
  ---
  duration_ms: 52.742542
  type: 'test'
  ...
# Subtest: --all removes a watch key that is wrong
ok 739 - --all removes a watch key that is wrong
  ---
  duration_ms: 27.207792
  type: 'test'
  ...
# Subtest: --all refuses a watch.json that is wrong elsewhere
ok 740 - --all refuses a watch.json that is wrong elsewhere
  ---
  duration_ms: 70.5205
  type: 'test'
  ...
# Subtest: --all refuses an unknown key even when watch is wrong too
ok 741 - --all refuses an unknown key even when watch is wrong too
  ---
  duration_ms: 25.150959
  type: 'test'
  ...
# Subtest: --all with entries is wrong usage
ok 742 - --all with entries is wrong usage
  ---
  duration_ms: 25.726917
  type: 'test'
  ...
# Subtest: a linked watch.json is refused
ok 743 - a linked watch.json is refused
  ---
  duration_ms: 24.452083
  type: 'test'
  ...
# Subtest: a wrong watch key does not stop a new list, but a wrong file does
ok 744 - a wrong watch key does not stop a new list, but a wrong file does
  ---
  duration_ms: 58.059375
  type: 'test'
  ...
# Subtest: Kaneo unreadable is said and nothing is written
ok 745 - Kaneo unreadable is said and nothing is written
  ---
  duration_ms: 48.20075
  type: 'test'
  ...
# Subtest: the help says how entries are written
ok 746 - the help says how entries are written
  ---
  duration_ms: 22.849834
  type: 'test'
  ...
# Subtest: every key boards writes to watch.json is one temper knows
ok 747 - every key boards writes to watch.json is one temper knows
  ---
  duration_ms: 27.4955
  type: 'test'
  ...
# Subtest: card builds come from card state, running from status and sessions.jsonl
ok 748 - card builds come from card state, running from status and sessions.jsonl
  ---
  duration_ms: 10.446833
  type: 'test'
  ...
# Subtest: finished card read from the kept transcript
ok 749 - finished card read from the kept transcript
  ---
  duration_ms: 1.349916
  type: 'test'
  ...
# Subtest: a card session with no file anywhere is left out
ok 750 - a card session with no file anywhere is left out
  ---
  duration_ms: 0.968042
  type: 'test'
  ...
# Subtest: local builds are this repo and its worktrees only
ok 751 - local builds are this repo and its worktrees only
  ---
  duration_ms: 11.222833
  type: 'test'
  ...
# Subtest: local build label is the last gitBranch, else ?
ok 752 - local build label is the last gitBranch, else ?
  ---
  duration_ms: 2.818417
  type: 'test'
  ...
# Subtest: local build running by recent write
ok 753 - local build running by recent write
  ---
  duration_ms: 7.897542
  type: 'test'
  ...
# Subtest: local build running by an open tool call within a day
ok 754 - local build running by an open tool call within a day
  ---
  duration_ms: 5.290417
  type: 'test'
  ...
# Subtest: recent builds are the 20 newest first
ok 755 - recent builds are the 20 newest first
  ---
  duration_ms: 0.115375
  type: 'test'
  ...
# Subtest: isLocalRunning matches the listing for one session
ok 756 - isLocalRunning matches the listing for one session
  ---
  duration_ms: 12.127167
  type: 'test'
  ...
# Subtest: isCardRunning turns false once sessions.jsonl has the session line
ok 757 - isCardRunning turns false once sessions.jsonl has the session line
  ---
  duration_ms: 1.622625
  type: 'test'
  ...
# Subtest: pause keeps the watcher from starting cards, and names the one still finishing
ok 758 - pause keeps the watcher from starting cards, and names the one still finishing
  ---
  duration_ms: 968.472542
  type: 'test'
  ...
# Subtest: a second pause keeps the time of the first
ok 759 - a second pause keeps the time of the first
  ---
  duration_ms: 86.046666
  type: 'test'
  ...
# Subtest: pausing while another command has the watcher paused makes the pause the user's, from the same time
ok 760 - pausing while another command has the watcher paused makes the pause the user's, from the same time
  ---
  duration_ms: 65.307875
  type: 'test'
  ...
# Subtest: pause and resume on a watcher that is off say so
ok 761 - pause and resume on a watcher that is off say so
  ---
  duration_ms: 91.276875
  type: 'test'
  ...
# Subtest: resume ends a pause, and says when there is none
ok 762 - resume ends a pause, and says when there is none
  ---
  duration_ms: 83.82625
  type: 'test'
  ...
# Subtest: stop asks before it cuts a card off, and No leaves the service running
ok 763 - stop asks before it cuts a card off, and No leaves the service running
  ---
  duration_ms: 73.456958
  type: 'test'
  ...
# Subtest: stop with a Yes switches the watcher off for good, and the card waits for start
ok 764 - stop with a Yes switches the watcher off for good, and the card waits for start
  ---
  duration_ms: 96.075834
  type: 'test'
  ...
# Subtest: Ctrl-C at the question stops nothing
ok 765 - Ctrl-C at the question stops nothing
  ---
  duration_ms: 65.744958
  type: 'test'
  ...
# Subtest: stop without a terminal refuses to cut a card off
ok 766 - stop without a terminal refuses to cut a card off
  ---
  duration_ms: 63.444458
  type: 'test'
  ...
# Subtest: stop asks nothing when there is no card to cut off
ok 767 - stop asks nothing when there is no card to cut off
  ---
  duration_ms: 318.208458
  type: 'test'
  ...
# Subtest: stop asks between two automatic restarts too
ok 768 - stop asks between two automatic restarts too
  ---
  duration_ms: 64.889583
  type: 'test'
  ...
# Subtest: stop with no watcher installed has nothing to do
ok 769 - stop with no watcher installed has nothing to do
  ---
  duration_ms: 1.4935
  type: 'test'
  ...
# Subtest: start undoes stop, and is safe to run twice
ok 770 - start undoes stop, and is safe to run twice
  ---
  duration_ms: 283.075625
  type: 'test'
  ...
# Subtest: start on a paused watcher says it is still paused, and how to resume
ok 771 - start on a paused watcher says it is still paused, and how to resume
  ---
  duration_ms: 211.378292
  type: 'test'
  ...
# Subtest: start renews a service file that differs, so that another version of temper runs as its own
ok 772 - start renews a service file that differs, so that another version of temper runs as its own
  ---
  duration_ms: 506.054291
  type: 'test'
  ...
# Subtest: start still switches the watcher on when its service file can not be renewed
ok 773 - start still switches the watcher on when its service file can not be renewed
  ---
  duration_ms: 22.819625
  type: 'test'
  ...
# Subtest: start leaves another copy's service file as it is, and says which copy runs
ok 774 - start leaves another copy's service file as it is, and says which copy runs
  ---
  duration_ms: 150.844042
  type: 'test'
  ...
# Subtest: start with no unit says to install
ok 775 - start with no unit says to install
  ---
  duration_ms: 0.911834
  type: 'test'
  ...
# Subtest: a switch that systemd refuses is reported, and nothing claims to have worked
ok 776 - a switch that systemd refuses is reported, and nothing claims to have worked
  ---
  duration_ms: 2698.00975
  type: 'test'
  ...
# Subtest: when systemctl can not answer, every switch says why and how to fix it, and changes nothing
ok 777 - when systemctl can not answer, every switch says why and how to fix it, and changes nothing
  ---
  duration_ms: 243.983208
  type: 'test'
  ...
# Subtest: resume and start refuse while another command is at work, and stop and pause do not
ok 778 - resume and start refuse while another command is at work, and stop and pause do not
  ---
  duration_ms: 1061.775958
  type: 'test'
  ...
# Subtest: a command's pause is left behind once its command has ended, whoever holds the lock then
ok 779 - a command's pause is left behind once its command has ended, whoever holds the lock then
  ---
  duration_ms: 20.685792
  type: 'test'
  ...
# Subtest: stopping while a pull request is being opened says that, not that the card is being built
ok 780 - stopping while a pull request is being opened says that, not that the card is being built
  ---
  duration_ms: 137.05825
  type: 'test'
  ...
# Subtest: start says when the watcher keeps ending by itself
ok 781 - start says when the watcher keeps ending by itself
  ---
  duration_ms: 158.435209
  type: 'test'
  ...
# Subtest: the unit runs this temper, in words systemd reads back and the lock knows as a watcher
ok 782 - the unit runs this temper, in words systemd reads back and the lock knows as a watcher
  ---
  duration_ms: 44.804667
  type: 'test'
  ...
# Subtest: writeUnit says whether the file changed, and has systemd read it every time
ok 783 - writeUnit says whether the file changed, and has systemd read it every time
  ---
  duration_ms: 79.919458
  type: 'test'
  ...
# Subtest: paths in the unit are quoted as systemd reads them, with node's folder first
ok 784 - paths in the unit are quoted as systemd reads them, with node's folder first
  ---
  duration_ms: 0.09375
  type: 'test'
  ...
# Subtest: the unit's PATH has the folders where each tool was found, in order and once each
ok 785 - the unit's PATH has the folders where each tool was found, in order and once each
  ---
  duration_ms: 12.005208
  type: 'test'
  ...
# Subtest: removeUnit switches the service off and removes it, and does nothing the second time
ok 786 - removeUnit switches the service off and removes it, and does nothing the second time
  ---
  duration_ms: 72.451709
  type: 'test'
  ...
# Subtest: the service is running while systemd has it on, starting or reloading
ok 787 - the service is running while systemd has it on, starting or reloading
  ---
  duration_ms: 172.659292
  type: 'test'
  ...
# Subtest: a status file that is missing, cut short or not a report is null
ok 788 - a status file that is missing, cut short or not a report is null
  ---
  duration_ms: 1.831125
  type: 'test'
  ...
# Subtest: no arguments and --help print the help, on any platform and as any user
ok 789 - no arguments and --help print the help, on any platform and as any user
  ---
  duration_ms: 7.021375
  type: 'test'
  ...
# Subtest: --version prints the version, on any platform and as any user
ok 790 - --version prints the version, on any platform and as any user
  ---
  duration_ms: 0.96825
  type: 'test'
  ...
# Subtest: an unknown command or option is wrong usage, and is named
ok 791 - an unknown command or option is wrong usage, and is named
  ---
  duration_ms: 4.17525
  type: 'test'
  ...
# Subtest: bin/temper passes on the exit code and prints to the right stream
ok 792 - bin/temper passes on the exit code and prints to the right stream
  ---
  duration_ms: 339.707375
  type: 'test'
  ...
# Subtest: a program gets its arguments, environment and input, and its failure comes back as a result
ok 793 - a program gets its arguments, environment and input, and its failure comes back as a result
  ---
  duration_ms: 13.211792
  type: 'test'
  ...
# Subtest: a program that ignores being told to end is killed at its timeout, and what it printed is kept
ok 794 - a program that ignores being told to end is killed at its timeout, and what it printed is kept
  ---
  duration_ms: 2305.255208
  type: 'test'
  ...
# Subtest: a program whose own child keeps its output open does not hold up the answer
ok 795 - a program whose own child keeps its output open does not hold up the answer
  ---
  duration_ms: 303.579542
  type: 'test'
  ...
# Subtest: a program that has ended is not waited for longer because something it left holds its output
ok 796 - a program that has ended is not waited for longer because something it left holds its output
  ---
  duration_ms: 2261.901834
  type: 'test'
  ...
# Subtest: the timeout and Ctrl-C end the wait for what a program left behind
ok 797 - the timeout and Ctrl-C end the wait for what a program left behind
  ---
  duration_ms: 853.921708
  type: 'test'
  ...
# Subtest: what a program printed last is all there, however slowly it is read
ok 798 - what a program printed last is all there, however slowly it is read
  ---
  duration_ms: 1217.279666
  type: 'test'
  ...
# Subtest: an argument with a null byte is refused without being repeated
ok 799 - an argument with a null byte is refused without being repeated
  ---
  duration_ms: 0.13775
  type: 'test'
  ...
# Subtest: Ctrl-C stops the program that runs, and no other starts unless it has to
ok 800 - Ctrl-C stops the program that runs, and no other starts unless it has to
  ---
  duration_ms: 2313.17725
  type: 'test'
  ...
# Subtest: a reader that has gone away ends the command quietly
ok 801 - a reader that has gone away ends the command quietly
  ---
  duration_ms: 2617.966667
  type: 'test'
  ...
# Subtest: temper run --help prints help on any platform
ok 802 - temper run --help prints help on any platform
  ---
  duration_ms: 51.187666
  type: 'test'
  ...
# Subtest: a temper that fails to load, or ends without an answer, never ends with 0
ok 803 - a temper that fails to load, or ends without an answer, never ends with 0
  ---
  duration_ms: 92.226125
  type: 'test'
  ...
# Subtest: temper run exits 0 when it is told to stop
ok 804 - temper run exits 0 when it is told to stop
  ---
  duration_ms: 2445.048667
  type: 'test'
  ...
# Subtest: temper run warns that cards run unsandboxed, whatever watch.json says
ok 805 - temper run warns that cards run unsandboxed, whatever watch.json says
  ---
  duration_ms: 2133.313583
  type: 'test'
  ...
# Subtest: temper run exits 75 on a new version, so systemd starts it again
ok 806 - temper run exits 75 on a new version, so systemd starts it again
  ---
  duration_ms: 2217.397167
  type: 'test'
  ...
# Subtest: temper run exits 1 and logs why when Kaneo refuses the sign-in
ok 807 - temper run exits 1 and logs why when Kaneo refuses the sign-in
  ---
  duration_ms: 2050.626333
  type: 'test'
  ...
# Subtest: temper run reads the version before any other module is loaded
ok 808 - temper run reads the version before any other module is loaded
  ---
  duration_ms: 1085.790875
  type: 'test'
  ...
# Subtest: temper run refuses a gh older than 2.50.0, saying how to upgrade, and a bot login file others can read
ok 809 - temper run refuses a gh older than 2.50.0, saying how to upgrade, and a bot login file others can read
  ---
  duration_ms: 5503.689417
  type: 'test'
  ...
# Subtest: temper run refuses macOS, and flags it does not know
ok 810 - temper run refuses macOS, and flags it does not know
  ---
  duration_ms: 358.45125
  type: 'test'
  ...
# Subtest: the help lists the commands in order, each with what it does
ok 811 - the help lists the commands in order, each with what it does
  ---
  duration_ms: 6.415917
  type: 'test'
  ...
# Subtest: a command's own help works on any platform and does nothing
ok 812 - a command's own help works on any platform and does nothing
  ---
  duration_ms: 58.011375
  type: 'test'
  ...
# Subtest: a command is refused on macOS, on any other platform but Linux, and as root, and does nothing
ok 813 - a command is refused on macOS, on any other platform but Linux, and as root, and does nothing
  ---
  duration_ms: 8.806042
  type: 'test'
  ...
# Subtest: an argument a command does not take is wrong usage
ok 814 - an argument a command does not take is wrong usage
  ---
  duration_ms: 3.479083
  type: 'test'
  ...
# Subtest: an unexpected error prints one line and no stack
ok 815 - an unexpected error prints one line and no stack
  ---
  duration_ms: 2.435167
  type: 'test'
  ...
# Subtest: no control character but tabs and newlines is printed, and none hides a secret
ok 816 - no control character but tabs and newlines is printed, and none hides a secret
  ---
  duration_ms: 4.186084
  type: 'test'
  ...
# Subtest: a secret a command has in hand is in nothing it prints, an unexpected error included
ok 817 - a secret a command has in hand is in nothing it prints, an unexpected error included
  ---
  duration_ms: 6.263292
  type: 'test'
  ...
# Subtest: the terminal is given back however a command ends
ok 818 - the terminal is given back however a command ends
  ---
  duration_ms: 20.489542
  type: 'test'
  ...
# Subtest: a command cut short by Ctrl-C ends as cancelled
ok 819 - a command cut short by Ctrl-C ends as cancelled
  ---
  duration_ms: 1548.75125
  type: 'test'
  ...
# Subtest: temper install checks first
    # Subtest: two problems are listed with their fixes, and nothing is changed or asked
    ok 1 - two problems are listed with their fixes, and nothing is changed or asked
      ---
      duration_ms: 2167.62175
      type: 'test'
      ...
    # Subtest: a watch.json that cannot be read is a problem, with nothing changed
    ok 2 - a watch.json that cannot be read is a problem, with nothing changed
      ---
      duration_ms: 2531.950333
      type: 'test'
      ...
    # Subtest: one problem is not called these 1
    ok 3 - one problem is not called these 1
      ---
      duration_ms: 2335.348792
      type: 'test'
      ...
    # Subtest: it checks what the new unit will find, not what the old one does
    ok 4 - it checks what the new unit will find, not what the old one does
      ---
      duration_ms: 4339.550083
      type: 'test'
      ...
    # Subtest: a user session that systemd does not answer in is a problem, with nothing changed
    ok 5 - a user session that systemd does not answer in is a problem, with nothing changed
      ---
      duration_ms: 390.926459
      type: 'test'
      ...
    # Subtest: plugins that can not be listed, or do not load, are problems
    ok 6 - plugins that can not be listed, or do not load, are problems
      ---
      duration_ms: 4264.76725
      type: 'test'
      ...
    # Subtest: a missing claude is one problem, not three
    ok 7 - a missing claude is one problem, not three
      ---
      duration_ms: 2300.445792
      type: 'test'
      ...
    # Subtest: a copy of temper that will not stay is refused before anything is checked
    ok 8 - a copy of temper that will not stay is refused before anything is checked
      ---
      duration_ms: 1742.859917
      type: 'test'
      ...
    # Subtest: a watcher that runs outside the service is a problem
    ok 9 - a watcher that runs outside the service is a problem
      ---
      duration_ms: 94.893042
      type: 'test'
      ...
    # Subtest: it refuses while another command is at work, and while files may be incomplete
    ok 10 - it refuses while another command is at work, and while files may be incomplete
      ---
      duration_ms: 21.906834
      type: 'test'
      ...
    1..10
ok 820 - temper install checks first
  ---
  duration_ms: 6620.935666
  type: 'suite'
  ...
# Subtest: a first temper install
    # Subtest: asks for both secrets, tests them, then sets all up and starts the watcher
    ok 1 - asks for both secrets, tests them, then sets all up and starts the watcher
      ---
      duration_ms: 2006.924625
      type: 'test'
      ...
    # Subtest: install creates and enables the timer
    ok 2 - install creates and enables the timer
      ---
      duration_ms: 2068.239708
      type: 'test'
      ...
    # Subtest: install with autoUpdate off creates no timer
    ok 3 - install with autoUpdate off creates no timer
      ---
      duration_ms: 1845.603334
      type: 'test'
      ...
    # Subtest: a warning does not stop it, and is shown
    ok 4 - a warning does not stop it, and is shown
      ---
      duration_ms: 1995.336625
      type: 'test'
      ...
    # Subtest: missing plugins are installed, the marketplace only when it is not there, and one switched off is enabled
    ok 5 - missing plugins are installed, the marketplace only when it is not there, and one switched off is enabled
      ---
      duration_ms: 7349.423916
      type: 'test'
      ...
    # Subtest: a plugin that can not be installed stops it before a secret is saved
    ok 6 - a plugin that can not be installed stops it before a secret is saved
      ---
      duration_ms: 2511.827167
      type: 'test'
      ...
    # Subtest: a secret that does not work is asked for again, with why
    ok 7 - a secret that does not work is asked for again, with why
      ---
      duration_ms: 1867.860792
      type: 'test'
      ...
    # Subtest: after a refused password nothing that shows is asked, unless Enter asks for it
    ok 8 - after a refused password nothing that shows is asked, unless Enter asks for it
      ---
      duration_ms: 1850.59975
      type: 'test'
      ...
    # Subtest: an address that is no good is asked for first
    ok 9 - an address that is no good is asked for first
      ---
      duration_ms: 1923.522375
      type: 'test'
      ...
    # Subtest: what Kaneo refuses is told in plain words, and asked for again
    ok 10 - what Kaneo refuses is told in plain words, and asked for again
      ---
      duration_ms: 6946.803625
      type: 'test'
      ...
    # Subtest: a placeholder, or no email address at all, is not taken for the email
    ok 11 - a placeholder, or no email address at all, is not taken for the email
      ---
      duration_ms: 2043.935333
      type: 'test'
      ...
    # Subtest: a bot that is in no workspace yet is fine, and what is next is said
    ok 12 - a bot that is in no workspace yet is fine, and what is next is said
      ---
      duration_ms: 2753.370875
      type: 'test'
      ...
    # Subtest: a watch entry that matches no board is shown, and the install goes on
    ok 13 - a watch entry that matches no board is shown, and the install goes on
      ---
      duration_ms: 8246.097541
      type: 'test'
      ...
    # Subtest: it signs in once, leaves no session behind, and hides the one it had
    ok 14 - it signs in once, leaves no session behind, and hides the one it had
      ---
      duration_ms: 2290.583166
      type: 'test'
      ...
    # Subtest: a token that can not read every repo is used only with a Yes
    ok 15 - a token that can not read every repo is used only with a Yes
      ---
      duration_ms: 2443.563708
      type: 'test'
      ...
    # Subtest: Ctrl-C at any question leaves the VM as it was
    ok 16 - Ctrl-C at any question leaves the VM as it was
      ---
      duration_ms: 583.45375
      type: 'test'
      ...
    # Subtest: --paused writes the pause of the user before the first start
    ok 17 - --paused writes the pause of the user before the first start
      ---
      duration_ms: 3231.46225
      type: 'test'
      ...
    # Subtest: a watcher that does not stay up is an error, with the journal
    ok 18 - a watcher that does not stay up is an error, with the journal
      ---
      duration_ms: 2306.715292
      type: 'test'
      ...
    # Subtest: a service that can not be switched on is an error that says what to do
    ok 19 - a service that can not be switched on is an error that says what to do
      ---
      duration_ms: 775.325083
      type: 'test'
      ...
    # Subtest: Ctrl-C while it is being set up finishes first
    ok 20 - Ctrl-C while it is being set up finishes first
      ---
      duration_ms: 2642.588209
      type: 'test'
      ...
    # Subtest: no secret is printed
    ok 21 - no secret is printed
      ---
      duration_ms: 2153.702458
      type: 'test'
      ...
    1..21
ok 821 - a first temper install
  ---
  duration_ms: 15909.077
  type: 'suite'
  ...
# Subtest: an install that did not finish
    # Subtest: since systemd could not read the new unit
    ok 1 - since systemd could not read the new unit
      ---
      duration_ms: 5803.084834
      type: 'test'
      ...
    # Subtest: since the service could not be switched on
    ok 2 - since the service could not be switched on
      ---
      duration_ms: 6583.427334
      type: 'test'
      ...
    # Subtest: since it was killed with --paused before the service was switched on
    ok 3 - since it was killed with --paused before the service was switched on
      ---
      duration_ms: 6608.061125
      type: 'test'
      ...
    # Subtest: since it was killed before the service was switched on, with the report of an earlier watcher about
    ok 4 - since it was killed before the service was switched on, with the report of an earlier watcher about
      ---
      duration_ms: 6658.229583
      type: 'test'
      ...
    # Subtest: with a new password saved that the running watcher does not use yet
    ok 5 - with a new password saved that the running watcher does not use yet
      ---
      duration_ms: 6379.457083
      type: 'test'
      ...
    # Subtest: with --paused, the next one without it is paused too, wherever the first ended
    ok 6 - with --paused, the next one without it is paused too, wherever the first ended
      ---
      duration_ms: 11938.9615
      type: 'test'
      ...
    # Subtest: with --paused, a resume before the next one counts
    ok 7 - with --paused, a resume before the next one counts
      ---
      duration_ms: 4901.329542
      type: 'test'
      ...
    # Subtest: a watcher that does not stay up leaves it unfinished
    ok 8 - a watcher that does not stay up leaves it unfinished
      ---
      duration_ms: 1536.293459
      type: 'test'
      ...
    # Subtest: a service that temper stop switched off, before or after it, stays off
    ok 9 - a service that temper stop switched off, before or after it, stays off
      ---
      duration_ms: 3282.352917
      type: 'test'
      ...
    # Subtest: a token that it was given is not offered as the sign-in of the user
    ok 10 - a token that it was given is not offered as the sign-in of the user
      ---
      duration_ms: 3356.159333
      type: 'test'
      ...
    # Subtest: one that ended before the token was saved still offers the user's own sign-in
    ok 11 - one that ended before the token was saved still offers the user's own sign-in
      ---
      duration_ms: 4237.244542
      type: 'test'
      ...
    # Subtest: nothing changed leaves no mark
    ok 12 - nothing changed leaves no mark
      ---
      duration_ms: 172.502209
      type: 'test'
      ...
    1..12
ok 822 - an install that did not finish
  ---
  duration_ms: 18534.7895
  type: 'suite'
  ...
# Subtest: a gh that is signed in already
    # Subtest: is offered by its account, once tested, and kept with a Yes
    ok 1 - is offered by its account, once tested, and kept with a Yes
      ---
      duration_ms: 1554.190083
      type: 'test'
      ...
    # Subtest: No leads to the token prompt, and only its answer replaces it
    ok 2 - No leads to the token prompt, and only its answer replaces it
      ---
      duration_ms: 1927.554209
      type: 'test'
      ...
    # Subtest: one that fails the test is not offered, and why is said
    ok 3 - one that fails the test is not offered, and why is said
      ---
      duration_ms: 1826.776167
      type: 'test'
      ...
    # Subtest: one in a keyring is a problem that only the user puts right, whether there is a service or not
    ok 4 - one in a keyring is a problem that only the user puts right, whether there is a service or not
      ---
      duration_ms: 1268.158167
      type: 'test'
      ...
    # Subtest: a gh that does not say where its token is kept is taken as it is
    ok 5 - a gh that does not say where its token is kept is taken as it is
      ---
      duration_ms: 5860.931625
      type: 'test'
      ...
    # Subtest: a gh that gives no answer is not taken for one without a token
    ok 6 - a gh that gives no answer is not taken for one without a token
      ---
      duration_ms: 76.092
      type: 'test'
      ...
    1..6
ok 823 - a gh that is signed in already
  ---
  duration_ms: 7191.773583
  type: 'suite'
  ...
# Subtest: temper install again
    # Subtest: with nothing to do it says so in one line, and touches nothing
    ok 1 - with nothing to do it says so in one line, and touches nothing
      ---
      duration_ms: 155.655333
      type: 'test'
      ...
    # Subtest: a password or token that no longer works is asked for again, alone
    ok 2 - a password or token that no longer works is asked for again, alone
      ---
      duration_ms: 2852.443375
      type: 'test'
      ...
    # Subtest: a sign-in file that others can read is named, and replaced by one they can not
    ok 3 - a sign-in file that others can read is named, and replaced by one they can not
      ---
      duration_ms: 2544.837125
      type: 'test'
      ...
    # Subtest: a stored secret that can not be tested now is neither asked for nor replaced
    ok 4 - a stored secret that can not be tested now is neither asked for nor replaced
      ---
      duration_ms: 552.663958
      type: 'test'
      ...
    # Subtest: a service that temper stop switched off stays off
    ok 5 - a service that temper stop switched off stays off
      ---
      duration_ms: 907.222459
      type: 'test'
      ...
    # Subtest: a service that failed, is not enabled, or runs another version is put right
    ok 6 - a service that failed, is not enabled, or runs another version is put right
      ---
      duration_ms: 6594.408542
      type: 'test'
      ...
    # Subtest: what a killed install left is finished, and its pause lifted
    ok 7 - what a killed install left is finished, and its pause lifted
      ---
      duration_ms: 2217.821583
      type: 'test'
      ...
    # Subtest: a pause that another command left is lifted, and what it left undone done
    ok 8 - a pause that another command left is lifted, and what it left undone done
      ---
      duration_ms: 6313.320541
      type: 'test'
      ...
    # Subtest: --paused pauses a watcher that needs nothing else, without a restart
    ok 9 - --paused pauses a watcher that needs nothing else, without a restart
      ---
      duration_ms: 240.315333
      type: 'test'
      ...
    # Subtest: the user's own pause stays
    ok 10 - the user's own pause stays
      ---
      duration_ms: 2031.342625
      type: 'test'
      ...
    1..10
ok 824 - temper install again
  ---
  duration_ms: 8862.843542
  type: 'suite'
  ...
# Subtest: install checks GitHub only for watched boards
ok 825 - install checks GitHub only for watched boards
  ---
  duration_ms: 108.548
  type: 'test'
  ...
# Subtest: variables of this shell that the service lacks are warned about, by name only
ok 826 - variables of this shell that the service lacks are warned about, by name only
  ---
  duration_ms: 280.388916
  type: 'test'
  ...
# Subtest: a watcher whose unit runs another copy of temper
    # Subtest: is waited for, then rewritten and restarted, with its state, clones and sign-in untouched
    ok 1 - is waited for, then rewritten and restarted, with its state, clones and sign-in untouched
      ---
      duration_ms: 2394.965667
      type: 'test'
      ...
    # Subtest: --now does not wait
    ok 2 - --now does not wait
      ---
      duration_ms: 2197.653333
      type: 'test'
      ...
    # Subtest: one that is switched off is rewritten and stays off
    ok 3 - one that is switched off is rewritten and stays off
      ---
      duration_ms: 702.574208
      type: 'test'
      ...
    # Subtest: Ctrl-C while it waits leaves the service and the sign-in as they were
    ok 4 - Ctrl-C while it waits leaves the service and the sign-in as they were
      ---
      duration_ms: 293.532166
      type: 'test'
      ...
    1..4
ok 827 - a watcher whose unit runs another copy of temper
  ---
  duration_ms: 2395.053458
  type: 'suite'
  ...
# Subtest: a VM with the user's own Kaneo key file
    # Subtest: is asked for the sign-in, with the url it has, and keeps its key file
    ok 1 - is asked for the sign-in, with the url it has, and keeps its key file
      ---
      duration_ms: 2100.266833
      type: 'test'
      ...
    # Subtest: without a terminal it says what is missing
    ok 2 - without a terminal it says what is missing
      ---
      duration_ms: 118.370833
      type: 'test'
      ...
    1..2
ok 828 - a VM with the user's own Kaneo key file
  ---
  duration_ms: 2100.364084
  type: 'suite'
  ...
# Subtest: without a terminal
    # Subtest: a missing secret stops it before anything is changed, and is named
    ok 1 - a missing secret stops it before anything is changed, and is named
      ---
      duration_ms: 342.112625
      type: 'test'
      ...
    # Subtest: with both secrets there it needs none
    ok 2 - with both secrets there it needs none
      ---
      duration_ms: 1994.446041
      type: 'test'
      ...
    1..2
ok 829 - without a terminal
  ---
  duration_ms: 2004.052042
  type: 'suite'
  ...
# Subtest: the unit names claude by its own folder, not fnm's for one shell, and keeps claude's own link
ok 830 - the unit names claude by its own folder, not fnm's for one shell, and keeps claude's own link
  ---
  duration_ms: 1803.498083
  type: 'test'
  ...
# Subtest: no argument shows both off, and the values when set
ok 831 - no argument shows both off, and the values when set
  ---
  duration_ms: 5.696666
  type: 'test'
  ...
# Subtest: stall 30 writes stallMinutes, keeps other settings and logs it
ok 832 - stall 30 writes stallMinutes, keeps other settings and logs it
  ---
  duration_ms: 3.487375
  type: 'test'
  ...
# Subtest: cost 40 and cost 12.5 write cardCostLimitUsd
ok 833 - cost 40 and cost 12.5 write cardCostLimitUsd
  ---
  duration_ms: 4.337708
  type: 'test'
  ...
# Subtest: stall 040 is 40 and cost 12.50 is 12.5
ok 834 - stall 040 is 40 and cost 12.50 is 12.5
  ---
  duration_ms: 5.20325
  type: 'test'
  ...
# Subtest: stall off and cost off remove the key
ok 835 - stall off and cost off remove the key
  ---
  duration_ms: 4.04775
  type: 'test'
  ...
# Subtest: setting the value it has says already and writes nothing
ok 836 - setting the value it has says already and writes nothing
  ---
  duration_ms: 3.198917
  type: 'test'
  ...
# Subtest: 0 is refused with a pointer to off, for stall and cost, and nothing is written
ok 837 - 0 is refused with a pointer to off, for stall and cost, and nothing is written
  ---
  duration_ms: 1.595041
  type: 'test'
  ...
# Subtest: bad values are refused and nothing is written
ok 838 - bad values are refused and nothing is written
  ---
  duration_ms: 12.703041
  type: 'test'
  ...
# Subtest: a wrong shape is a usage error
ok 839 - a wrong shape is a usage error
  ---
  duration_ms: 3.087291
  type: 'test'
  ...
# Subtest: an unreadable or linked watch.json changes nothing
ok 840 - an unreadable or linked watch.json changes nothing
  ---
  duration_ms: 2.4295
  type: 'test'
  ...
# Subtest: every key limits writes to watch.json is one temper knows
ok 841 - every key limits writes to watch.json is one temper knows
  ---
  duration_ms: 4.819958
  type: 'test'
  ...
# Subtest: the lock is held while the command works, and given back however it ends
ok 842 - the lock is held while the command works, and given back however it ends
  ---
  duration_ms: 6.521167
  type: 'test'
  ...
# Subtest: a live command keeps another out, and its lock is left as it is
ok 843 - a live command keeps another out, and its lock is left as it is
  ---
  duration_ms: 26.424
  type: 'test'
  ...
# Subtest: the programs a command runs are recorded while they run, and only then
ok 844 - the programs a command runs are recorded while they run, and only then
  ---
  duration_ms: 2397.287042
  type: 'test'
  ...
# Subtest: a command that is gone holds the lock for as long as a program it started runs
ok 845 - a command that is gone holds the lock for as long as a program it started runs
  ---
  duration_ms: 8.9915
  type: 'test'
  ...
# Subtest: a program is told from another that got its pid
ok 846 - a program is told from another that got its pid # SKIP no /proc
  ---
  duration_ms: 0.099417
  type: 'test'
  ...
# Subtest: a command that started this one is not another one
ok 847 - a command that started this one is not another one # SKIP no /proc
  ---
  duration_ms: 0.088
  type: 'test'
  ...
# Subtest: a command that lost its lock leaves what the next holder wrote
ok 848 - a command that lost its lock leaves what the next holder wrote
  ---
  duration_ms: 2.675542
  type: 'test'
  ...
# Subtest: a lock under this process's own pid that it didn't take is from before, and a program of the lock's knows it
ok 849 - a lock under this process's own pid that it didn't take is from before, and a program of the lock's knows it
  ---
  duration_ms: 2.019917
  type: 'test'
  ...
# Subtest: temper logs --no-follow
    # Subtest: prints events and service lines in time order, in local time
    ok 1 - prints events and service lines in time order, in local time
      ---
      duration_ms: 2849.957542
      type: 'test'
      ...
    # Subtest: prints the last 50 lines of both together
    ok 2 - prints the last 50 lines of both together
      ---
      duration_ms: 2830.336917
      type: 'test'
      ...
    # Subtest: a line with the date stands before the first one when that is not today, and where the day changes
    ok 3 - a line with the date stands before the first one when that is not today, and where the day changes
      ---
      duration_ms: 2822.141
      type: 'test'
      ...
    # Subtest: with a ticket, shows the lines that name it as a whole word, in any letter case
    ok 4 - with a ticket, shows the lines that name it as a whole word, in any letter case
      ---
      duration_ms: 2806.369042
      type: 'test'
      ...
    # Subtest: with a ticket, shows the watcher's board, land and upkeep lines for it, and not another board's card of that number
    ok 5 - with a ticket, shows the watcher's board, land and upkeep lines for it, and not another board's card of that number
      ---
      duration_ms: 35.099875
      type: 'test'
      ...
    # Subtest: looks for a ticket further back than the last lines, up to 50 of them
    ok 6 - looks for a ticket further back than the last lines, up to 50 of them
      ---
      duration_ms: 26.022917
      type: 'test'
      ...
    # Subtest: what is not a ticket is wrong usage, and the answer says what one looks like
    ok 7 - what is not a ticket is wrong usage, and the answer says what one looks like
      ---
      duration_ms: 11.110542
      type: 'test'
      ...
    # Subtest: a service line that repeats an event is left out
    ok 8 - a service line that repeats an event is left out
      ---
      duration_ms: 14.431958
      type: 'test'
      ...
    # Subtest: a service line that is bytes, or holds several lines, is one line of text
    ok 9 - a service line that is bytes, or holds several lines, is one line of text
      ---
      duration_ms: 15.702708
      type: 'test'
      ...
    # Subtest: asks the journal for this service alone, and for no more than it shows
    ok 10 - asks the journal for this service alone, and for no more than it shows
      ---
      duration_ms: 30.119625
      type: 'test'
      ...
    # Subtest: an unreadable journal is said once, and the events still come
    ok 11 - an unreadable journal is said once, and the events still come
      ---
      duration_ms: 3089.6695
      type: 'test'
      ...
    # Subtest: says so when nothing is logged yet
    ok 12 - says so when nothing is logged yet
      ---
      duration_ms: 26.386042
      type: 'test'
      ...
    # Subtest: works with no unit, while another command runs, and with the service stopped
    ok 13 - works with no unit, while another command runs, and with the service stopped
      ---
      duration_ms: 14.056917
      type: 'test'
      ...
    # Subtest: a stored secret in either source is hidden
    ok 14 - a stored secret in either source is hidden
      ---
      duration_ms: 12.164708
      type: 'test'
      ...
    1..14
ok 850 - temper logs --no-follow
  ---
  duration_ms: 5946.572917
  type: 'suite'
  ...
# Subtest: temper logs
    # Subtest: follows both, and ends with 0 on Ctrl-C with nothing left running
    ok 1 - follows both, and ends with 0 on Ctrl-C with nothing left running
      ---
      duration_ms: 2032.008834
      type: 'test'
      ...
    # Subtest: with a ticket, follows only its lines
    ok 2 - with a ticket, follows only its lines
      ---
      duration_ms: 3009.512292
      type: 'test'
      ...
    # Subtest: a line written between the reading and the following is shown once
    ok 3 - a line written between the reading and the following is shown once
      ---
      duration_ms: 2001.043708
      type: 'test'
      ...
    # Subtest: a line that was half written when the log was read is shown once, whole
    ok 4 - a line that was half written when the log was read is shown once, whole
      ---
      duration_ms: 1811.780167
      type: 'test'
      ...
    # Subtest: picks up a log that is made later, and one that replaces it
    ok 5 - picks up a log that is made later, and one that replaces it
      ---
      duration_ms: 2466.058916
      type: 'test'
      ...
    # Subtest: a service line that comes just before the event it repeats is left out, and the order is kept
    ok 6 - a service line that comes just before the event it repeats is left out, and the order is kept
      ---
      duration_ms: 3254.077583
      type: 'test'
      ...
    # Subtest: when one follower ends it says so once and goes on with the other; when both end, so does it
    ok 7 - when one follower ends it says so once and goes on with the other; when both end, so does it
      ---
      duration_ms: 55.303125
      type: 'test'
      ...
    # Subtest: an unreadable journal is not followed, and is said once
    ok 8 - an unreadable journal is not followed, and is said once
      ---
      duration_ms: 3433.913125
      type: 'test'
      ...
    # Subtest: Ctrl-C before the first line ends it with 0 too, and says nothing
    ok 9 - Ctrl-C before the first line ends it with 0 too, and says nothing
      ---
      duration_ms: 2509.434583
      type: 'test'
      ...
    # Subtest: a reader that goes away after the first lines ends it quietly, with nothing left running
    ok 10 - a reader that goes away after the first lines ends it quietly, with nothing left running
      ---
      duration_ms: 136.315708
      type: 'test'
      ...
    # Subtest: a hang-up and Ctrl-C end the real command with 0 and nothing left running
    ok 11 - a hang-up and Ctrl-C end the real command with 0 and nothing left running
      ---
      duration_ms: 324.001708
      type: 'test'
      ...
    1..11
ok 851 - temper logs
  ---
  duration_ms: 5521.614417
  type: 'suite'
  ...
# Subtest: temper logs --sessions
    # Subtest: --no-follow shows one readable row per session
    ok 1 - --no-follow shows one readable row per session
      ---
      duration_ms: 9.308334
      type: 'test'
      ...
    # Subtest: a day header comes where the day changes
    ok 2 - a day header comes where the day changes
      ---
      duration_ms: 7.197791
      type: 'test'
      ...
    # Subtest: a ticket shows only that card, as a whole
    ok 3 - a ticket shows only that card, as a whole
      ---
      duration_ms: 7.213875
      type: 'test'
      ...
    # Subtest: notes a line it can't read, such as a half-written one, once, and shows the rest
    ok 4 - notes a line it can't read, such as a half-written one, once, and shows the rest
      ---
      duration_ms: 7.154083
      type: 'test'
      ...
    # Subtest: a row of the wrong shape is noted once and skipped, and the rest show
    ok 5 - a row of the wrong shape is noted once and skipped, and the rest show
      ---
      duration_ms: 10.284625
      type: 'test'
      ...
    # Subtest: a bad row that comes while following is noted once, and it goes on
    ok 6 - a bad row that comes while following is noted once, and it goes on
      ---
      duration_ms: 1039.851208
      type: 'test'
      ...
    # Subtest: says so when nothing is logged yet
    ok 7 - says so when nothing is logged yet
      ---
      duration_ms: 6.798666
      type: 'test'
      ...
    # Subtest: follows new rows, without the journal, and ends with 0 on Ctrl-C with nothing left running
    ok 8 - follows new rows, without the journal, and ends with 0 on Ctrl-C with nothing left running
      ---
      duration_ms: 57.099583
      type: 'test'
      ...
    1..8
ok 852 - temper logs --sessions
  ---
  duration_ms: 1051.151583
  type: 'suite'
  ...
# Subtest: Vm.spawn
    # Subtest: gives each whole line as it comes, and never half of one
    ok 1 - gives each whole line as it comes, and never half of one
      ---
      duration_ms: 319.373958
      type: 'test'
      ...
    # Subtest: Ctrl-C ends the program and its children
    ok 2 - Ctrl-C ends the program and its children
      ---
      duration_ms: 35.228541
      type: 'test'
      ...
    1..2
ok 853 - Vm.spawn
  ---
  duration_ms: 319.452042
  type: 'suite'
  ...
# Subtest: what is offered
    # Subtest: lists as agreed, keeps what exists only here, and y deletes exactly the list
    ok 1 - lists as agreed, keeps what exists only here, and y deletes exactly the list
      ---
      duration_ms: 9730.372792
      type: 'test'
      ...
    # Subtest: nothing to do says so
    ok 2 - nothing to do says so
      ---
      duration_ms: 7621.602917
      type: 'test'
      ...
    # Subtest: Enter deletes nothing
    ok 3 - Enter deletes nothing
      ---
      duration_ms: 7159.197916
      type: 'test'
      ...
    # Subtest: without a terminal it lists, deletes nothing, and says to run it in one
    ok 4 - without a terminal it lists, deletes nothing, and says to run it in one
      ---
      duration_ms: 5886.53825
      type: 'test'
      ...
    # Subtest: a card in any other column is never listed
    ok 5 - a card in any other column is never listed
      ---
      duration_ms: 1496.731791
      type: 'test'
      ...
    # Subtest: a card that Kaneo keeps outside its columns is not taken for deleted
    ok 6 - a card that Kaneo keeps outside its columns is not taken for deleted
      ---
      duration_ms: 488.370375
      type: 'test'
      ...
    # Subtest: what finished cards left in the state folder alone is one line
    ok 7 - what finished cards left in the state folder alone is one line
      ---
      duration_ms: 453.980333
      type: 'test'
      ...
    # Subtest: every file the watcher writes for a finished card is deleted
    ok 8 - every file the watcher writes for a finished card is deleted
      ---
      duration_ms: 1836.06025
      type: 'test'
      ...
    # Subtest: a finished card with a branch and no worktree is offered
    ok 9 - a finished card with a branch and no worktree is offered
      ---
      duration_ms: 2900.621417
      type: 'test'
      ...
    # Subtest: a worktree with a submodule that was never fetched, and one that Claude Code locked, go too
    ok 10 - a worktree with a submodule that was never fetched, and one that Claude Code locked, go too
      ---
      duration_ms: 5277.206709
      type: 'test'
      ...
    # Subtest: a commit in a branch on GitHub needs no question to GitHub
    ok 11 - a commit in a branch on GitHub needs no question to GitHub
      ---
      duration_ms: 4589.45525
      type: 'test'
      ...
    1..11
ok 854 - what is offered
  ---
  duration_ms: 14320.279875
  type: 'suite'
  ...
# warning: adding embedded git repository: inner
# hint: You've added another git repository inside your current repository.
# hint: Clones of the outer repository will not contain the contents of
# hint: the embedded repository and will not know how to obtain it.
# hint: If you meant to add a submodule, use:
# hint:
# hint: \\tgit submodule add <url> inner
# hint:
# hint: If you added this path by mistake, you can remove it from the
# hint: index with:
# hint:
# hint: \\tgit rm --cached inner
# hint:
# hint: See "git help submodule" for more information.
# hint: Disable this message with "git config set advice.addEmbeddedRepo false"
# Subtest: work that exists only here
    # Subtest: changed and untracked files
    ok 1 - changed and untracked files
      ---
      duration_ms: 7593.6025
      type: 'test'
      ...
    # Subtest: an ignored file does not count
    ok 2 - an ignored file does not count
      ---
      duration_ms: 4264.922
      type: 'test'
      ...
    # Subtest: one commit on top of a merged branch
    ok 3 - one commit on top of a merged branch
      ---
      duration_ms: 4666.705208
      type: 'test'
      ...
    # Subtest: a stash of the card, a merge in progress, and a detached HEAD
    ok 4 - a stash of the card, a merge in progress, and a detached HEAD
      ---
      duration_ms: 12074.622375
      type: 'test'
      ...
    # Subtest: a repo inside the worktree, which temper doesn't look into
    ok 5 - a repo inside the worktree, which temper doesn't look into
      ---
      duration_ms: 3520.326
      type: 'test'
      ...
    # Subtest: GitHub can't be asked: no token, no network, a rate limit, or a repo it doesn't show
    ok 6 - GitHub can't be asked: no token, no network, a rate limit, or a repo it doesn't show
      ---
      duration_ms: 14485.821167
      type: 'test'
      ...
    # Subtest: a branch name can't put a command into the line to copy
    ok 7 - a branch name can't put a command into the line to copy
      ---
      duration_ms: 4046.440041
      type: 'test'
      ...
    # Subtest: a clone whose config or folders a session changed is left alone and named
    ok 8 - a clone whose config or folders a session changed is left alone and named
      ---
      duration_ms: 9147.718459
      type: 'test'
      ...
    # Subtest: a worktree's .git file that leads to another repo is never followed
    ok 9 - a worktree's .git file that leads to another repo is never followed
      ---
      duration_ms: 3933.103
      type: 'test'
      ...
    # Subtest: a symlink in place of a worktree is never followed
    ok 10 - a symlink in place of a worktree is never followed
      ---
      duration_ms: 3157.089416
      type: 'test'
      ...
    # Subtest: a worktree outside the clone stays
    ok 11 - a worktree outside the clone stays
      ---
      duration_ms: 2792.802792
      type: 'test'
      ...
    # Subtest: a worktree of no card, and a folder git doesn't know, are named
    ok 12 - a worktree of no card, and a folder git doesn't know, are named
      ---
      duration_ms: 2080.025709
      type: 'test'
      ...
    # Subtest: a card whose session may still run, or whose pull request temper follows, stays
    ok 13 - a card whose session may still run, or whose pull request temper follows, stays
      ---
      duration_ms: 2406.735792
      type: 'test'
      ...
    1..13
ok 855 - work that exists only here
  ---
  duration_ms: 19724.089916
  type: 'suite'
  ...
# Subtest: work that git status can't see
    # Subtest: another worktree inside it, though the repo ignores that folder
    ok 1 - another worktree inside it, though the repo ignores that folder
      ---
      duration_ms: 8020.689791
      type: 'test'
      ...
    # Subtest: an ignored repo at any depth, in a worktree or an unlinked clone, but not in node_modules
    ok 2 - an ignored repo at any depth, in a worktree or an unlinked clone, but not in node_modules
      ---
      duration_ms: 6697.306417
      type: 'test'
      ...
    # Subtest: a file in the folder of a submodule that was never fetched
    ok 3 - a file in the folder of a submodule that was never fetched
      ---
      duration_ms: 2394.672209
      type: 'test'
      ...
    # Subtest: a change to a file that git was told not to look at
    ok 4 - a change to a file that git was told not to look at
      ---
      duration_ms: 9912.5635
      type: 'test'
      ...
    # Subtest: a clone's own origin branches don't count as GitHub's
    ok 5 - a clone's own origin branches don't count as GitHub's
      ---
      duration_ms: 3045.309791
      type: 'test'
      ...
    # Subtest: a bare repo in an ignored folder
    ok 6 - a bare repo in an ignored folder
      ---
      duration_ms: 2666.766083
      type: 'test'
      ...
    # Subtest: a file that differs from a tracked one by case only
    ok 7 - a file that differs from a tracked one by case only
      ---
      duration_ms: 2680.69725
      type: 'test'
      ...
    # Subtest: a staged change of a submodule
    ok 8 - a staged change of a submodule
      ---
      duration_ms: 1877.616166
      type: 'test'
      ...
    # Subtest: a folder from another disk, or mounted from the same one
    ok 9 - a folder from another disk, or mounted from the same one
      ---
      duration_ms: 1.252167
      type: 'test'
      ...
    # Subtest: a pick of several commits in progress
    ok 10 - a pick of several commits in progress
      ---
      duration_ms: 2086.635125
      type: 'test'
      ...
    1..10
ok 856 - work that git status can't see
  ---
  duration_ms: 11575.865667
  type: 'suite'
  ...
# Subtest: a deletion that fails partway
    # Subtest: a worktree: what is left lies in the trash, and the next run finishes it
    ok 1 - a worktree: what is left lies in the trash, and the next run finishes it
      ---
      duration_ms: 6136.28775
      type: 'test'
      ...
    # Subtest: a clone or its mirror: both paths are free, also for a repo that is linked again
    ok 2 - a clone or its mirror: both paths are free, also for a repo that is linked again
      ---
      duration_ms: 10833.082333
      type: 'test'
      ...
    # Subtest: Ctrl-C in a long deletion takes effect, and the next run finishes it
    ok 3 - Ctrl-C in a long deletion takes effect, and the next run finishes it
      ---
      duration_ms: 7214.724375
      type: 'test'
      ...
    1..3
ok 857 - a deletion that fails partway
  ---
  duration_ms: 11273.525042
  type: 'suite'
  ...
# Subtest: what changes after it was judged
    # Subtest: a file written to its path while it is deleted is not lost
    ok 1 - a file written to its path while it is deleted is not lost
      ---
      duration_ms: 14278.082917
      type: 'test'
      ...
    # Subtest: a commit made while GitHub is asked about another branch keeps an unlinked clone
    ok 2 - a commit made while GitHub is asked about another branch keeps an unlinked clone
      ---
      duration_ms: 8281.56025
      type: 'test'
      ...
    # Subtest: a commit made once it lies in the trash brings it back whole
    ok 3 - a commit made once it lies in the trash brings it back whole
      ---
      duration_ms: 5107.93975
      type: 'test'
      ...
    # Subtest: when its old path is taken by then, it stays in the trash and is named, now and later
    ok 4 - when its old path is taken by then, it stays in the trash and is named, now and later
      ---
      duration_ms: 5317.947875
      type: 'test'
      ...
    # Subtest: a worktree made at its old path by then keeps its branch and what git has on it
    ok 5 - a worktree made at its old path by then keeps its branch and what git has on it
      ---
      duration_ms: 3831.374375
      type: 'test'
      ...
    # Subtest: what is found inside is named by the place it went back to
    ok 6 - what is found inside is named by the place it went back to
      ---
      duration_ms: 6559.526291
      type: 'test'
      ...
    # Subtest: what a killed run had moved and not judged goes back, and is judged
    ok 7 - what a killed run had moved and not judged goes back, and is judged
      ---
      duration_ms: 2663.355042
      type: 'test'
      ...
    # Subtest: a note in the trash can not send a folder anywhere else
    ok 8 - a note in the trash can not send a folder anywhere else
      ---
      duration_ms: 1476.45825
      type: 'test'
      ...
    1..8
ok 858 - what changes after it was judged
  ---
  duration_ms: 14278.18325
  type: 'suite'
  ...
# Subtest: what else lies in the trash
    # Subtest: only a folder of its own counts there: a file or a link is kept and named, whatever its name
    ok 1 - only a folder of its own counts there: a file or a link is kept and named, whatever its name
      ---
      duration_ms: 731.248792
      type: 'test'
      ...
    # Subtest: why one stays there is said: its note, or its old place
    ok 2 - why one stays there is said: its note, or its old place
      ---
      duration_ms: 936.407583
      type: 'test'
      ...
    # Subtest: a folder that can't be read or put back is kept and named, and the rest goes
    ok 3 - a folder that can't be read or put back is kept and named, and the rest goes
      ---
      duration_ms: 1305.461917
      type: 'test'
      ...
    1..3
ok 859 - what else lies in the trash
  ---
  duration_ms: 1518.642625
  type: 'suite'
  ...
# Subtest: clones on another disk than the trash
    # Subtest: are said to be, and kept, instead of offered by every run
    ok 1 - are said to be, and kept, instead of offered by every run
      ---
      duration_ms: 1630.960583
      type: 'test'
      ...
    # Subtest: also when both are folders of one disk that is mounted twice
    ok 2 - also when both are folders of one disk that is mounted twice
      ---
      duration_ms: 1.797625
      type: 'test'
      ...
    1..2
ok 860 - clones on another disk than the trash
  ---
  duration_ms: 1631.04625
  type: 'suite'
  ...
# Subtest: when one of the folders to move to the trash is missing, those moved before it go back
ok 861 - when one of the folders to move to the trash is missing, those moved before it go back
  ---
  duration_ms: 152.239917
  type: 'test'
  ...
# Subtest: which card a worktree belongs to
    # Subtest: a Blocked card's folder with a Done card's branch in it stays
    ok 1 - a Blocked card's folder with a Done card's branch in it stays
      ---
      duration_ms: 2251.016334
      type: 'test'
      ...
    # Subtest: an entry rewritten to name another card's folder doesn't give that folder away
    ok 2 - an entry rewritten to name another card's folder doesn't give that folder away
      ---
      duration_ms: 2834.566167
      type: 'test'
      ...
    # Subtest: a card whose worktrees folder is gone has only its branch left
    ok 3 - a card whose worktrees folder is gone has only its branch left
      ---
      duration_ms: 2168.833375
      type: 'test'
      ...
    # Subtest: a folder's name can't add a row to the list
    ok 4 - a folder's name can't add a row to the list
      ---
      duration_ms: 2034.37775
      type: 'test'
      ...
    1..4
ok 862 - which card a worktree belongs to
  ---
  duration_ms: 3149.872583
  type: 'suite'
  ...
# Subtest: an unlinked repo
    # Subtest: is kept for any branch, stash, change or tag that is only here
    ok 1 - is kept for any branch, stash, change or tag that is only here
      ---
      duration_ms: 4587.345833
      type: 'test'
      ...
    # Subtest: a line that only changed case, or is written as a link, is still linked
    ok 2 - a line that only changed case, or is written as a link, is still linked
      ---
      duration_ms: 1936.327916
      type: 'test'
      ...
    # Subtest: a line that can't be read keeps every repo that seems unlinked
    ok 3 - a line that can't be read keeps every repo that seems unlinked
      ---
      duration_ms: 964.699125
      type: 'test'
      ...
    # Subtest: one that GitHub moved to a linked repo is kept
    ok 4 - one that GitHub moved to a linked repo is kept
      ---
      duration_ms: 624.018458
      type: 'test'
      ...
    # Subtest: one that a linked repo is called now is kept too
    ok 5 - one that a linked repo is called now is kept too
      ---
      duration_ms: 2843.306792
      type: 'test'
      ...
    # Subtest: a commit that only its mirror has is work
    ok 6 - a commit that only its mirror has is work
      ---
      duration_ms: 1219.803125
      type: 'test'
      ...
    # Subtest: one that GitHub doesn't show may be the last copy
    ok 7 - one that GitHub doesn't show may be the last copy
      ---
      duration_ms: 1218.170041
      type: 'test'
      ...
    # Subtest: a mirror alone is offered, and a symlink in its place or in its path is not
    ok 8 - a mirror alone is offered, and a symlink in its place or in its path is not
      ---
      duration_ms: 2259.935375
      type: 'test'
      ...
    1..8
ok 863 - an unlinked repo
  ---
  duration_ms: 4894.717084
  type: 'suite'
  ...
# Subtest: two boards
    # Subtest: with one key: a worktree is judged by its repo's board, Docker and state by both
    ok 1 - with one key: a worktree is judged by its repo's board, Docker and state by both
      ---
      duration_ms: 2736.469
      type: 'test'
      ...
    # Subtest: one that can't be read: its repo is left alone, and nothing counts as deleted
    ok 2 - one that can't be read: its repo is left alone, and nothing counts as deleted
      ---
      duration_ms: 1717.274083
      type: 'test'
      ...
    1..2
ok 864 - two boards
  ---
  duration_ms: 2736.549167
  type: 'suite'
  ...
# Subtest: Kaneo
    # Subtest: out of reach, or with part of the list of projects failing: nothing is deleted, exit 1
    ok 1 - out of reach, or with part of the list of projects failing: nothing is deleted, exit 1
      ---
      duration_ms: 2288.894417
      type: 'test'
      ...
    # Subtest: each reading of Kaneo is one sign-in, which ends with it
    ok 2 - each reading of Kaneo is one sign-in, which ends with it
      ---
      duration_ms: 3501.849959
      type: 'test'
      ...
    # Subtest: a board that can not be read is no clean bill: exit 1
    ok 3 - a board that can not be read is no clean bill: exit 1
      ---
      duration_ms: 4415.923625
      type: 'test'
      ...
    # Subtest: a board that breaks while the question is open is said to
    ok 4 - a board that breaks while the question is open is said to
      ---
      duration_ms: 2527.580917
      type: 'test'
      ...
    # Subtest: out of reach once the question is answered: nothing is deleted, exit 1
    ok 5 - out of reach once the question is answered: nothing is deleted, exit 1
      ---
      duration_ms: 1832.531292
      type: 'test'
      ...
    1..5
ok 865 - Kaneo
  ---
  duration_ms: 4989.052458
  type: 'suite'
  ...
# Subtest: whether a repo is unlinked
    # Subtest: not when its board is one that the bot can not see: it stays, as does what may be its cards
    ok 1 - not when its board is one that the bot can not see: it stays, as does what may be its cards
      ---
      duration_ms: 4319.112625
      type: 'test'
      ...
    # Subtest: not when Kaneo fails to say, or the Board: line is not one temper writes
    ok 2 - not when Kaneo fails to say, or the Board: line is not one temper writes
      ---
      duration_ms: 3953.226125
      type: 'test'
      ...
    # Subtest: when its board names another repo, or none, or it has no board at all
    ok 3 - when its board names another repo, or none, or it has no board at all
      ---
      duration_ms: 6012.929542
      type: 'test'
      ...
    # Subtest: not any more when the bot loses sight of its board while the question is open
    ok 4 - not any more when the bot loses sight of its board while the question is open
      ---
      duration_ms: 1942.195833
      type: 'test'
      ...
    1..4
ok 866 - whether a repo is unlinked
  ---
  duration_ms: 6534.391334
  type: 'suite'
  ...
# Subtest: a change while the question is open
    # Subtest: new work, or a card that left Done, is kept and named, and the rest goes
    ok 1 - new work, or a card that left Done, is kept and named, and the rest goes
      ---
      duration_ms: 12100.842208
      type: 'test'
      ...
    # Subtest: a symlink put in place of a worktree is not followed
    ok 2 - a symlink put in place of a worktree is not followed
      ---
      duration_ms: 2661.130792
      type: 'test'
      ...
    # Subtest: Ctrl-C while deleting ends with the item at work, which goes back or is gone
    ok 3 - Ctrl-C while deleting ends with the item at work, which goes back or is gone
      ---
      duration_ms: 9941.192708
      type: 'test'
      ...
    # Subtest: a land that began in the repo keeps it
    ok 4 - a land that began in the repo keeps it
      ---
      duration_ms: 10022.647292
      type: 'test'
      ...
    # Subtest: one that can't be deleted is named, the rest goes, exit 1
    ok 5 - one that can't be deleted is named, the rest goes, exit 1
      ---
      duration_ms: 9586.136542
      type: 'test'
      ...
    # Subtest: Ctrl-C at the question deletes nothing and lifts the pause
    ok 6 - Ctrl-C at the question deletes nothing and lifts the pause
      ---
      duration_ms: 1966.542417
      type: 'test'
      ...
    1..6
ok 867 - a change while the question is open
  ---
  duration_ms: 12517.81525
  type: 'suite'
  ...
# Subtest: Docker
    # Subtest: lists only the names temper gives a card's projects
    ok 1 - lists only the names temper gives a card's projects
      ---
      duration_ms: 47.138583
      type: 'test'
      ...
    # Subtest: finds a project of which only images are left, and no other image
    ok 2 - finds a project of which only images are left, and no other image
      ---
      duration_ms: 280.392209
      type: 'test'
      ...
    # Subtest: a project is matched by the name its card gives it, and one of no known card stays
    ok 3 - a project is matched by the name its card gives it, and one of no known card stays
      ---
      duration_ms: 941.82475
      type: 'test'
      ...
    # Subtest: missing, or without its daemon, is nothing to list
    ok 4 - missing, or without its daemon, is nothing to list
      ---
      duration_ms: 454.304917
      type: 'test'
      ...
    # Subtest: alone it is offered without a size
    ok 5 - alone it is offered without a size
      ---
      duration_ms: 398.612208
      type: 'test'
      ...
    1..5
ok 868 - Docker
  ---
  duration_ms: 944.389291
  type: 'suite'
  ...
# Subtest: beside a watcher
    # Subtest: does not wait for the card being built, and leaves its repo and that card's Docker alone
    ok 1 - does not wait for the card being built, and leaves its repo and that card's Docker alone
      ---
      duration_ms: 2673.323625
      type: 'test'
      ...
    # Subtest: a current card that is on no board leaves every repo alone
    ok 2 - a current card that is on no board leaves every repo alone
      ---
      duration_ms: 1059.578792
      type: 'test'
      ...
    # Subtest: without a current card it waits until the watcher has seen the pause
    ok 3 - without a current card it waits until the watcher has seen the pause
      ---
      duration_ms: 3343.664416
      type: 'test'
      ...
    # Subtest: a watcher that runs from another copy of temper is waited for all the same
    ok 4 - a watcher that runs from another copy of temper is waited for all the same
      ---
      duration_ms: 2402.084208
      type: 'test'
      ...
    # Subtest: a stopped watcher needs no wait, whatever it last reported, and the user's pause stays
    ok 5 - a stopped watcher needs no wait, whatever it last reported, and the user's pause stays
      ---
      duration_ms: 3192.719083
      type: 'test'
      ...
    1..5
ok 869 - beside a watcher
  ---
  duration_ms: 4672.892084
  type: 'suite'
  ...
# Subtest: the helpers
    # Subtest: workOnlyHere counts the commits GitHub lacks, and says so when it can not tell
    ok 1 - workOnlyHere counts the commits GitHub lacks, and says so when it can not tell
      ---
      duration_ms: 2307.634
      type: 'test'
      ...
    # Subtest: measure adds up files, and follows no link
    ok 2 - measure adds up files, and follows no link
      ---
      duration_ms: 616.284417
      type: 'test'
      ...
    # Subtest: workOnlyHere names every branch in every clone that exists only here
    ok 3 - workOnlyHere names every branch in every clone that exists only here
      ---
      duration_ms: 1865.658667
      type: 'test'
      ...
    # Subtest: a folder that can't be opened counts as nothing
    ok 4 - a folder that can't be opened counts as nothing
      ---
      duration_ms: 1.225458
      type: 'test'
      ...
    1..4
ok 870 - the helpers
  ---
  duration_ms: 2307.721125
  type: 'suite'
  ...
# Subtest: what follows an answer at once is neither shown nor the next answer
ok 871 - what follows an answer at once is neither shown nor the next answer
  ---
  duration_ms: 825.145917
  type: 'test'
  ...
# Subtest: a second Enter does not answer the next secret
ok 872 - a second Enter does not answer the next secret
  ---
  duration_ms: 1090.962541
  type: 'test'
  ...
# Subtest: what is typed between and after the prompts is swallowed
ok 873 - what is typed between and after the prompts is swallowed
  ---
  duration_ms: 1546.579791
  type: 'test'
  ...
# Subtest: what was typed before the first prompt does not answer it
ok 874 - what was typed before the first prompt does not answer it
  ---
  duration_ms: 831.275875
  type: 'test'
  ...
# Subtest: a paste holding newlines is one answer, in pieces too
ok 875 - a paste holding newlines is one answer, in pieces too
  ---
  duration_ms: 1493.656959
  type: 'test'
  ...
# Subtest: Ctrl-C ends it at a prompt and between prompts
ok 876 - Ctrl-C ends it at a prompt and between prompts
  ---
  duration_ms: 991.841709
  type: 'test'
  ...
# Subtest: SIGQUIT gives the terminal back too
ok 877 - SIGQUIT gives the terminal back too
  ---
  duration_ms: 421.958834
  type: 'test'
  ...
# Subtest: a second Ctrl-C ends it at once, and the program it was running
ok 878 - a second Ctrl-C ends it at once, and the program it was running
  ---
  duration_ms: 1056.760333
  type: 'test'
  ...
# Subtest: a terminal that closes ends nothing that must be finished, nor does writing to it
ok 879 - a terminal that closes ends nothing that must be finished, nor does writing to it
  ---
  duration_ms: 1376.176542
  type: 'test'
  ...
# Subtest: waiting until the watcher is idle
    # Subtest: waits for the card, says so once, and lifts its pause
    ok 1 - waits for the card, says so once, and lifts its pause
      ---
      duration_ms: 1767.027125
      type: 'test'
      ...
    # Subtest: a landing is waited for too, and named as one
    ok 2 - a landing is waited for too, and named as one
      ---
      duration_ms: 1708.510375
      type: 'test'
      ...
    # Subtest: no card is not enough: the watcher must have seen this pause, not an earlier one
    ok 3 - no card is not enough: the watcher must have seen this pause, not an earlier one
      ---
      duration_ms: 1732.557375
      type: 'test'
      ...
    # Subtest: a seen pause is not enough while a card is current
    ok 4 - a seen pause is not enough while a card is current
      ---
      duration_ms: 1694.365166
      type: 'test'
      ...
    # Subtest: a watcher that is off, or between restarts, is idle whatever it last reported
    ok 5 - a watcher that is off, or between restarts, is idle whatever it last reported
      ---
      duration_ms: 164.099959
      type: 'test'
      ...
    # Subtest: a running watcher without a report is waited for
    ok 6 - a running watcher without a report is waited for
      ---
      duration_ms: 73.222791
      type: 'test'
      ...
    # Subtest: when systemctl can not answer nothing is done, and the pause is lifted
    ok 7 - when systemctl can not answer nothing is done, and the pause is lifted
      ---
      duration_ms: 53.544333
      type: 'test'
      ...
    # Subtest: --now does not wait, and still pauses
    ok 8 - --now does not wait, and still pauses
      ---
      duration_ms: 28.788584
      type: 'test'
      ...
    # Subtest: the user's pause is used as it is, and left
    ok 9 - the user's pause is used as it is, and left
      ---
      duration_ms: 49.054334
      type: 'test'
      ...
    # Subtest: a pause the user makes their own while it waits is left
    ok 10 - a pause the user makes their own while it waits is left
      ---
      duration_ms: 110.050375
      type: 'test'
      ...
    # Subtest: a pause left by a command that is gone is taken over, with its time
    ok 11 - a pause left by a command that is gone is taken over, with its time
      ---
      duration_ms: 172.902417
      type: 'test'
      ...
    # Subtest: a pause left under what is now this process's own pid is not taken for a live command
    ok 12 - a pause left under what is now this process's own pid is not taken for a live command
      ---
      duration_ms: 62.892916
      type: 'test'
      ...
    # Subtest: the pause is lifted when what was to be done fails
    ok 13 - the pause is lifted when what was to be done fails
      ---
      duration_ms: 35.7065
      type: 'test'
      ...
    # Subtest: Ctrl-C before anything is done does nothing
    ok 14 - Ctrl-C before anything is done does nothing
      ---
      duration_ms: 34.527209
      type: 'test'
      ...
    1..14
ok 880 - waiting until the watcher is idle
  ---
  duration_ms: 1969.176666
  type: 'suite'
  ...
# Subtest: temper rotate github
    # Subtest: tests the new token, stores it, and says how to revoke the old one
    ok 1 - tests the new token, stores it, and says how to revoke the old one
      ---
      duration_ms: 1255.201542
      type: 'test'
      ...
    # Subtest: a sign-in in a keyring is refused before anything is asked or changed
    ok 2 - a sign-in in a keyring is refused before anything is asked or changed
      ---
      duration_ms: 1384.234791
      type: 'test'
      ...
    # Subtest: a shell's own token doesn't reach gh, and is named afterwards
    ok 3 - a shell's own token doesn't reach gh, and is named afterwards
      ---
      duration_ms: 1314.829917
      type: 'test'
      ...
    # Subtest: a token that GitHub refuses, can not be asked about, or that reads no linked repo is not stored
    ok 4 - a token that GitHub refuses, can not be asked about, or that reads no linked repo is not stored
      ---
      duration_ms: 1281.747666
      type: 'test'
      ...
    # Subtest: a token that reads some of the repos is kept only with a Yes
    ok 5 - a token that reads some of the repos is kept only with a Yes
      ---
      duration_ms: 154.535417
      type: 'test'
      ...
    # Subtest: a public repo proves nothing: it is named, and is not enough on its own
    ok 6 - a public repo proves nothing: it is named, and is not enough on its own
      ---
      duration_ms: 125.228916
      type: 'test'
      ...
    # Subtest: without Kaneo only the token itself is tested, and that is said
    ok 7 - without Kaneo only the token itself is tested, and that is said
      ---
      duration_ms: 86.686084
      type: 'test'
      ...
    # Subtest: a project's wrong GitHub: line doesn't count against the token
    ok 8 - a project's wrong GitHub: line doesn't count against the token
      ---
      duration_ms: 100.253125
      type: 'test'
      ...
    # Subtest: a gh that fails, or gives back another token, is not called saved
    ok 9 - a gh that fails, or gives back another token, is not called saved
      ---
      duration_ms: 4868.480791
      type: 'test'
      ...
    # Subtest: the token already stored is not one to delete
    ok 10 - the token already stored is not one to delete
      ---
      duration_ms: 92.526416
      type: 'test'
      ...
    1..10
ok 881 - temper rotate github
  ---
  duration_ms: 6278.383792
  type: 'suite'
  ...
# Subtest: temper rotate kaneo
    # Subtest: keeps the stored url and email, saves the password when the watcher is idle, and restarts it
    ok 1 - keeps the stored url and email, saves the password when the watcher is idle, and restarts it
      ---
      duration_ms: 1493.883834
      type: 'test'
      ...
    # Subtest: a file that a killed run left with a key in it is cleared by the next
    ok 2 - a file that a killed run left with a key in it is cleared by the next
      ---
      duration_ms: 1290.335625
      type: 'test'
      ...
    # Subtest: a watcher that runs from another copy of temper gets it too, and stays on that copy
    ok 3 - a watcher that runs from another copy of temper gets it too, and stays on that copy
      ---
      duration_ms: 1496.934084
      type: 'test'
      ...
    # Subtest: --now restarts without waiting for the card
    ok 4 - --now restarts without waiting for the card
      ---
      duration_ms: 1319.278583
      type: 'test'
      ...
    # Subtest: a refused password, or one that can not be tested, leaves the old file byte for byte
    ok 5 - a refused password, or one that can not be tested, leaves the old file byte for byte
      ---
      duration_ms: 226.513083
      type: 'test'
      ...
    # Subtest: without a sign-in to change it asks nothing, and says what to run
    ok 6 - without a sign-in to change it asks nothing, and says what to run
      ---
      duration_ms: 146.5905
      type: 'test'
      ...
    # Subtest: a paused watcher stays paused, and a stopped one stopped
    ok 7 - a paused watcher stays paused, and a stopped one stopped
      ---
      duration_ms: 1403.483042
      type: 'test'
      ...
    # Subtest: a watcher that failed on the old password is started with the new one
    ok 8 - a watcher that failed on the old password is started with the new one
      ---
      duration_ms: 1284.370959
      type: 'test'
      ...
    # Subtest: a watcher that does not stay up is an error, with the journal, and nothing is said of the old password
    ok 9 - a watcher that does not stay up is an error, with the journal, and nothing is said of the old password
      ---
      duration_ms: 1350.275875
      type: 'test'
      ...
    # Subtest: a failure within 10 seconds of the restart counts
    ok 10 - a failure within 10 seconds of the restart counts
      ---
      duration_ms: 1336.130458
      type: 'test'
      ...
    # Subtest: Ctrl-C while it waits leaves everything as it was
    ok 11 - Ctrl-C while it waits leaves everything as it was
      ---
      duration_ms: 64.33475
      type: 'test'
      ...
    # Subtest: Ctrl-C once the password is being saved finishes first
    ok 12 - Ctrl-C once the password is being saved finishes first
      ---
      duration_ms: 860.384708
      type: 'test'
      ...
    # Subtest: started again after it was killed between saving and restarting, it restarts
    ok 13 - started again after it was killed between saving and restarting, it restarts
      ---
      duration_ms: 932.330083
      type: 'test'
      ...
    # Subtest: with no watcher installed the password is saved all the same
    ok 14 - with no watcher installed the password is saved all the same
      ---
      duration_ms: 17.014958
      type: 'test'
      ...
    1..14
ok 882 - temper rotate kaneo
  ---
  duration_ms: 3783.6405
  type: 'suite'
  ...
# Subtest: rotate refuses before it asks while another command is at work, and takes over from one that is gone
ok 883 - rotate refuses before it asks while another command is at work, and takes over from one that is gone
  ---
  duration_ms: 1619.872375
  type: 'test'
  ...
# Subtest: a rotate at its prompt holds up nothing, and waits for a command that began meanwhile
ok 884 - a rotate at its prompt holds up nothing, and waits for a command that began meanwhile
  ---
  duration_ms: 1429.070916
  type: 'test'
  ...
# Subtest: Ctrl-C while it waits for another command saves nothing
ok 885 - Ctrl-C while it waits for another command saves nothing
  ---
  duration_ms: 97.462833
  type: 'test'
  ...
# Subtest: a new password is saved, but starts no watcher whose files may be incomplete
ok 886 - a new password is saved, but starts no watcher whose files may be incomplete
  ---
  duration_ms: 161.928542
  type: 'test'
  ...
# Subtest: a stop that makes the restart itself fail is a stop, not a failure
ok 887 - a stop that makes the restart itself fail is a stop, not a failure
  ---
  duration_ms: 295.814875
  type: 'test'
  ...
# Subtest: a watcher that is stopped as the new password is being tried stays off
ok 888 - a watcher that is stopped as the new password is being tried stays off
  ---
  duration_ms: 468.736125
  type: 'test'
  ...
# Subtest: rotate needs to know which secret, and names both
ok 889 - rotate needs to know which secret, and names both
  ---
  duration_ms: 2.495459
  type: 'test'
  ...
# Subtest: without a terminal nothing is asked or changed
ok 890 - without a terminal nothing is asked or changed
  ---
  duration_ms: 70.889
  type: 'test'
  ...
# Subtest: no secret is in any output, argument, log or file but its own, whether it works or fails
ok 891 - no secret is in any output, argument, log or file but its own, whether it works or fails
  ---
  duration_ms: 5652.8655
  type: 'test'
  ...
# Subtest: temper scheduled-update
    # Subtest: a newer version with the same first number is installed and recorded as updated
    ok 1 - a newer version with the same first number is installed and recorded as updated
      ---
      duration_ms: 7052.054875
      type: 'test'
      ...
    # Subtest: with nothing newer it records newest
    ok 2 - with nothing newer it records newest
      ---
      duration_ms: 3140.751666
      type: 'test'
      ...
    # Subtest: a new first number is skipped and recorded, and npm install never runs
    ok 3 - a new first number is skipped and recorded, and npm install never runs
      ---
      duration_ms: 3280.975083
      type: 'test'
      ...
    # Subtest: an unreadable installed version records failed and doesn't update
    ok 4 - an unreadable installed version records failed and doesn't update
      ---
      duration_ms: 887.179625
      type: 'test'
      ...
    # Subtest: a failed npm view records failed and changes nothing
    ok 5 - a failed npm view records failed and changes nothing
      ---
      duration_ms: 2633.597584
      type: 'test'
      ...
    # Subtest: a failed npm install records failed, and the old version runs again
    ok 6 - a failed npm install records failed, and the old version runs again
      ---
      duration_ms: 3350.116542
      type: 'test'
      ...
    # Subtest: with the setting off it does nothing and records nothing
    ok 7 - with the setting off it does nothing and records nothing
      ---
      duration_ms: 25.914958
      type: 'test'
      ...
    # Subtest: a saved outcome with an unknown result is not read
    ok 8 - a saved outcome with an unknown result is not read
      ---
      duration_ms: 27.98175
      type: 'test'
      ...
    # Subtest: an unreadable watch.json records failed and updates nothing
    ok 9 - an unreadable watch.json records failed and updates nothing
      ---
      duration_ms: 23.834333
      type: 'test'
      ...
    # Subtest: a secret in what npm said is hidden in the log and the saved outcome
    ok 10 - a secret in what npm said is hidden in the log and the saved outcome
      ---
      duration_ms: 2408.797792
      type: 'test'
      ...
    # Subtest: another command at work records failed: another command is at work
    ok 11 - another command at work records failed: another command is at work
      ---
      duration_ms: 50.930292
      type: 'test'
      ...
    # Subtest: it waits for the card, logs the wait once, then updates
    ok 12 - it waits for the card, logs the wait once, then updates
      ---
      duration_ms: 3636.556541
      type: 'test'
      ...
    # Subtest: it never cuts the card off
    ok 13 - it never cuts the card off
      ---
      duration_ms: 2649.207333
      type: 'test'
      ...
    # Subtest: scheduled-update is not listed in temper --help
    ok 14 - scheduled-update is not listed in temper --help
      ---
      duration_ms: 29.417875
      type: 'test'
      ...
    1..14
ok 892 - temper scheduled-update
  ---
  duration_ms: 8425.24175
  type: 'suite'
  ...
# Subtest: a finished card build prints the file's layout once, summary first
ok 893 - a finished card build prints the file's layout once, summary first
  ---
  duration_ms: 1580.664041
  type: 'test'
  ...
# Subtest: --agent <n> prints only that agent of the tree, without a prefix
ok 894 - --agent <n> prints only that agent of the tree, without a prefix
  ---
  duration_ms: 28.651708
  type: 'test'
  ...
# Subtest: a session over the size limit is refused, with --agent too, and never read
ok 895 - a session over the size limit is refused, with --agent too, and never read
  ---
  duration_ms: 53.581709
  type: 'test'
  ...
# Subtest: --agent past the last agent says how to number them
ok 896 - --agent past the last agent says how to number them
  ---
  duration_ms: 36.58925
  type: 'test'
  ...
# Subtest: a running build is shown interleaved, each line named by its agent
ok 897 - a running build is shown interleaved, each line named by its agent
  ---
  duration_ms: 50.391583
  type: 'test'
  ...
# Subtest: live, it prints only the lines written since, then stops on Ctrl-C
ok 898 - live, it prints only the lines written since, then stops on Ctrl-C
  ---
  duration_ms: 45.292458
  type: 'test'
  ...
# Subtest: live, a half-written line waits until it is whole
ok 899 - live, a half-written line waits until it is whole
  ---
  duration_ms: 52.685291
  type: 'test'
  ...
# Subtest: a broken line in Claude Code's files is a clear message naming the file, exit 1
ok 900 - a broken line in Claude Code's files is a clear message naming the file, exit 1
  ---
  duration_ms: 37.005875
  type: 'test'
  ...
# Subtest: live, it stops when the build ends
ok 901 - live, it stops when the build ends
  ---
  duration_ms: 33.201666
  type: 'test'
  ...
# Subtest: the live view on the VM redacts the watcher's secrets in what it prints
ok 902 - the live view on the VM redacts the watcher's secrets in what it prints
  ---
  duration_ms: 30.44375
  type: 'test'
  ...
# Subtest: on the Mac the same session prints unredacted
ok 903 - on the Mac the same session prints unredacted
  ---
  duration_ms: 704.498875
  type: 'test'
  ...
# Subtest: a card with several sessions shows the latest and lists the others
ok 904 - a card with several sessions shows the latest and lists the others
  ---
  duration_ms: 59.33875
  type: 'test'
  ...
# Subtest: --list, a number and no argument choose as temper tree does
ok 905 - --list, a number and no argument choose as temper tree does
  ---
  duration_ms: 50.369375
  type: 'test'
  ...
# Subtest: with several running builds it lists them to pick from
ok 906 - with several running builds it lists them to pick from
  ---
  duration_ms: 21.302375
  type: 'test'
  ...
# Subtest: bad arguments are usage errors (exit 2)
ok 907 - bad arguments are usage errors (exit 2)
  ---
  duration_ms: 14.671834
  type: 'test'
  ...
# Subtest: on the Mac a ticket says to run it on the VM
ok 908 - on the Mac a ticket says to run it on the VM
  ---
  duration_ms: 1.002166
  type: 'test'
  ...
# Subtest: with the session's files gone, it prints the card's readable record from Kaneo
ok 909 - with the session's files gone, it prints the card's readable record from Kaneo
  ---
  duration_ms: 27.309417
  type: 'test'
  ...
# Subtest: with --agent, only that agent's section of the card's record
ok 910 - with --agent, only that agent's section of the card's record
  ---
  duration_ms: 19.902875
  type: 'test'
  ...
# Subtest: with --agent, a record cut on the card is refused, as its agents cannot be numbered
ok 911 - with --agent, a record cut on the card is refused, as its agents cannot be numbered
  ---
  duration_ms: 17.442709
  type: 'test'
  ...
# Subtest: a link to anywhere but Kaneo is not followed with the token
ok 912 - a link to anywhere but Kaneo is not followed with the token
  ---
  duration_ms: 18.890959
  type: 'test'
  ...
# Subtest: each session without a readable record is named, and the latest with one is printed
ok 913 - each session without a readable record is named, and the latest with one is printed
  ---
  duration_ms: 15.410458
  type: 'test'
  ...
# Subtest: a card whose sessions all lack a readable record lists them and says so
ok 914 - a card whose sessions all lack a readable record lists them and says so
  ---
  duration_ms: 16.123209
  type: 'test'
  ...
# Subtest: a session with only the raw transcript has no readable record
ok 915 - a session with only the raw transcript has no readable record
  ---
  duration_ms: 17.448625
  type: 'test'
  ...
# Subtest: a ticket on no watched board is no build found
ok 916 - a ticket on no watched board is no build found
  ---
  duration_ms: 21.704417
  type: 'test'
  ...
# Subtest: temper --help lists session, and its help says what it shows
ok 917 - temper --help lists session, and its help says what it shows
  ---
  duration_ms: 2.189167
  type: 'test'
  ...
# Subtest: a healthy VM with a card building
ok 918 - a healthy VM with a card building
  ---
  duration_ms: 2850.822833
  type: 'test'
  ...
# Subtest: the Limits line
    # Subtest: status says both are off when nothing is set
    ok 1 - status says both are off when nothing is set
      ---
      duration_ms: 227.579459
      type: 'test'
      ...
    # Subtest: status shows the values when set
    ok 2 - status shows the values when set
      ---
      duration_ms: 247.465041
      type: 'test'
      ...
    # Subtest: status says unknown when watch.json can't be read
    ok 3 - status says unknown when watch.json can't be read
      ---
      duration_ms: 222.897042
      type: 'test'
      ...
    1..3
ok 919 - the Limits line
  ---
  duration_ms: 249.49325
  type: 'suite'
  ...
# Subtest: the Auto-update line
    # Subtest: status shows the last update and the next run
    ok 1 - status shows the last update and the next run
      ---
      duration_ms: 335.481708
      type: 'test'
      ...
    # Subtest: status shows newest
    ok 2 - status shows newest
      ---
      duration_ms: 322.398958
      type: 'test'
      ...
    # Subtest: status shows skipped
    ok 3 - status shows skipped
      ---
      duration_ms: 326.218334
      type: 'test'
      ...
    # Subtest: status shows the installed version as newest once a skipped one is installed by hand
    ok 4 - status shows the installed version as newest once a skipped one is installed by hand
      ---
      duration_ms: 326.643667
      type: 'test'
      ...
    # Subtest: status shows failed with why
    ok 5 - status shows failed with why
      ---
      duration_ms: 317.845959
      type: 'test'
      ...
    # Subtest: status says it hasn't run yet
    ok 6 - status says it hasn't run yet
      ---
      duration_ms: 326.376667
      type: 'test'
      ...
    # Subtest: status leaves the next run out when systemd names none
    ok 7 - status leaves the next run out when systemd names none
      ---
      duration_ms: 307.111208
      type: 'test'
      ...
    # Subtest: status says it is off
    ok 8 - status says it is off
      ---
      duration_ms: 354.959333
      type: 'test'
      ...
    # Subtest: status says unknown when watch.json can't be read
    ok 9 - status says unknown when watch.json can't be read
      ---
      duration_ms: 274.038125
      type: 'test'
      ...
    # Subtest: status warns when on and the timer is missing
    ok 10 - status warns when on and the timer is missing
      ---
      duration_ms: 268.981708
      type: 'test'
      ...
    # Subtest: no warning with no watcher installed
    ok 11 - no warning with no watcher installed
      ---
      duration_ms: 49.40125
      type: 'test'
      ...
    1..11
ok 920 - the Auto-update line
  ---
  duration_ms: 913.571459
  type: 'suite'
  ...
# Subtest: what is broken comes after what is fine, with its fix, then the warnings
ok 921 - what is broken comes after what is fine, with its fix, then the warnings
  ---
  duration_ms: 181.745166
  type: 'test'
  ...
# Subtest: the settings check
    # Subtest: a bad watch key is fixed with temper boards
    ok 1 - a bad watch key is fixed with temper boards
      ---
      duration_ms: 186.853167
      type: 'test'
      ...
    # Subtest: another bad value is fixed in watch.json
    ok 2 - another bad value is fixed in watch.json
      ---
      duration_ms: 149.278709
      type: 'test'
      ...
    # Subtest: an unknown key is the broken settings check
    ok 3 - an unknown key is the broken settings check
      ---
      duration_ms: 171.201958
      type: 'test'
      ...
    # Subtest: a watch.json that reads gives no settings check
    ok 4 - a watch.json that reads gives no settings check
      ---
      duration_ms: 165.393667
      type: 'test'
      ...
    1..4
ok 922 - the settings check
  ---
  duration_ms: 672.926666
  type: 'suite'
  ...
# Subtest: status says what the watcher builds from
ok 923 - status says what the watcher builds from
  ---
  duration_ms: 325.457208
  type: 'test'
  ...
# Subtest: status says what the watcher builds from when Kaneo cannot be read
ok 924 - status says what the watcher builds from when Kaneo cannot be read
  ---
  duration_ms: 162.867209
  type: 'test'
  ...
# Subtest: status checks GitHub only for watched boards
ok 925 - status checks GitHub only for watched boards
  ---
  duration_ms: 171.746125
  type: 'test'
  ...
# Subtest: a bad entry is a broken check in status
ok 926 - a bad entry is a broken check in status
  ---
  duration_ms: 220.96375
  type: 'test'
  ...
# Subtest: broken
    # Subtest: an old gh
    ok 1 - an old gh
      ---
      duration_ms: 1197.95125
      type: 'test'
      ...
    # Subtest: no gh
    ok 2 - no gh
      ---
      duration_ms: 252.0015
      type: 'test'
      ...
    # Subtest: no git
    ok 3 - no git
      ---
      duration_ms: 233.6595
      type: 'test'
      ...
    # Subtest: no npm
    ok 4 - no npm
      ---
      duration_ms: 228.127375
      type: 'test'
      ...
    # Subtest: no claude
    ok 5 - no claude
      ---
      duration_ms: 204.783416
      type: 'test'
      ...
    # Subtest: claude signed out
    ok 6 - claude signed out
      ---
      duration_ms: 1346.381167
      type: 'test'
      ...
    # Subtest: claude signed in only by a key in this shell
    ok 7 - claude signed in only by a key in this shell
      ---
      duration_ms: 1538.261958
      type: 'test'
      ...
    # Subtest: no git identity
    ok 8 - no git identity
      ---
      duration_ms: 1549.461709
      type: 'test'
      ...
    # Subtest: lingering off
    ok 9 - lingering off
      ---
      duration_ms: 2455.244917
      type: 'test'
      ...
    # Subtest: a plugin missing
    ok 10 - a plugin missing
      ---
      duration_ms: 2575.889958
      type: 'test'
      ...
    # Subtest: a plugin installed for one project only
    ok 11 - a plugin installed for one project only
      ---
      duration_ms: 2581.1525
      type: 'test'
      ...
    # Subtest: a plugin switched off
    ok 12 - a plugin switched off
      ---
      duration_ms: 2600.663709
      type: 'test'
      ...
    # Subtest: a plugin that does not load
    ok 13 - a plugin that does not load
      ---
      duration_ms: 2234.802334
      type: 'test'
      ...
    # Subtest: a service that would not come back after a reboot
    ok 14 - a service that would not come back after a reboot
      ---
      duration_ms: 111.488959
      type: 'test'
      ...
    # Subtest: a service that failed
    ok 15 - a service that failed
      ---
      duration_ms: 121.209625
      type: 'test'
      ...
    # Subtest: a service that is switched on but not running
    ok 16 - a service that is switched on but not running
      ---
      duration_ms: 134.285958
      type: 'test'
      ...
    # Subtest: a service that keeps failing
    ok 17 - a service that keeps failing
      ---
      duration_ms: 142.43725
      type: 'test'
      ...
    # Subtest: a service that keeps failing without a word
    ok 18 - a service that keeps failing without a word
      ---
      duration_ms: 131.378042
      type: 'test'
      ...
    # Subtest: systemd not answering
    ok 19 - systemd not answering
      ---
      duration_ms: 121.653708
      type: 'test'
      ...
    # Subtest: a tool that is not on the service's PATH
    ok 20 - a tool that is not on the service's PATH
      ---
      duration_ms: 152.453
      type: 'test'
      ...
    # Subtest: an unparsable gh version
    ok 21 - an unparsable gh version
      ---
      duration_ms: 2219.46975
      type: 'test'
      ...
    # Subtest: an archived repo
    ok 22 - an archived repo
      ---
      duration_ms: 193.521209
      type: 'test'
      ...
    # Subtest: a token without Pull requests
    ok 23 - a token without Pull requests
      ---
      duration_ms: 177.290791
      type: 'test'
      ...
    # Subtest: a token without Contents
    ok 24 - a token without Contents
      ---
      duration_ms: 179.038167
      type: 'test'
      ...
    # Subtest: a board's GitHub: line that names no repo
    ok 25 - a board's GitHub: line that names no repo
      ---
      duration_ms: 153.462334
      type: 'test'
      ...
    # Subtest: a pause whose command is gone
    ok 26 - a pause whose command is gone
      ---
      duration_ms: 169.749125
      type: 'test'
      ...
    # Subtest: a gh sign-in in a keyring
    ok 27 - a gh sign-in in a keyring
      ---
      duration_ms: 2164.969916
      type: 'test'
      ...
    # Subtest: the pause of an install that is gone
    ok 28 - the pause of an install that is gone
      ---
      duration_ms: 156.213292
      type: 'test'
      ...
    # Subtest: a sign-in file others can read
    ok 29 - a sign-in file others can read
      ---
      duration_ms: 159.730625
      type: 'test'
      ...
    # Subtest: a malformed sign-in file
    ok 30 - a malformed sign-in file
      ---
      duration_ms: 136.556708
      type: 'test'
      ...
    # Subtest: a refused password
    ok 31 - a refused password
      ---
      duration_ms: 123.534333
      type: 'test'
      ...
    # Subtest: an email that is not verified
    ok 32 - an email that is not verified
      ---
      duration_ms: 123.394292
      type: 'test'
      ...
    # Subtest: an address that Kaneo does not trust
    ok 33 - an address that Kaneo does not trust
      ---
      duration_ms: 154.755
      type: 'test'
      ...
    # Subtest: boards that the watcher skips
    ok 34 - boards that the watcher skips
      ---
      duration_ms: 145.4235
      type: 'test'
      ...
    # Subtest: no Kaneo
    ok 35 - no Kaneo
      ---
      duration_ms: 161.993625
      type: 'test'
      ...
    # Subtest: Kaneo failing
    ok 36 - Kaneo failing
      ---
      duration_ms: 160.405542
      type: 'test'
      ...
    # Subtest: Kaneo failing once signed in
    ok 37 - Kaneo failing once signed in
      ---
      duration_ms: 186.032875
      type: 'test'
      ...
    # Subtest: another site's 404
    ok 38 - another site's 404
      ---
      duration_ms: 178.798417
      type: 'test'
      ...
    # Subtest: a url that isn't Kaneo's
    ok 39 - a url that isn't Kaneo's
      ---
      duration_ms: 299.117375
      type: 'test'
      ...
    # Subtest: no GitHub token
    ok 40 - no GitHub token
      ---
      duration_ms: 1385.336875
      type: 'test'
      ...
    # Subtest: a GitHub token only in this shell
    ok 41 - a GitHub token only in this shell
      ---
      duration_ms: 1871.254542
      type: 'test'
      ...
    # Subtest: a refused GitHub token
    ok 42 - a refused GitHub token
      ---
      duration_ms: 400.285917
      type: 'test'
      ...
    # Subtest: a repo without temper.md
    ok 43 - a repo without temper.md
      ---
      duration_ms: 438.036041
      type: 'test'
      ...
    # Subtest: a temper.md without its Board: line
    ok 44 - a temper.md without its Board: line
      ---
      duration_ms: 412.023042
      type: 'test'
      ...
    # Subtest: a temper.md that names another repo
    ok 45 - a temper.md that names another repo
      ---
      duration_ms: 313.6705
      type: 'test'
      ...
    # Subtest: a token without Actions
    ok 46 - a token without Actions
      ---
      duration_ms: 314.615917
      type: 'test'
      ...
    1..46
ok 927 - broken
  ---
  duration_ms: 8556.092417
  type: 'suite'
  ...
# Subtest: an unsupported Node is broken
ok 928 - an unsupported Node is broken
  ---
  duration_ms: 214.226834
  type: 'test'
  ...
# Subtest: npm's global folder must be writable
ok 929 - npm's global folder must be writable
  ---
  duration_ms: 982.306042
  type: 'test'
  ...
# Subtest: a VM with nothing on it: everything broken is listed, and nothing crashes
ok 930 - a VM with nothing on it: everything broken is listed, and nothing crashes
  ---
  duration_ms: 29.293208
  type: 'test'
  ...
# Subtest: only a warning
    # Subtest: GitHub out of reach
    ok 1 - GitHub out of reach
      ---
      duration_ms: 272.089417
      type: 'test'
      ...
    # Subtest: GitHub failing for one repo
    ok 2 - GitHub failing for one repo
      ---
      duration_ms: 256.232959
      type: 'test'
      ...
    # Subtest: the rate limit reached
    ok 3 - the rate limit reached
      ---
      duration_ms: 251.926209
      type: 'test'
      ...
    # Subtest: a secondary rate limit
    ok 4 - a secondary rate limit
      ---
      duration_ms: 245.467209
      type: 'test'
      ...
    # Subtest: a secondary rate limit told only in words
    ok 5 - a secondary rate limit told only in words
      ---
      duration_ms: 264.714833
      type: 'test'
      ...
    # Subtest: Kaneo limiting requests
    ok 6 - Kaneo limiting requests
      ---
      duration_ms: 286.019875
      type: 'test'
      ...
    # Subtest: Kaneo limiting sign-ins
    ok 7 - Kaneo limiting sign-ins
      ---
      duration_ms: 269.530167
      type: 'test'
      ...
    # Subtest: a token about to expire
    ok 8 - a token about to expire
      ---
      duration_ms: 293.021291
      type: 'test'
      ...
    1..8
ok 931 - only a warning
  ---
  duration_ms: 565.247459
  type: 'suite'
  ...
# Subtest: the expiry is told from 14 days before
ok 932 - the expiry is told from 14 days before
  ---
  duration_ms: 769.812125
  type: 'test'
  ...
# Subtest: the stored GitHub token is the one tested, and one in the shell is named
ok 933 - the stored GitHub token is the one tested, and one in the shell is named
  ---
  duration_ms: 175.352833
  type: 'test'
  ...
# Subtest: without a list of repos the token itself is still tested
ok 934 - without a list of repos the token itself is still tested
  ---
  duration_ms: 152.729166
  type: 'test'
  ...
# Subtest: a repo linked to two boards is checked once, whatever its case
ok 935 - a repo linked to two boards is checked once, whatever its case
  ---
  duration_ms: 125.272791
  type: 'test'
  ...
# Subtest: a sign-in and a token given by the caller are the ones tested
ok 936 - a sign-in and a token given by the caller are the ones tested
  ---
  duration_ms: 1.813667
  type: 'test'
  ...
# Subtest: a version in the report that is not text is shown all the same
ok 937 - a version in the report that is not text is shown all the same
  ---
  duration_ms: 114.858292
  type: 'test'
  ...
# Subtest: a token that can not be sent is refused, not a network failure
ok 938 - a token that can not be sent is refused, not a network failure
  ---
  duration_ms: 1.0765
  type: 'test'
  ...
# Subtest: a secret under test has the caller's fix, or none, and no word of the saved one
ok 939 - a secret under test has the caller's fix, or none, and no word of the saved one
  ---
  duration_ms: 3.532125
  type: 'test'
  ...
# Subtest: as the service sees it
    # Subtest: an old gh in the shell doesn't matter when the service has a new one
    ok 1 - an old gh in the shell doesn't matter when the service has a new one
      ---
      duration_ms: 211.350208
      type: 'test'
      ...
    # Subtest: a new gh in the shell doesn't help while the service has an old one
    ok 2 - a new gh in the shell doesn't help while the service has an old one
      ---
      duration_ms: 240.189583
      type: 'test'
      ...
    # Subtest: a tool that only the service has is fine
    ok 3 - a tool that only the service has is fine
      ---
      duration_ms: 243.886209
      type: 'test'
      ...
    # Subtest: temper install checks what its new unit will find
    ok 4 - temper install checks what its new unit will find
      ---
      duration_ms: 186.222125
      type: 'test'
      ...
    # Subtest: programs run in the home folder, with only the variables the service has
    ok 5 - programs run in the home folder, with only the variables the service has
      ---
      duration_ms: 1530.685042
      type: 'test'
      ...
    # Subtest: the claude and the node that the unit names are the ones checked
    ok 6 - the claude and the node that the unit names are the ones checked
      ---
      duration_ms: 1703.526166
      type: 'test'
      ...
    # Subtest: the unit written by temper has every tool the shell has
    ok 7 - the unit written by temper has every tool the shell has
      ---
      duration_ms: 282.753333
      type: 'test'
      ...
    1..7
ok 940 - as the service sees it
  ---
  duration_ms: 1914.985208
  type: 'suite'
  ...
# Subtest: text from outside can't drive the terminal
ok 941 - text from outside can't drive the terminal
  ---
  duration_ms: 1705.241166
  type: 'test'
  ...
# Subtest: a public repo is fine, but its access is not taken as shown
ok 942 - a public repo is fine, but its access is not taken as shown
  ---
  duration_ms: 150.378125
  type: 'test'
  ...
# Subtest: a missing temper.md is not counted as a repo the token can not read
ok 943 - a missing temper.md is not counted as a repo the token can not read
  ---
  duration_ms: 1.623708
  type: 'test'
  ...
# Subtest: a renamed repo is followed, and named
ok 944 - a renamed repo is followed, and named
  ---
  duration_ms: 154.6645
  type: 'test'
  ...
# Subtest: a sign-in file that can't be opened is named, with the reason
ok 945 - a sign-in file that can't be opened is named, with the reason
  ---
  duration_ms: 144.256875
  type: 'test'
  ...
# Subtest: a command at work is named, with its pause, and what it left is broken once it is gone
ok 946 - a command at work is named, with its pause, and what it left is broken once it is gone
  ---
  duration_ms: 293.330833
  type: 'test'
  ...
# Subtest: a watcher that keeps failing, or restarts on a new version, is not said to run since
ok 947 - a watcher that keeps failing, or restarts on a new version, is not said to run since
  ---
  duration_ms: 289.585875
  type: 'test'
  ...
# Subtest: systemd is asked once whether the watcher runs
ok 948 - systemd is asked once whether the watcher runs
  ---
  duration_ms: 120.91
  type: 'test'
  ...
# Subtest: paused by the user
ok 949 - paused by the user
  ---
  duration_ms: 145.29625
  type: 'test'
  ...
# Subtest: stopped on purpose: only a warning, and what the watcher last reported is not passed off as now
ok 950 - stopped on purpose: only a warning, and what the watcher last reported is not passed off as now
  ---
  duration_ms: 300.250333
  type: 'test'
  ...
# Subtest: restarting after a version change is only a warning
ok 951 - restarting after a version change is only a warning
  ---
  duration_ms: 144.405875
  type: 'test'
  ...
# Subtest: both versions when the watcher runs another one
ok 952 - both versions when the watcher runs another one
  ---
  duration_ms: 144.689875
  type: 'test'
  ...
# Subtest: after going back to an older version it is said that the watcher restarts on it, not to update
ok 953 - after going back to an older version it is said that the watcher restarts on it, not to update
  ---
  duration_ms: 539.653041
  type: 'test'
  ...
# Subtest: files that may be incomplete come first, whatever the watcher does, unless the update is still at it
ok 954 - files that may be incomplete come first, whatever the watcher does, unless the update is still at it
  ---
  duration_ms: 604.969625
  type: 'test'
  ...
# Subtest: who the running watcher acts as, when that is not who would sign in now
ok 955 - who the running watcher acts as, when that is not who would sign in now
  ---
  duration_ms: 450.1015
  type: 'test'
  ...
# Subtest: a board that is skipped for a cycle only is a warning, and a stopped watcher skips none
ok 956 - a board that is skipped for a cycle only is a warning, and a stopped watcher skips none
  ---
  duration_ms: 204.972334
  type: 'test'
  ...
# Subtest: whether a skipped board's reason passes by itself is the watcher's to say, whatever its words
ok 957 - whether a skipped board's reason passes by itself is the watcher's to say, whatever its words
  ---
  duration_ms: 221.544875
  type: 'test'
  ...
# Subtest: a skipped board's own fix is shown, and none when the watcher knows of none
ok 958 - a skipped board's own fix is shown, and none when the watcher knows of none
  ---
  duration_ms: 111.800792
  type: 'test'
  ...
# Subtest: a bot that is in no workspace yet is fine, and what is next is said
ok 959 - a bot that is in no workspace yet is fine, and what is next is said
  ---
  duration_ms: 139.3485
  type: 'test'
  ...
# Subtest: it signs in once, and out again
ok 960 - it signs in once, and out again
  ---
  duration_ms: 120.913083
  type: 'test'
  ...
# Subtest: no report and one cut short both say so
ok 961 - no report and one cut short both say so
  ---
  duration_ms: 500.643917
  type: 'test'
  ...
# Subtest: what is open, in plain words
ok 962 - what is open, in plain words
  ---
  duration_ms: 111.714375
  type: 'test'
  ...
# Subtest: the last ten events, newest first, without control characters
ok 963 - the last ten events, newest first, without control characters
  ---
  duration_ms: 115.755792
  type: 'test'
  ...
# (node:39705) ExperimentalWarning: The MockTimers API is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: a check of Kaneo that is cancelled, or takes too long, ends its session first
ok 964 - a check of Kaneo that is cancelled, or takes too long, ends its session first
  ---
  duration_ms: 30.806875
  type: 'test'
  ...
# Subtest: a sign-in that Kaneo answers only after Ctrl-C is ended too
ok 965 - a sign-in that Kaneo answers only after Ctrl-C is ended too
  ---
  duration_ms: 102.138292
  type: 'test'
  ...
# Subtest: a Kaneo that does not answer the sign-out either holds up Ctrl-C for 2 seconds
ok 966 - a Kaneo that does not answer the sign-out either holds up Ctrl-C for 2 seconds
  ---
  duration_ms: 2054.724583
  type: 'test'
  ...
# Subtest: Ctrl-C leaves no session of any command that signs in
ok 967 - Ctrl-C leaves no session of any command that signs in
  ---
  duration_ms: 427.955833
  type: 'test'
  ...
# Subtest: a sign-in saved with capitals is still the one the watcher acts as
ok 968 - a sign-in saved with capitals is still the one the watcher acts as
  ---
  duration_ms: 97.954166
  type: 'test'
  ...
# Subtest: requests that never answer end it in 20 seconds
ok 969 - requests that never answer end it in 20 seconds
  ---
  duration_ms: 103.332833
  type: 'test'
  ...
# Subtest: programs that never answer are cut off, and each says so
ok 970 - programs that never answer are cut off, and each says so
  ---
  duration_ms: 251.5885
  type: 'test'
  ...
# Subtest: Ctrl-C ends it without a report
ok 971 - Ctrl-C ends it without a report
  ---
  duration_ms: 2051.8265
  type: 'test'
  ...
# Subtest: it writes nothing, asks nothing, and prints no secret
ok 972 - it writes nothing, asks nothing, and prints no secret
  ---
  duration_ms: 114.829042
  type: 'test'
  ...
# Subtest: it takes no arguments
ok 973 - it takes no arguments
  ---
  duration_ms: 46.885709
  type: 'test'
  ...
# Subtest: timer units
    # Subtest: writeTimer writes both units from the watcher's unit and enables the timer
    ok 1 - writeTimer writes both units from the watcher's unit and enables the timer
      ---
      duration_ms: 1127.951625
      type: 'test'
      ...
    # Subtest: writeTimer needs the watcher's unit to run the update as
    ok 2 - writeTimer needs the watcher's unit to run the update as
      ---
      duration_ms: 1.193958
      type: 'test'
      ...
    # Subtest: removeTimer disables and deletes both, and does nothing when they are gone
    ok 3 - removeTimer disables and deletes both, and does nothing when they are gone
      ---
      duration_ms: 99.209834
      type: 'test'
      ...
    # Subtest: removeTimer deletes a service left without its timer, without asking systemd to disable the timer
    ok 4 - removeTimer deletes a service left without its timer, without asking systemd to disable the timer
      ---
      duration_ms: 82.768625
      type: 'test'
      ...
    # Subtest: timerFacts throws when systemd cannot be asked, and asks nothing without a timer file
    ok 5 - timerFacts throws when systemd cannot be asked, and asks nothing without a timer file
      ---
      duration_ms: 89.138833
      type: 'test'
      ...
    # Subtest: timerFacts reads the next run in UTC
    ok 6 - timerFacts reads the next run in UTC
      ---
      duration_ms: 170.216333
      type: 'test'
      ...
    1..6
ok 974 - timer units
  ---
  duration_ms: 1571.056083
  type: 'suite'
  ...
# Subtest: real systemd
    # Subtest: systemd takes both units and the schedule as written
    ok 1 - systemd takes both units and the schedule as written
      ---
      duration_ms: 1840.247166
      type: 'test'
      ...
    1..1
ok 975 - real systemd
  ---
  duration_ms: 1840.517125
  type: 'suite'
  ...
# Subtest: a secret is read in raw mode and none of it is written
ok 976 - a secret is read in raw mode and none of it is written
  ---
  duration_ms: 7.832625
  type: 'test'
  ...
# Subtest: a pasted secret is one answer however it arrives
ok 977 - a pasted secret is one answer however it arrives
  ---
  duration_ms: 49.544084
  type: 'test'
  ...
# Subtest: a secret can be corrected, and other keys leave it alone
ok 978 - a secret can be corrected, and other keys leave it alone
  ---
  duration_ms: 65.377833
  type: 'test'
  ...
# Subtest: the terminal is normal again however a secret ends
ok 979 - the terminal is normal again however a secret ends
  ---
  duration_ms: 40.618291
  type: 'test'
  ...
# Subtest: ask gives the line without the spaces round it
ok 980 - ask gives the line without the spaces round it
  ---
  duration_ms: 5.752958
  type: 'test'
  ...
# Subtest: what is pasted after the answer to ask is not shown
ok 981 - what is pasted after the answer to ask is not shown
  ---
  duration_ms: 5.479083
  type: 'test'
  ...
# Subtest: Ctrl-C, Ctrl-D and a signal cancel ask and confirm
ok 982 - Ctrl-C, Ctrl-D and a signal cancel ask and confirm
  ---
  duration_ms: 33.479667
  type: 'test'
  ...
# Subtest: confirm is Yes only for y or yes
ok 983 - confirm is Yes only for y or yes
  ---
  duration_ms: 54.823625
  type: 'test'
  ...
# Subtest: questions follow each other on one terminal
ok 984 - questions follow each other on one terminal
  ---
  duration_ms: 16.953958
  type: 'test'
  ...
# Subtest: without a terminal nothing is asked
ok 985 - without a terminal nothing is asked
  ---
  duration_ms: 0.680083
  type: 'test'
  ...
# Subtest: an empty secret is asked for again
ok 986 - an empty secret is asked for again
  ---
  duration_ms: 19.0745
  type: 'test'
  ...
# Subtest: a secret that may be left out is given back empty
ok 987 - a secret that may be left out is given back empty
  ---
  duration_ms: 7.821833
  type: 'test'
  ...
# Subtest: a line can be corrected as it is typed, and the screen follows
ok 988 - a line can be corrected as it is typed, and the screen follows
  ---
  duration_ms: 7.93675
  type: 'test'
  ...
# Subtest: the terminal stays quiet from the first question until it is closed
ok 989 - the terminal stays quiet from the first question until it is closed
  ---
  duration_ms: 4.942459
  type: 'test'
  ...
# Subtest: no running build says so
ok 990 - no running build says so
  ---
  duration_ms: 3.73475
  type: 'test'
  ...
# Subtest: one running card build is drawn with the limits on the top line
ok 991 - one running card build is drawn with the limits on the top line
  ---
  duration_ms: 8.006375
  type: 'test'
  ...
# Subtest: a settings error leaves the limits out of the top line
ok 992 - a settings error leaves the limits out of the top line
  ---
  duration_ms: 6.892917
  type: 'test'
  ...
# Subtest: several running builds are listed to pick from
ok 993 - several running builds are listed to pick from
  ---
  duration_ms: 2130.075666
  type: 'test'
  ...
# Subtest: ticket shows that card's finished build
ok 994 - ticket shows that card's finished build
  ---
  duration_ms: 12.711291
  type: 'test'
  ...
# Subtest: ticket with no build
ok 995 - ticket with no build
  ---
  duration_ms: 21.64075
  type: 'test'
  ...
# Subtest: --list numbers the recent builds
ok 996 - --list numbers the recent builds
  ---
  duration_ms: 8.27175
  type: 'test'
  ...
# Subtest: number opens the build from the list
ok 997 - number opens the build from the list
  ---
  duration_ms: 54.107291
  type: 'test'
  ...
# Subtest: a running build older than the 20th is listed and opens by number
ok 998 - a running build older than the 20th is listed and opens by number
  ---
  duration_ms: 15.981
  type: 'test'
  ...
# Subtest: the picker numbers running builds older than the 20th on from 21
ok 999 - the picker numbers running builds older than the 20th on from 21
  ---
  duration_ms: 23.971291
  type: 'test'
  ...
# Subtest: number out of range
ok 1000 - number out of range
  ---
  duration_ms: 5.657584
  type: 'test'
  ...
# Subtest: bad arguments are usage errors (exit 2)
ok 1001 - bad arguments are usage errors (exit 2)
  ---
  duration_ms: 8.69075
  type: 'test'
  ...
# Subtest: on macOS tree runs while status still refuses
ok 1002 - on macOS tree runs while status still refuses
  ---
  duration_ms: 39.306125
  type: 'test'
  ...
# Subtest: on macOS, from a worktree, it shows the main checkout's builds and its worktrees'
ok 1003 - on macOS, from a worktree, it shows the main checkout's builds and its worktrees'
  ---
  duration_ms: 34.433458
  type: 'test'
  ...
# Subtest: on macOS, in a submodule, it keeps to the submodule
ok 1004 - on macOS, in a submodule, it keeps to the submodule
  ---
  duration_ms: 1373.265666
  type: 'test'
  ...
# Subtest: on macOS a ticket says to run it on the VM
ok 1005 - on macOS a ticket says to run it on the VM
  ---
  duration_ms: 2.015417
  type: 'test'
  ...
# Subtest: on macOS outside a git repo
ok 1006 - on macOS outside a git repo
  ---
  duration_ms: 14.72425
  type: 'test'
  ...
# Subtest: on Linux, root is still refused
ok 1007 - on Linux, root is still refused
  ---
  duration_ms: 1.521375
  type: 'test'
  ...
# Subtest: not a terminal prints once
ok 1008 - not a terminal prints once
  ---
  duration_ms: 6.41175
  type: 'test'
  ...
# Subtest: a terminal redraws every 2 s until the build finishes
ok 1009 - a terminal redraws every 2 s until the build finishes
  ---
  duration_ms: 11.216291
  type: 'test'
  ...
# Subtest: Ctrl-C ends the live tree with exit 0
ok 1010 - Ctrl-C ends the live tree with exit 0
  ---
  duration_ms: 7.574084
  type: 'test'
  ...
# Subtest: Ctrl-C in a real terminal ends the live tree with exit 0
ok 1011 - Ctrl-C in a real terminal ends the live tree with exit 0
  ---
  duration_ms: 899.508958
  type: 'test'
  ...
# Subtest: a live view survives a meta caught mid-rewrite
ok 1012 - a live view survives a meta caught mid-rewrite
  ---
  duration_ms: 7.9935
  type: 'test'
  ...
# Subtest: a live view stops after three failed reads in a row
ok 1013 - a live view stops after three failed reads in a row
  ---
  duration_ms: 7.3945
  type: 'test'
  ...
# Subtest: an unreadable tree is a clear error
ok 1014 - an unreadable tree is a clear error
  ---
  duration_ms: 5.805291
  type: 'test'
  ...
# Subtest: temper --help lists tree
ok 1015 - temper --help lists tree
  ---
  duration_ms: 0.901834
  type: 'test'
  ...
# Subtest: temper tree --help explains the forms, the redraw and the marks
ok 1016 - temper tree --help explains the forms, the redraw and the marks
  ---
  duration_ms: 1.040375
  type: 'test'
  ...
# Subtest: temper uninstall
    # Subtest: y removes the service, the keys and every file of temper, and nothing else in the home folder
    ok 1 - y removes the service, the keys and every file of temper, and nothing else in the home folder
      ---
      duration_ms: 8202.868291
      type: 'test'
      ...
    # Subtest: uninstall removes the timer whatever the setting
    ok 2 - uninstall removes the timer whatever the setting
      ---
      duration_ms: 11286.900667
      type: 'test'
      ...
    # Subtest: uninstall removes the timer and update units even when nothing else is left
    ok 3 - uninstall removes the timer and update units even when nothing else is left
      ---
      duration_ms: 14814.518958
      type: 'test'
      ...
    # Subtest: Enter keeps the files, and says how to go on or delete them later
    ok 4 - Enter keeps the files, and says how to go on or delete them later
      ---
      duration_ms: 6374.66725
      type: 'test'
      ...
    # Subtest: a second run goes straight to the question, and a third finds nothing
    ok 5 - a second run goes straight to the question, and a third finds nothing
      ---
      duration_ms: 8455.500208
      type: 'test'
      ...
    # Subtest: without a terminal the service goes and the files stay
    ok 6 - without a terminal the service goes and the files stay
      ---
      duration_ms: 1880.837792
      type: 'test'
      ...
    # Subtest: Ctrl-C at the question keeps the files and lets go of the lock
    ok 7 - Ctrl-C at the question keeps the files and lets go of the lock
      ---
      duration_ms: 2630.058125
      type: 'test'
      ...
    # Subtest: is refused while another command is at work, and holds the lock itself at the question
    ok 8 - is refused while another command is at work, and holds the lock itself at the question
      ---
      duration_ms: 2917.906584
      type: 'test'
      ...
    1..8
ok 1017 - temper uninstall
  ---
  duration_ms: 15901.420833
  type: 'suite'
  ...
# Subtest: a card being built
    # Subtest: is named first, and anything but y changes nothing
    ok 1 - is named first, and anything but y changes nothing
      ---
      duration_ms: 651.081084
      type: 'test'
      ...
    # Subtest: is cut off after y, and then the files are asked about
    ok 2 - is cut off after y, and then the files are asked about
      ---
      duration_ms: 1129.641125
      type: 'test'
      ...
    # Subtest: is not cut off without a terminal
    ok 3 - is not cut off without a terminal
      ---
      duration_ms: 258.72725
      type: 'test'
      ...
    1..3
ok 1018 - a card being built
  ---
  duration_ms: 1328.5485
  type: 'suite'
  ...
# Subtest: the watcher's keys in Kaneo
    # Subtest: only this host's go, once the watcher is off, whatever is answered, and the session ends
    ok 1 - only this host's go, once the watcher is off, whatever is answered, and the session ends
      ---
      duration_ms: 6122.118292
      type: 'test'
      ...
    # Subtest: a Kaneo that is out of reach or refuses is said, and stops nothing
    ok 2 - a Kaneo that is out of reach or refuses is said, and stops nothing
      ---
      duration_ms: 6990.039167
      type: 'test'
      ...
    # Subtest: a sign-in that is missing or unreadable is said, and stops nothing
    ok 3 - a sign-in that is missing or unreadable is said, and stops nothing
      ---
      duration_ms: 4935.458708
      type: 'test'
      ...
    # Subtest: Ctrl-C while Kaneo answers leaves no session, and the next run goes on from there
    ok 4 - Ctrl-C while Kaneo answers leaves no session, and the next run goes on from there
      ---
      duration_ms: 371.322125
      type: 'test'
      ...
    1..4
ok 1019 - the watcher's keys in Kaneo
  ---
  duration_ms: 7266.027334
  type: 'suite'
  ...
# Subtest: what is said before the files go
    # Subtest: each branch, stash, worktree and trash item with work only here
    ok 1 - each branch, stash, worktree and trash item with work only here
      ---
      duration_ms: 2882.038375
      type: 'test'
      ...
    # Subtest: each file and folder there that temper did not make
    ok 2 - each file and folder there that temper did not make
      ---
      duration_ms: 1831.456667
      type: 'test'
      ...
    # Subtest: that files which git ignores go as well, when there are some outside node_modules
    ok 3 - that files which git ignores go as well, when there are some outside node_modules
      ---
      duration_ms: 6945.930834
      type: 'test'
      ...
    # Subtest: a mirror or a worktree that can't be looked into is not said to hold work
    ok 4 - a mirror or a worktree that can't be looked into is not said to hold work
      ---
      duration_ms: 1670.879334
      type: 'test'
      ...
    # Subtest: a commit that only a mirror has, when its clone is gone
    ok 5 - a commit that only a mirror has, when its clone is gone
      ---
      duration_ms: 2669.027875
      type: 'test'
      ...
    # Subtest: that GitHub gives no answer, and for which branches
    ok 6 - that GitHub gives no answer, and for which branches
      ---
      duration_ms: 3130.522917
      type: 'test'
      ...
    # Subtest: the user's own Kaneo key, and what else lies in that folder, stays
    ok 7 - the user's own Kaneo key, and what else lies in that folder, stays
      ---
      duration_ms: 4554.821375
      type: 'test'
      ...
    # Subtest: that Docker doesn't answer
    ok 8 - that Docker doesn't answer
      ---
      duration_ms: 4490.836541
      type: 'test'
      ...
    # Subtest: work that is new since the question opened stops it, and it asks again
    ok 9 - work that is new since the question opened stops it, and it asks again
      ---
      duration_ms: 2663.951375
      type: 'test'
      ...
    1..9
ok 1020 - what is said before the files go
  ---
  duration_ms: 9271.0925
  type: 'suite'
  ...
# Subtest: links and disks
    # Subtest: a folder that is a link: the link goes, what it leads to stays, and that is said
    ok 1 - a folder that is a link: the link goes, what it leads to stays, and that is said
      ---
      duration_ms: 3225.178208
      type: 'test'
      ...
    # Subtest: a link to a folder with the user's own key stays, as that key would be out of reach
    ok 2 - a link to a folder with the user's own key stays, as that key would be out of reach
      ---
      duration_ms: 3177.286042
      type: 'test'
      ...
    # Subtest: a link further down is deleted, never followed
    ok 3 - a link further down is deleted, never followed
      ---
      duration_ms: 2765.085125
      type: 'test'
      ...
    # Subtest: what is mounted inside stays, and that is said
    ok 4 - what is mounted inside stays, and that is said
      ---
      duration_ms: 2533.951083
      type: 'test'
      ...
    1..4
ok 1021 - links and disks
  ---
  duration_ms: 3403.441458
  type: 'suite'
  ...
# Subtest: what fails
    # Subtest: a file that can't be deleted is named, the rest goes, exit 1, and the next run offers what is left
    ok 1 - a file that can't be deleted is named, the rest goes, exit 1, and the next run offers what is left
      ---
      duration_ms: 6586.89975
      type: 'test'
      ...
    # Subtest: a folder that can't be read is no reason to stop: it is offered, and named when it stays
    ok 2 - a folder that can't be read is no reason to stop: it is offered, and named when it stays
      ---
      duration_ms: 3789.183208
      type: 'test'
      ...
    # Subtest: another command that begins as the state folder goes keeps its lock
    ok 3 - another command that begins as the state folder goes keeps its lock
      ---
      duration_ms: 4278.698542
      type: 'test'
      ...
    # Subtest: Docker that keeps a container is named, and the files go
    ok 4 - Docker that keeps a container is named, and the files go
      ---
      duration_ms: 5086.050916
      type: 'test'
      ...
    # Subtest: Ctrl-C while deleting stops it, and the next run finishes
    ok 5 - Ctrl-C while deleting stops it, and the next run finishes
      ---
      duration_ms: 1964.750458
      type: 'test'
      ...
    1..5
ok 1022 - what fails
  ---
  duration_ms: 6586.986375
  type: 'suite'
  ...
# Subtest: a half-broken VM
    # Subtest: systemd that gives no answer: refused, with a unit file or without
    ok 1 - systemd that gives no answer: refused, with a unit file or without
      ---
      duration_ms: 1717.624375
      type: 'test'
      ...
    # Subtest: a service that runs on though its file is gone is stopped
    ok 2 - a service that runs on though its file is gone is stopped
      ---
      duration_ms: 5880.105958
      type: 'test'
      ...
    # Subtest: a watcher that runs outside its service: refused, with the way to stop it
    ok 3 - a watcher that runs outside its service: refused, with the way to stop it
      ---
      duration_ms: 642.615334
      type: 'test'
      ...
    # Subtest: a watcher started by hand, over which the service keeps starting again: its files and its keys stay
    ok 4 - a watcher started by hand, over which the service keeps starting again: its files and its keys stay
      ---
      duration_ms: 640.872542
      type: 'test'
      ...
    # Subtest: a watcher started by hand while the question is open keeps its files
    ok 5 - a watcher started by hand while the question is open keeps its files
      ---
      duration_ms: 5310.029708
      type: 'test'
      ...
    # Subtest: a service that is still stopping is waited for by the user, not killed
    ok 6 - a service that is still stopping is waited for by the user, not killed
      ---
      duration_ms: 222.085583
      type: 'test'
      ...
    # Subtest: a card session's file that can't be read stops nothing, and is said
    ok 7 - a card session's file that can't be read stops nothing, and is said
      ---
      duration_ms: 6252.983458
      type: 'test'
      ...
    # Subtest: a state folder that can not take the lock
        # Subtest: a link to a place that is gone is deleted, and the lock is taken
        ok 1 - a link to a place that is gone is deleted, and the lock is taken
          ---
          duration_ms: 5113.411
          type: 'test'
          ...
        # Subtest: a file in its place: it goes on without the lock, names the file, and deletes it after y
        ok 2 - a file in its place: it goes on without the lock, names the file, and deletes it after y
          ---
          duration_ms: 4901.184667
          type: 'test'
          ...
        # Subtest: one that takes no new file, as on a full disk: the service, the keys and the rest go
        ok 3 - one that takes no new file, as on a full disk: the service, the keys and the rest go
          ---
          duration_ms: 4223.23825
          type: 'test'
          ...
        # Subtest: another temper command is then found by its process
        ok 4 - another temper command is then found by its process # SKIP
          ---
          duration_ms: 0.094625
          type: 'test'
          ...
        1..4
    ok 8 - a state folder that can not take the lock
      ---
      duration_ms: 5113.573875
      type: 'suite'
      ...
    # Subtest: a card session that a killed watcher left running is ended
    ok 9 - a card session that a killed watcher left running is ended
      ---
      duration_ms: 1724.962084
      type: 'test'
      ...
    # Subtest: a stopped service, and the unit of another copy or of an old temper-watch
    ok 10 - a stopped service, and the unit of another copy or of an old temper-watch
      ---
      duration_ms: 3421.128458
      type: 'test'
      ...
    # Subtest: no files, gh, Docker or lingering: what does not apply is not said
    ok 11 - no files, gh, Docker or lingering: what does not apply is not said
      ---
      duration_ms: 650.809
      type: 'test'
      ...
    # Subtest: the user's own sign-in in gh is not said to be on the page of tokens
    ok 12 - the user's own sign-in in gh is not said to be on the page of tokens
      ---
      duration_ms: 1800.543375
      type: 'test'
      ...
    # Subtest: a sign-in alone is asked about, and Enter leaves nothing new behind
    ok 13 - a sign-in alone is asked about, and Enter leaves nothing new behind
      ---
      duration_ms: 1576.403208
      type: 'test'
      ...
    1..13
ok 1023 - a half-broken VM
  ---
  duration_ms: 9747.656625
  type: 'suite'
  ...
# Subtest: without git it says that it can't look at the clones
ok 1024 - without git it says that it can't look at the clones
  ---
  duration_ms: 531.415
  type: 'test'
  ...
# Subtest: temper update
    # Subtest: with nothing newer it says so and changes nothing
    ok 1 - with nothing newer it says so and changes nothing
      ---
      duration_ms: 6480.987333
      type: 'test'
      ...
    # Subtest: versions are compared as numbers
    ok 2 - versions are compared as numbers
      ---
      duration_ms: 9596.849542
      type: 'test'
      ...
    # Subtest: a watcher still on an older version is only restarted
    ok 3 - a watcher still on an older version is only restarted
      ---
      duration_ms: 5496.369584
      type: 'test'
      ...
    # Subtest: a watcher stopped while the update waits stays stopped, on every path
    ok 4 - a watcher stopped while the update waits stays stopped, on every path
      ---
      duration_ms: 7758.525208
      type: 'test'
      ...
    # Subtest: a newer version is installed when the card is done, and finishes its own update
    ok 5 - a newer version is installed when the card is done, and finishes its own update
      ---
      duration_ms: 4455.448125
      type: 'test'
      ...
    # Subtest: --now does not wait for the card
    ok 6 - --now does not wait for the card
      ---
      duration_ms: 3865.738
      type: 'test'
      ...
    # Subtest: a paused watcher stays paused, and a stopped one stopped
    ok 7 - a paused watcher stays paused, and a stopped one stopped
      ---
      duration_ms: 3776.01525
      type: 'test'
      ...
    # Subtest: with no watcher installed only temper and the plugins are updated
    ok 8 - with no watcher installed only temper and the plugins are updated
      ---
      duration_ms: 382.647208
      type: 'test'
      ...
    # Subtest: a plugin that can not be updated is a warning with the command to run
    ok 9 - a plugin that can not be updated is a warning with the command to run
      ---
      duration_ms: 3211.20275
      type: 'test'
      ...
    # Subtest: a failed npm install starts the old version again
    ok 10 - a failed npm install starts the old version again
      ---
      duration_ms: 5328.001083
      type: 'test'
      ...
    # Subtest: an npm that leaves temper in pieces says how to repair it, and starts nothing
    ok 11 - an npm that leaves temper in pieces says how to repair it, and starts nothing
      ---
      duration_ms: 939.00925
      type: 'test'
      ...
    # Subtest: a new version that ends at once is left to systemd, and putting the old one back is enough
    ok 12 - a new version that ends at once is left to systemd, and putting the old one back is enough
      ---
      duration_ms: 2535.99625
      type: 'test'
      ...
    # Subtest: a new version that ends after a while is left to systemd, and putting the old one back is enough
    ok 13 - a new version that ends after a while is left to systemd, and putting the old one back is enough
      ---
      duration_ms: 3370.544584
      type: 'test'
      ...
    # Subtest: a new version that runs but reports nothing is said to, and the way back restarts it
    ok 14 - a new version that runs but reports nothing is said to, and the way back restarts it
      ---
      duration_ms: 2592.637375
      type: 'test'
      ...
    # Subtest: a new version that ends without an error is not started by systemd, so the way back starts it
    ok 15 - a new version that ends without an error is not started by systemd, so the way back starts it
      ---
      duration_ms: 1071.921709
      type: 'test'
      ...
    # Subtest: when the service file changed, the way back puts the old one there too
    ok 16 - when the service file changed, the way back puts the old one there too
      ---
      duration_ms: 1003.315666
      type: 'test'
      ...
    # Subtest: an update tried again goes to the newest version again
    ok 17 - an update tried again goes to the newest version again
      ---
      duration_ms: 4465.48475
      type: 'test'
      ...
    # Subtest: a new version whose own code does not run is an error, and the watcher is started all the same
    ok 18 - a new version whose own code does not run is an error, and the watcher is started all the same
      ---
      duration_ms: 2442.21025
      type: 'test'
      ...
    # Subtest: a global npm folder that can't be written stops before the wait
    ok 19 - a global npm folder that can't be written stops before the wait
      ---
      duration_ms: 108.140875
      type: 'test'
      ...
    # Subtest: a temper that isn't npm's global one says so and stops
    ok 20 - a temper that isn't npm's global one says so and stops
      ---
      duration_ms: 120.495667
      type: 'test'
      ...
    # Subtest: a version that is not plain never reaches a command line
    ok 21 - a version that is not plain never reaches a command line
      ---
      duration_ms: 4812.55
      type: 'test'
      ...
    # Subtest: npm not answering changes nothing
    ok 22 - npm not answering changes nothing
      ---
      duration_ms: 887.887959
      type: 'test'
      ...
    # Subtest: temper not on npm yet is said in words, and nothing changes
    ok 23 - temper not on npm yet is said in words, and nothing changes
      ---
      duration_ms: 1212.840542
      type: 'test'
      ...
    # Subtest: when systemctl can not answer nothing changes
    ok 24 - when systemctl can not answer nothing changes
      ---
      duration_ms: 77.110708
      type: 'test'
      ...
    # Subtest: a watcher that can not be stopped is left running, and nothing is installed
    ok 25 - a watcher that can not be stopped is left running, and nothing is installed
      ---
      duration_ms: 1322.582542
      type: 'test'
      ...
    # Subtest: an install cut off by the time limit is not taken for whole, of the same version either
    ok 26 - an install cut off by the time limit is not taken for whole, of the same version either
      ---
      duration_ms: 4682.690125
      type: 'test'
      ...
    # Subtest: when the events log can not be written, a whole temper is started again and half of one is not
    ok 27 - when the events log can not be written, a whole temper is started again and half of one is not
      ---
      duration_ms: 1381.116417
      type: 'test'
      ...
    # Subtest: npm gives up before temper stops it
    ok 28 - npm gives up before temper stops it
      ---
      duration_ms: 2496.0375
      type: 'test'
      ...
    # Subtest: a stop or a pause while npm runs is respected at the end
    ok 29 - a stop or a pause while npm runs is respected at the end
      ---
      duration_ms: 513.302917
      type: 'test'
      ...
    # Subtest: another update that runs is named, and left alone
    ok 30 - another update that runs is named, and left alone
      ---
      duration_ms: 42.308958
      type: 'test'
      ...
    1..30
ok 1025 - temper update
  ---
  duration_ms: 22777.225875
  type: 'suite'
  ...
# Subtest: a service that runs another copy of temper than npm's
    # Subtest: update stops before it changes anything, with a newer version or without
    ok 1 - update stops before it changes anything, with a newer version or without
      ---
      duration_ms: 193.366542
      type: 'test'
      ...
    # Subtest: status says so with the same fix, install moves the service, and then all is well
    ok 2 - status says so with the same fix, install moves the service, and then all is well
      ---
      duration_ms: 5504.526708
      type: 'test'
      ...
    # Subtest: an update that was cut off is finished all the same: temper install can't repair its files
    ok 3 - an update that was cut off is finished all the same: temper install can't repair its files
      ---
      duration_ms: 4147.147041
      type: 'test'
      ...
    # Subtest: what a killed update left is put right by install then, as status says
    ok 4 - what a killed update left is put right by install then, as status says
      ---
      duration_ms: 1582.781334
      type: 'test'
      ...
    1..4
ok 1026 - a service that runs another copy of temper than npm's
  ---
  duration_ms: 5508.109375
  type: 'suite'
  ...
# Subtest: the log of how a hand update ended
    # Subtest: a hand update logs updated with both versions
    ok 1 - a hand update logs updated with both versions
      ---
      duration_ms: 1880.40625
      type: 'test'
      ...
    # Subtest: a hand update with nothing newer logs nothing to do
    ok 2 - a hand update with nothing newer logs nothing to do
      ---
      duration_ms: 103.48325
      type: 'test'
      ...
    # Subtest: a failed npm install logs update: failed with the reason npm gave
    ok 3 - a failed npm install logs update: failed with the reason npm gave
      ---
      duration_ms: 1280.491416
      type: 'test'
      ...
    # Subtest: a warning before the failure is not taken for its reason
    ok 4 - a warning before the failure is not taken for its reason
      ---
      duration_ms: 31.353292
      type: 'test'
      ...
    # Subtest: with no header the last thing said is the reason
    ok 5 - with no header the last thing said is the reason
      ---
      duration_ms: 41.029208
      type: 'test'
      ...
    # Subtest: a warning that ends in a colon is not taken for the reason
    ok 6 - a warning that ends in a colon is not taken for the reason
      ---
      duration_ms: 34.808708
      type: 'test'
      ...
    # Subtest: a code from a Ctrl-C logs nothing
    ok 7 - a code from a Ctrl-C logs nothing
      ---
      duration_ms: 27.746333
      type: 'test'
      ...
    # Subtest: a cancelled update logs nothing
    ok 8 - a cancelled update logs nothing
      ---
      duration_ms: 143.180292
      type: 'test'
      ...
    1..8
ok 1027 - the log of how a hand update ended
  ---
  duration_ms: 1880.517208
  type: 'suite'
  ...
# Subtest: Ctrl-C during an update
    # Subtest: while it waits leaves everything as it was
    ok 1 - while it waits leaves everything as it was
      ---
      duration_ms: 109.8705
      type: 'test'
      ...
    # Subtest: once the watcher is off starts the old version again, before npm has begun
    ok 2 - once the watcher is off starts the old version again, before npm has begun
      ---
      duration_ms: 1146.551917
      type: 'test'
      ...
    # Subtest: once npm has begun finishes the update
    ok 3 - once npm has begun finishes the update
      ---
      duration_ms: 1679.238417
      type: 'test'
      ...
    1..3
ok 1028 - Ctrl-C during an update
  ---
  duration_ms: 1683.559041
  type: 'suite'
  ...
# Subtest: an update in a process of its own
    # Subtest: hang-ups, however many, do not end it, and a second Ctrl-C does
    ok 1 - hang-ups, however many, do not end it, and a second Ctrl-C does
      ---
      duration_ms: 3238.545167
      type: 'test'
      ...
    # Subtest: a second update refuses while the first runs, also under the user's own pause
    ok 2 - a second update refuses while the first runs, also under the user's own pause
      ---
      duration_ms: 2540.022042
      type: 'test'
      ...
    # Subtest: when temper alone is killed, the next waits for what it left running
    ok 3 - when temper alone is killed, the next waits for what it left running
      ---
      duration_ms: 3093.473458
      type: 'test'
      ...
    1..3
ok 1029 - an update in a process of its own
  ---
  duration_ms: 3238.62725
  type: 'suite'
  ...
# Subtest: an update that was killed is completed by the next
    # Subtest: while it waited
    ok 1 - while it waited
      ---
      duration_ms: 2347.225375
      type: 'test'
      ...
    # Subtest: after the stop
    ok 2 - after the stop
      ---
      duration_ms: 2376.898042
      type: 'test'
      ...
    # Subtest: while npm had not yet replaced anything
    ok 3 - while npm had not yet replaced anything
      ---
      duration_ms: 2351.132
      type: 'test'
      ...
    # Subtest: while npm had half of it in place
    ok 4 - while npm had half of it in place
      ---
      duration_ms: 2353.255459
      type: 'test'
      ...
    # Subtest: while npm had put the new version in place, perhaps not all of it
    ok 5 - while npm had put the new version in place, perhaps not all of it
      ---
      duration_ms: 2070.381916
      type: 'test'
      ...
    # Subtest: after npm, before the new version finished
    ok 6 - after npm, before the new version finished
      ---
      duration_ms: 2093.257708
      type: 'test'
      ...
    # Subtest: after the start, before the pause was lifted
    ok 7 - after the start, before the pause was lifted
      ---
      duration_ms: 2085.516083
      type: 'test'
      ...
    # Subtest: npm's folder of the version it was replacing is cleared, as npm fails on it, and nothing else is
    ok 8 - npm's folder of the version it was replacing is cleared, as npm fails on it, and nothing else is
      ---
      duration_ms: 1757.148958
      type: 'test'
      ...
    # Subtest: half a package is installed again also when the pause was ended, and never started
    ok 9 - half a package is installed again also when the pause was ended, and never started
      ---
      duration_ms: 2663.661959
      type: 'test'
      ...
    # Subtest: a repair that fails leaves the next one to install again, under its own pause
    ok 10 - a repair that fails leaves the next one to install again, under its own pause
      ---
      duration_ms: 3841.235292
      type: 'test'
      ...
    # Subtest: killed as npm's own sign was cleared and nothing was installed yet, under its own pause
    ok 11 - killed as npm's own sign was cleared and nothing was installed yet, under its own pause
      ---
      duration_ms: 2844.09475
      type: 'test'
      ...
    # Subtest: a repair that fails leaves the next one to install again, under the user's own pause
    ok 12 - a repair that fails leaves the next one to install again, under the user's own pause
      ---
      duration_ms: 3812.923958
      type: 'test'
      ...
    # Subtest: killed as npm's own sign was cleared and nothing was installed yet, under the user's own pause
    ok 13 - killed as npm's own sign was cleared and nothing was installed yet, under the user's own pause
      ---
      duration_ms: 2345.449292
      type: 'test'
      ...
    # Subtest: temper start does not start files that may be incomplete, and says what does
    ok 14 - temper start does not start files that may be incomplete, and says what does
      ---
      duration_ms: 182.369916
      type: 'test'
      ...
    # Subtest: Ctrl-C during a repair that has yet to begin leaves the sign of it
    ok 15 - Ctrl-C during a repair that has yet to begin leaves the sign of it
      ---
      duration_ms: 134.148333
      type: 'test'
      ...
    # Subtest: also when the user has ended its pause, or npm does not answer
    ok 16 - also when the user has ended its pause, or npm does not answer
      ---
      duration_ms: 2224.456417
      type: 'test'
      ...
    # Subtest: a stopped watcher stays stopped
    ok 17 - a stopped watcher stays stopped
      ---
      duration_ms: 498.19875
      type: 'test'
      ...
    # Subtest: a watcher that is switched on but down is started, without any trace of an update
    ok 18 - a watcher that is switched on but down is started, without any trace of an update
      ---
      duration_ms: 1624.578
      type: 'test'
      ...
    1..18
ok 1030 - an update that was killed is completed by the next
  ---
  duration_ms: 9887.105542
  type: 'suite'
  ...
# Subtest: temper finish-update
    # Subtest: is left out of the help
    ok 1 - is left out of the help
      ---
      duration_ms: 13.1225
      type: 'test'
      ...
    # Subtest: changes nothing under a running watcher
    ok 2 - changes nothing under a running watcher
      ---
      duration_ms: 54.581625
      type: 'test'
      ...
    # Subtest: the new unit keeps the claude and the folders of the old one, which this shell may not have
    ok 3 - the new unit keeps the claude and the folders of the old one, which this shell may not have
      ---
      duration_ms: 1615.138541
      type: 'test'
      ...
    # Subtest: finish-update puts the timer back when on
    ok 4 - finish-update puts the timer back when on
      ---
      duration_ms: 1612.958417
      type: 'test'
      ...
    # Subtest: finish-update removes a timer when off
    ok 5 - finish-update removes a timer when off
      ---
      duration_ms: 3677.86775
      type: 'test'
      ...
    # Subtest: off stays off through an update
    ok 6 - off stays off through an update
      ---
      duration_ms: 1451.567833
      type: 'test'
      ...
    # Subtest: a token in the shell doesn't reach claude
    ok 7 - a token in the shell doesn't reach claude
      ---
      duration_ms: 1198.776583
      type: 'test'
      ...
    1..7
ok 1031 - temper finish-update
  ---
  duration_ms: 3691.0935
  type: 'suite'
  ...
# Subtest: null list resolves to every linked board
ok 1032 - null list resolves to every linked board
  ---
  duration_ms: 0.783042
  type: 'test'
  ...
# Subtest: entries are unioned and deduplicated
ok 1033 - entries are unioned and deduplicated
  ---
  duration_ms: 0.102625
  type: 'test'
  ...
# Subtest: star on either side
ok 1034 - star on either side
  ---
  duration_ms: 0.147833
  type: 'test'
  ...
# Subtest: the board side matches in any case; the workspace side does not
ok 1035 - the board side matches in any case; the workspace side does not
  ---
  duration_ms: 0.126667
  type: 'test'
  ...
# Subtest: a star workspace says when the board exists but is not linked
ok 1036 - a star workspace says when the board exists but is not linked
  ---
  duration_ms: 0.06525
  type: 'test'
  ...
# Subtest: a board unlinked in one same-named workspace and missing in another is unlinked
ok 1037 - a board unlinked in one same-named workspace and missing in another is unlinked
  ---
  duration_ms: 0.090709
  type: 'test'
  ...
# Subtest: each kind of bad entry has its own reason
ok 1038 - each kind of bad entry has its own reason
  ---
  duration_ms: 0.07625
  type: 'test'
  ...
# Subtest: two workspaces with one name both match
ok 1039 - two workspaces with one name both match
  ---
  duration_ms: 0.049875
  type: 'test'
  ...
# Subtest: parseWatchList accepts good lists and refuses the rest
ok 1040 - parseWatchList accepts good lists and refuses the rest
  ---
  duration_ms: 0.508375
  type: 'test'
  ...
# Subtest: watchListText
ok 1041 - watchListText
  ---
  duration_ms: 0.233542
  type: 'test'
  ...
# Subtest: claims a Ready ticket by moving it to In Progress and starts /temper:card with base=main
ok 1042 - claims a Ready ticket by moving it to In Progress and starts /temper:card with base=main
  ---
  duration_ms: 8022.7005
  type: 'test'
  ...
# Subtest: resumes a card left In Progress after a restart
ok 1043 - resumes a card left In Progress after a restart
  ---
  duration_ms: 4814.415666
  type: 'test'
  ...
# Subtest: builds the top Ready card, then the other board's top card next
ok 1044 - builds the top Ready card, then the other board's top card next
  ---
  duration_ms: 5924.490416
  type: 'test'
  ...
# Subtest: one build at a time
ok 1045 - one build at a time
  ---
  duration_ms: 4914.746
  type: 'test'
  ...
# Subtest: a built ticket is landed as a PR to main in the next cycle
ok 1046 - a built ticket is landed as a PR to main in the next cycle
  ---
  duration_ms: 9395.812208
  type: 'test'
  ...
# Subtest: a card answered from Blocked back to Ready resumes from its branch
ok 1047 - a card answered from Blocked back to Ready resumes from its branch
  ---
  duration_ms: 3374.052417
  type: 'test'
  ...
# Subtest: a ticket with two branches is Blocked, and no session starts
ok 1048 - a ticket with two branches is Blocked, and no session starts
  ---
  duration_ms: 3362.661792
  type: 'test'
  ...
# Subtest: the card skill words its fix lines as the watcher matches them
ok 1049 - the card skill words its fix lines as the watcher matches them
  ---
  duration_ms: 0.36775
  type: 'test'
  ...
# Subtest: a fix line counts a fix round; the fourth blocks
ok 1050 - a fix line counts a fix round; the fourth blocks
  ---
  duration_ms: 2803.601708
  type: 'test'
  ...
# Subtest: three fix lines leave the card to finish
ok 1051 - three fix lines leave the card to finish
  ---
  duration_ms: 2661.238958
  type: 'test'
  ...
# Subtest: a failed land counts a fix round, and the fourth blocks
ok 1052 - a failed land counts a fix round, and the fourth blocks
  ---
  duration_ms: 4510.893083
  type: 'test'
  ...
# Subtest: a red CI sent back by upkeep counts a fix round
ok 1053 - a red CI sent back by upkeep counts a fix round
  ---
  duration_ms: 2057.635083
  type: 'test'
  ...
# Subtest: an upkeep that throws is noted and the cycle goes on
ok 1054 - an upkeep that throws is noted and the cycle goes on
  ---
  duration_ms: 1632.991792
  type: 'test'
  ...
# Subtest: the same upkeep failure five times over 15 minutes Blocks the card once, then goes quiet
ok 1055 - the same upkeep failure five times over 15 minutes Blocks the card once, then goes quiet
  ---
  duration_ms: 5724.892416
  type: 'test'
  ...
# Subtest: a card Blocked for failing upkeep and moved out of Blocked is followed on CI again
ok 1056 - a card Blocked for failing upkeep and moved out of Blocked is followed on CI again
  ---
  duration_ms: 1410.040334
  type: 'test'
  ...
# Subtest: a card whose PR upkeep left to the user resumes once the user moves it out of Blocked to In Progress
ok 1057 - a card whose PR upkeep left to the user resumes once the user moves it out of Blocked to In Progress
  ---
  duration_ms: 1880.938584
  type: 'test'
  ...
# Subtest: a card whose PR was left to the user, answered to Ready and cut short by a restart, is resumed
ok 1058 - a card whose PR was left to the user, answered to Ready and cut short by a restart, is resumed
  ---
  duration_ms: 2209.91325
  type: 'test'
  ...
# Subtest: a card gone from Kaneo right after its PR merged is noted, and the other board still builds
ok 1059 - a card gone from Kaneo right after its PR merged is noted, and the other board still builds
  ---
  duration_ms: 1495.346458
  type: 'test'
  ...
# Subtest: each repo gets its own clone under ~/.local/share/temper-watch/repos and the user's folders are untouched
ok 1060 - each repo gets its own clone under ~/.local/share/temper-watch/repos and the user's folders are untouched
  ---
  duration_ms: 2223.426291
  type: 'test'
  ...
# Subtest: a dirty clone waits for that board only, said once
ok 1061 - a dirty clone waits for that board only, said once
  ---
  duration_ms: 3218.001
  type: 'test'
  ...
# Subtest: a clone off main, or with a command in its git config, waits; the command never runs
ok 1062 - a clone off main, or with a command in its git config, waits; the command never runs
  ---
  duration_ms: 1673.350625
  type: 'test'
  ...
# Subtest: a mirror with config the watcher didn't write waits with what to do, and is rebuilt once removed
ok 1063 - a mirror with config the watcher didn't write waits with what to do, and is rebuilt once removed
  ---
  duration_ms: 2080.5415
  type: 'test'
  ...
# Subtest: status.json names each board whose clone or mirror can not be opened, with why and how to put it right
ok 1064 - status.json names each board whose clone or mirror can not be opened, with why and how to put it right
  ---
  duration_ms: 2778.255708
  type: 'test'
  ...
# Subtest: a repo that can not be fetched is in status.json as one that is tried again, without a secret
ok 1065 - a repo that can not be fetched is in status.json as one that is tried again, without a secret
  ---
  duration_ms: 639.746666
  type: 'test'
  ...
# Subtest: a clone whose main has commits of its own is in status.json with how to put it right
ok 1066 - a clone whose main has commits of its own is in status.json with how to put it right
  ---
  duration_ms: 1443.615542
  type: 'test'
  ...
# Subtest: the clone fast-forwards its main to GitHub's each cycle
ok 1067 - the clone fast-forwards its main to GitHub's each cycle
  ---
  duration_ms: 1940.929459
  type: 'test'
  ...
# Subtest: a GitHub: line that is not owner/repo is noted, and other boards still build
ok 1068 - a GitHub: line that is not owner/repo is noted, and other boards still build
  ---
  duration_ms: 1128.524
  type: 'test'
  ...
# Subtest: writes status.json and timestamped events
ok 1069 - writes status.json and timestamped events
  ---
  duration_ms: 1481.916458
  type: 'test'
  ...
# Subtest: status.json names the card being built, its phase and when it started, while it runs
ok 1070 - status.json names the card being built, its phase and when it started, while it runs
  ---
  duration_ms: 3696.300833
  type: 'test'
  ...
# Subtest: status.json lists the open PRs
ok 1071 - status.json lists the open PRs
  ---
  duration_ms: 1372.623375
  type: 'test'
  ...
# Subtest: progress lines keep a card alive past the stall limit
ok 1072 - progress lines keep a card alive past the stall limit
  ---
  duration_ms: 1852.877791
  type: 'test'
  ...
# Subtest: tool events alone keep a card alive past the stall limit
ok 1073 - tool events alone keep a card alive past the stall limit
  ---
  duration_ms: 1840.350333
  type: 'test'
  ...
# Subtest: with a stall time set, silence past it stops the session
ok 1074 - with a stall time set, silence past it stops the session
  ---
  duration_ms: 1688.393542
  type: 'test'
  ...
# Subtest: a quiet session gets a still running line naming the deepest running command, every 5 minutes
ok 1075 - a quiet session gets a still running line naming the deepest running command, every 5 minutes
  ---
  duration_ms: 2123.860042
  type: 'test'
  ...
# Subtest: a session that posts its own line between quiet spells gets a fresh watcher line naming the new step
ok 1076 - a session that posts its own line between quiet spells gets a fresh watcher line naming the new step
  ---
  duration_ms: 2383.307292
  type: 'test'
  ...
# Subtest: a session that keeps posting gets no watcher line
ok 1077 - a session that keeps posting gets no watcher line
  ---
  duration_ms: 2014.89825
  type: 'test'
  ...
# Subtest: a quiet session with no transcript gets a still working line
ok 1078 - a quiet session with no transcript gets a still working line
  ---
  duration_ms: 1724.018833
  type: 'test'
  ...
# Subtest: a quiet session too large to read gets a still working line
ok 1079 - a quiet session too large to read gets a still working line
  ---
  duration_ms: 1736.138375
  type: 'test'
  ...
# Subtest: a quiet session with a long, multi-line open command shows its first line cut to 60 characters
ok 1080 - a quiet session with a long, multi-line open command shows its first line cut to 60 characters
  ---
  duration_ms: 1859.793667
  type: 'test'
  ...
# Subtest: a quiet session whose only open call is an Agent call gets a still working line
ok 1081 - a quiet session whose only open call is an Agent call gets a still working line
  ---
  duration_ms: 1707.761708
  type: 'test'
  ...
# Subtest: watcher lines don't keep a stalled session alive
ok 1082 - watcher lines don't keep a stalled session alive
  ---
  duration_ms: 2221.740083
  type: 'test'
  ...
# Subtest: a stopped session records its tokens from its transcript, with cost unknown
ok 1083 - a stopped session records its tokens from its transcript, with cost unknown
  ---
  duration_ms: 1705.357542
  type: 'test'
  ...
# Subtest: each session adds one line to sessions.jsonl
ok 1084 - each session adds one line to sessions.jsonl
  ---
  duration_ms: 1506.214125
  type: 'test'
  ...
# Subtest: a stalled session adds its line with the outcome stalled and no cost
ok 1085 - a stalled session adds its line with the outcome stalled and no cost
  ---
  duration_ms: 1705.44025
  type: 'test'
  ...
# Subtest: a session log that cannot be written is only a note, and the session comment is still posted
ok 1086 - a session log that cannot be written is only a note, and the session comment is still posted
  ---
  duration_ms: 1497.456125
  type: 'test'
  ...
# Subtest: a transcript that cannot be read leaves the tokens unknown and the card going
ok 1087 - a transcript that cannot be read leaves the tokens unknown and the card going
  ---
  duration_ms: 1719.432041
  type: 'test'
  ...
# Subtest: with no stall time, hours of silence do not stop the session
ok 1088 - with no stall time, hours of silence do not stop the session
  ---
  duration_ms: 1803.158208
  type: 'test'
  ...
# Subtest: the supervise tick is 30 s with no stall time and a quarter of it otherwise
ok 1089 - the supervise tick is 30 s with no stall time and a quarter of it otherwise
  ---
  duration_ms: 0.069375
  type: 'test'
  ...
# Subtest: a running session is supervised every 30 s when no stall time is set
ok 1090 - a running session is supervised every 30 s when no stall time is set
  ---
  duration_ms: 1823.55075
  type: 'test'
  ...
# Subtest: a watch.json that already sets cardCostLimitUsd keeps that limit
ok 1091 - a watch.json that already sets cardCostLimitUsd keeps that limit
  ---
  duration_ms: 1707.353542
  type: 'test'
  ...
# Subtest: with no cost limit a card is never blocked for cost
ok 1092 - with no cost limit a card is never blocked for cost
  ---
  duration_ms: 2839.659709
  type: 'test'
  ...
# Subtest: watch.json: stallMinutes and cardCostLimitUsd are read, null is off, bad values are refused
ok 1093 - watch.json: stallMinutes and cardCostLimitUsd are read, null is off, bad values are refused
  ---
  duration_ms: 1.499083
  type: 'test'
  ...
# Subtest: watch.json: a key temper does not know is refused, naming it and the file
ok 1094 - watch.json: a key temper does not know is refused, naming it and the file
  ---
  duration_ms: 0.871083
  type: 'test'
  ...
# Subtest: watch.json: several unknown keys are named together, in file order
ok 1095 - watch.json: several unknown keys are named together, in file order
  ---
  duration_ms: 0.447125
  type: 'test'
  ...
# Subtest: watch.json: an unknown key is reported before a bad value
ok 1096 - watch.json: an unknown key is reported before a bad value
  ---
  duration_ms: 0.345417
  type: 'test'
  ...
# Subtest: watch.json: every known key together loads
ok 1097 - watch.json: every known key together loads
  ---
  duration_ms: 0.348667
  type: 'test'
  ...
# Subtest: no total time limit
ok 1098 - no total time limit
  ---
  duration_ms: 3009.071416
  type: 'test'
  ...
# Subtest: a caller passing null for the cost limit overrides watch.json
ok 1099 - a caller passing null for the cost limit overrides watch.json
  ---
  duration_ms: 2161.538
  type: 'test'
  ...
# Subtest: the cost ceiling blocks after summed sessions
ok 1100 - the cost ceiling blocks after summed sessions
  ---
  duration_ms: 3477.397792
  type: 'test'
  ...
# Subtest: a session that leaves its card needing another session, over the ceiling, Blocks it at once
ok 1101 - a session that leaves its card needing another session, over the ceiling, Blocks it at once
  ---
  duration_ms: 1687.548292
  type: 'test'
  ...
# Subtest: a card already at its cost ceiling is Blocked before a session starts
ok 1102 - a card already at its cost ceiling is Blocked before a session starts
  ---
  duration_ms: 1023.114042
  type: 'test'
  ...
# Subtest: watch.json: missing gives the defaults, bad values a clear error
ok 1103 - watch.json: missing gives the defaults, bad values a clear error
  ---
  duration_ms: 1.138916
  type: 'test'
  ...
# Subtest: readWatchSettings reads autoUpdate: on unless set off, and takes only on or off
ok 1104 - readWatchSettings reads autoUpdate: on unless set off, and takes only on or off
  ---
  duration_ms: 0.638958
  type: 'test'
  ...
# Subtest: moving a Blocked card out of Blocked resets its fix rounds and spend
ok 1105 - moving a Blocked card out of Blocked resets its fix rounds and spend
  ---
  duration_ms: 1813.424541
  type: 'test'
  ...
# Subtest: a project's first card creates and pushes the project branch from main and starts with base=project/<…>
ok 1106 - a project's first card creates and pushes the project branch from main and starts with base=project/<…>
  ---
  duration_ms: 1707.907625
  type: 'test'
  ...
# Subtest: the clone is fetched from the watcher's mirror and fast-forwarded without running a hook it holds
ok 1107 - the clone is fetched from the watcher's mirror and fast-forwarded without running a hook it holds
  ---
  duration_ms: 1460.396667
  type: 'test'
  ...
# Subtest: a new project branch is made from origin's main, never from a local branch a card planted
ok 1108 - a new project branch is made from origin's main, never from a local branch a card planted
  ---
  duration_ms: 1761.831291
  type: 'test'
  ...
# Subtest: a clone config planted while the project branch is made is refused before the clone is fetched into
ok 1109 - a clone config planted while the project branch is made is refused before the clone is fetched into
  ---
  duration_ms: 1209.780875
  type: 'test'
  ...
# Subtest: a project branch already on GitHub is kept, even after the Initiative is renamed
ok 1110 - a project branch already on GitHub is kept, even after the Initiative is renamed
  ---
  duration_ms: 1547.175916
  type: 'test'
  ...
# Subtest: a lowercase project branch made before is found and reused, with no exact-case one created
ok 1111 - a lowercase project branch made before is found and reused, with no exact-case one created
  ---
  duration_ms: 1556.294791
  type: 'test'
  ...
# Subtest: several project branches for one Initiative are noted once, and the first is used
ok 1112 - several project branches for one Initiative are noted once, and the first is used
  ---
  duration_ms: 2248.422042
  type: 'test'
  ...
# Subtest: a project card is landed onto its project branch
ok 1113 - a project card is landed onto its project branch
  ---
  duration_ms: 5012.05225
  type: 'test'
  ...
# Subtest: a gap card under a Done Initiative is built and landed as a ticket, with its own PR to main
ok 1114 - a gap card under a Done Initiative is built and landed as a ticket, with its own PR to main
  ---
  duration_ms: 3918.42525
  type: 'test'
  ...
# Subtest: a Paused initiative's tree is skipped; another project still builds
ok 1115 - a Paused initiative's tree is skipped; another project still builds
  ---
  duration_ms: 1799.161167
  type: 'test'
  ...
# Subtest: a Blocked project card blocks its initiative; other tickets build
ok 1116 - a Blocked project card blocks its initiative; other tickets build
  ---
  duration_ms: 2366.054292
  type: 'test'
  ...
# Subtest: an initiative the watcher blocked is freed after a restart, one the user blocked is not
ok 1117 - an initiative the watcher blocked is freed after a restart, one the user blocked is not
  ---
  duration_ms: 2336.3245
  type: 'test'
  ...
# Subtest: the wrap-up runs once the tree is done, and a wrapped initiative gets one project PR
ok 1118 - the wrap-up runs once the tree is done, and a wrapped initiative gets one project PR
  ---
  duration_ms: 2123.541791
  type: 'test'
  ...
# Subtest: a wrap-up run again after an earlier one is a resume
ok 1119 - a wrap-up run again after an earlier one is a resume
  ---
  duration_ms: 3149.776625
  type: 'test'
  ...
# Subtest: a wrap-up that ends without labelling the Initiative wrapped Blocks it
ok 1120 - a wrap-up that ends without labelling the Initiative wrapped Blocks it
  ---
  duration_ms: 1576.458542
  type: 'test'
  ...
# Subtest: an Initiative sent back to fix its project PR is resumed on its project branch
ok 1121 - an Initiative sent back to fix its project PR is resumed on its project branch
  ---
  duration_ms: 1503.225208
  type: 'test'
  ...
# Subtest: a hand-written comment on a Done card becomes one Backlog follow-up
ok 1122 - a hand-written comment on a Done card becomes one Backlog follow-up
  ---
  duration_ms: 1659.885375
  type: 'test'
  ...
# Subtest: an epic whose children are all Done is rolled up to Testing and built
ok 1123 - an epic whose children are all Done is rolled up to Testing and built
  ---
  duration_ms: 1470.411708
  type: 'test'
  ...
# Subtest: an epic in Testing gets three whole-flow failures before Blocked
ok 1124 - an epic in Testing gets three whole-flow failures before Blocked
  ---
  duration_ms: 2046.730708
  type: 'test'
  ...
# Subtest: the card session gets its settings, wrappers and env, and never the Kaneo token
ok 1125 - the card session gets its settings, wrappers and env, and never the Kaneo token
  ---
  duration_ms: 1494.654583
  type: 'test'
  ...
# Subtest: the card session gets no GitHub token and a git config with only the user's identity
ok 1126 - the card session gets no GitHub token and a git config with only the user's identity
  ---
  duration_ms: 1490.833042
  type: 'test'
  ...
# Subtest: no bot key or the bot password appears in events.log, the settings files or the fake board's request bodies
ok 1127 - no bot key or the bot password appears in events.log, the settings files or the fake board's request bodies
  ---
  duration_ms: 1385.156833
  type: 'test'
  ...
# Subtest: crash without result is Blocked with the exit code and the stderr line
ok 1128 - crash without result is Blocked with the exit code and the stderr line
  ---
  duration_ms: 1408.559542
  type: 'test'
  ...
# Subtest: an error result is treated like a crash
ok 1129 - an error result is treated like a crash
  ---
  duration_ms: 1380.019792
  type: 'test'
  ...
# Subtest: a session that ends without reaching an end state sends its card to Blocked
ok 1130 - a session that ends without reaching an end state sends its card to Blocked
  ---
  duration_ms: 1710.117208
  type: 'test'
  ...
# Subtest: records tokens and cost in the card state and the cost in its session comment
ok 1131 - records tokens and cost in the card state and the cost in its session comment
  ---
  duration_ms: 1468.079292
  type: 'test'
  ...
# Subtest: the session comment says which versions the card was built with
ok 1132 - the session comment says which versions the card was built with
  ---
  duration_ms: 1476.923333
  type: 'test'
  ...
# Subtest: a version that is not known is written unknown
ok 1133 - a version that is not known is written unknown
  ---
  duration_ms: 1496.873333
  type: 'test'
  ...
# Subtest: a wrap-up's comment has the versions too
ok 1134 - a wrap-up's comment has the versions too
  ---
  duration_ms: 1735.44
  type: 'test'
  ...
# Subtest: a temper update during a session whose card is then Blocked is in the Needs you: note and the comment
ok 1135 - a temper update during a session whose card is then Blocked is in the Needs you: note and the comment
  ---
  duration_ms: 4618.29975
  type: 'test'
  ...
# Subtest: a temper update during a session that Blocked its own card is only in the session comment
ok 1136 - a temper update during a session that Blocked its own card is only in the session comment
  ---
  duration_ms: 1511.24675
  type: 'test'
  ...
# Subtest: a version on disk that can not be read at the end of a session is not called an update
ok 1137 - a version on disk that can not be read at the end of a session is not called an update
  ---
  duration_ms: 1402.503541
  type: 'test'
  ...
# Subtest: a card deleted from the board during its session is noted, and the cycle goes on
ok 1138 - a card deleted from the board during its session is noted, and the cycle goes on
  ---
  duration_ms: 10317.671625
  type: 'test'
  ...
# Subtest: each session leaves one session comment with its commits, files, check, fix round and keys
ok 1139 - each session leaves one session comment with its commits, files, check, fix round and keys
  ---
  duration_ms: 2881.683292
  type: 'test'
  ...
# Subtest: the session comment's check comes from the verdict the session commented, with no progress line
ok 1140 - the session comment's check comes from the verdict the session commented, with no progress line
  ---
  duration_ms: 3100.231542
  type: 'test'
  ...
# Subtest: a verdict commented before the session started is not its check; the progress line is the fallback
ok 1141 - a verdict commented before the session started is not its check; the progress line is the fallback
  ---
  duration_ms: 3387.517375
  type: 'test'
  ...
# Subtest: a card session's commits carry the conventional title and trailers
ok 1142 - a card session's commits carry the conventional title and trailers
  ---
  duration_ms: 2927.836541
  type: 'test'
  ...
# Subtest: a clone with its own core.hooksPath still gets the card's title and trailers, and runs its own hooks
ok 1143 - a clone with its own core.hooksPath still gets the card's title and trailers, and runs its own hooks
  ---
  duration_ms: 3386.775792
  type: 'test'
  ...
# Subtest: a session's transcript is kept on the VM and linked from its comment
ok 1144 - a session's transcript is kept on the VM and linked from its comment
  ---
  duration_ms: 1481.132167
  type: 'test'
  ...
# Subtest: a secret cut short in the summary leaves none of itself in the comment
ok 1145 - a secret cut short in the summary leaves none of itself in the comment
  ---
  duration_ms: 1471.703125
  type: 'test'
  ...
# Subtest: a readable record that can't be built leaves the raw upload and the comment intact
ok 1146 - a readable record that can't be built leaves the raw upload and the comment intact
  ---
  duration_ms: 1486.255375
  type: 'test'
  ...
# Subtest: the end-of-session comment carries the session's agent tree
ok 1147 - the end-of-session comment carries the session's agent tree
  ---
  duration_ms: 1488.1925
  type: 'test'
  ...
# Subtest: a session with no agents gets no Agents block, even with an open call
ok 1148 - a session with no agents gets no Agents block, even with an open call
  ---
  duration_ms: 1483.510208
  type: 'test'
  ...
# Subtest: a session too large to draw is a note, and the comment is still posted
ok 1149 - a session too large to draw is a note, and the comment is still posted
  ---
  duration_ms: 1521.070667
  type: 'test'
  ...
# Subtest: an unreadable tree is a note, and the comment is still posted
ok 1150 - an unreadable tree is a note, and the comment is still posted
  ---
  duration_ms: 1470.467792
  type: 'test'
  ...
# Subtest: a large transcript is uploaded in parts
ok 1151 - a large transcript is uploaded in parts
  ---
  duration_ms: 1481.870292
  type: 'test'
  ...
# Subtest: a failed upload is noted and the card still lands
ok 1152 - a failed upload is noted and the card still lands
  ---
  duration_ms: 3866.061459
  type: 'test'
  ...
# Subtest: a session stopped by a watcher shutdown still leaves its comment, with the VM copy of its transcript
ok 1153 - a session stopped by a watcher shutdown still leaves its comment, with the VM copy of its transcript
  ---
  duration_ms: 1374.071292
  type: 'test'
  ...
# Subtest: a missing transcript is noted in the session comment
ok 1154 - a missing transcript is noted in the session comment
  ---
  duration_ms: 1484.1355
  type: 'test'
  ...
# Subtest: no uploaded transcript contains a key, the bot password or the GitHub token
ok 1155 - no uploaded transcript contains a key, the bot password or the GitHub token
  ---
  duration_ms: 1645.528917
  type: 'test'
  ...
# Subtest: a GitHub token rotated between two sessions is hidden in all that the second leaves
ok 1156 - a GitHub token rotated between two sessions is hidden in all that the second leaves
  ---
  duration_ms: 3739.720625
  type: 'test'
  ...
# Subtest: a GitHub token rotated during a session is hidden in all that the session leaves
ok 1157 - a GitHub token rotated during a session is hidden in all that the session leaves
  ---
  duration_ms: 3103.7055
  type: 'test'
  ...
# Subtest: a GitHub token rotated during a session that crashes is not in the note that Blocks its card
ok 1158 - a GitHub token rotated during a session that crashes is not in the note that Blocks its card
  ---
  duration_ms: 1554.09475
  type: 'test'
  ...
# Subtest: a GitHub token rotated while the watcher lands a card is hidden in what it posts of that
ok 1159 - a GitHub token rotated while the watcher lands a card is hidden in what it posts of that
  ---
  duration_ms: 1242.860458
  type: 'test'
  ...
# Subtest: a GitHub token that can not be read again keeps the ones known hidden, and the card goes on
ok 1160 - a GitHub token that can not be read again keeps the ones known hidden, and the card goes on
  ---
  duration_ms: 1966.944375
  type: 'test'
  ...
# Subtest: a crashed session still gets its session comment
ok 1161 - a crashed session still gets its session comment
  ---
  duration_ms: 1416.601541
  type: 'test'
  ...
# Subtest: the old Duration comment is gone: tokens and cost are on the one session comment
ok 1162 - the old Duration comment is gone: tokens and cost are on the one session comment
  ---
  duration_ms: 1476.543334
  type: 'test'
  ...
# Subtest: a session that lingers after labelling its card ready-to-land is stopped after the grace, and not Blocked
ok 1163 - a session that lingers after labelling its card ready-to-land is stopped after the grace, and not Blocked
  ---
  duration_ms: 1982.225209
  type: 'test'
  ...
# Subtest: a stop gives the card session its kill grace, and leaves the card for the next watcher
ok 1164 - a stop gives the card session its kill grace, and leaves the card for the next watcher
  ---
  duration_ms: 2657.121958
  type: 'test'
  ...
# Subtest: no session starts until Safety Net is installed and configured
ok 1165 - no session starts until Safety Net is installed and configured
  ---
  duration_ms: 1614.296958
  type: 'test'
  ...
# Subtest: a paused watcher starts no session, and still lands and follows PRs
ok 1166 - a paused watcher starts no session, and still lands and follows PRs
  ---
  duration_ms: 1335.226375
  type: 'test'
  ...
# Subtest: a paused watcher starts no fix session for a red PR
ok 1167 - a paused watcher starts no fix session for a red PR
  ---
  duration_ms: 1797.063291
  type: 'test'
  ...
# Subtest: a pause is acknowledged in the status file once idle
ok 1168 - a pause is acknowledged in the status file once idle
  ---
  duration_ms: 5568.423292
  type: 'test'
  ...
# Subtest: a resumed watcher withdraws its acknowledgement before it starts a session
ok 1169 - a resumed watcher withdraws its acknowledgement before it starts a session
  ---
  duration_ms: 3384.733833
  type: 'test'
  ...
# Subtest: a new pause straight after another is acknowledged with its own start
ok 1170 - a new pause straight after another is acknowledged with its own start
  ---
  duration_ms: 1353.138084
  type: 'test'
  ...
# Subtest: a pause is acknowledged while Safety Net can not be installed
ok 1171 - a pause is acknowledged while Safety Net can not be installed
  ---
  duration_ms: 1019.185875
  type: 'test'
  ...
# Subtest: a pause and its end are each said once
ok 1172 - a pause and its end are each said once
  ---
  duration_ms: 1952.141625
  type: 'test'
  ...
# Subtest: an unreadable pause file pauses the watcher
ok 1173 - an unreadable pause file pauses the watcher
  ---
  duration_ms: 1011.879791
  type: 'test'
  ...
# Subtest: the watcher acts as AI Snr Dev: every request after start is made with a bot key
ok 1174 - the watcher acts as AI Snr Dev: every request after start is made with a bot key
  ---
  duration_ms: 1478.8315
  type: 'test'
  ...
# Subtest: the first events-log lines say acting as AI Snr Dev and log the watcher key, never the key itself
ok 1175 - the first events-log lines say acting as AI Snr Dev and log the watcher key, never the key itself
  ---
  duration_ms: 1022.307375
  type: 'test'
  ...
# Subtest: a missing kaneo-bot file refuses to start, waits, and never uses the user's key
ok 1176 - a missing kaneo-bot file refuses to start, waits, and never uses the user's key
  ---
  duration_ms: 260.763583
  type: 'test'
  ...
# Subtest: a too-open kaneo-bot file refuses to start, waits, and never uses the user's key
ok 1177 - a too-open kaneo-bot file refuses to start, waits, and never uses the user's key
  ---
  duration_ms: 257.058083
  type: 'test'
  ...
# Subtest: an incomplete kaneo-bot file refuses to start, waits, and never uses the user's key
ok 1178 - an incomplete kaneo-bot file refuses to start, waits, and never uses the user's key
  ---
  duration_ms: 252.981583
  type: 'test'
  ...
# Subtest: a bot url Kaneo does not trust as an origin refuses to start, naming the url, not the password
ok 1179 - a bot url Kaneo does not trust as an origin refuses to start, naming the url, not the password
  ---
  duration_ms: 250.969708
  type: 'test'
  ...
# Subtest: a wrong bot password refuses to start
ok 1180 - a wrong bot password refuses to start
  ---
  duration_ms: 260.801292
  type: 'test'
  ...
# Subtest: ai-snr-dev invites are accepted at start; an invite with another role is not
ok 1181 - ai-snr-dev invites are accepted at start; an invite with another role is not
  ---
  duration_ms: 1012.484542
  type: 'test'
  ...
# Subtest: this host's leftover keys and key files are deleted at startup; any other key is left
ok 1182 - this host's leftover keys and key files are deleted at startup; any other key is left
  ---
  duration_ms: 1027.969458
  type: 'test'
  ...
# Subtest: a board where the bot has an extra right is skipped and named; the other board builds
ok 1183 - a board where the bot has an extra right is skipped and named; the other board builds
  ---
  duration_ms: 1265.599292
  type: 'test'
  ...
# Subtest: a board where the bot is missing a right is skipped and named
ok 1184 - a board where the bot is missing a right is skipped and named
  ---
  duration_ms: 616.58725
  type: 'test'
  ...
# Subtest: an invite that arrives mid-run is accepted at the next sign-in, and its board builds without a restart
ok 1185 - an invite that arrives mid-run is accepted at the next sign-in, and its board builds without a restart
  ---
  duration_ms: 2500.247667
  type: 'test'
  ...
# Subtest: an idle watcher signs in every few minutes to accept invites
ok 1186 - an idle watcher signs in every few minutes to accept invites
  ---
  duration_ms: 1812.462125
  type: 'test'
  ...
# Subtest: a skipped board builds once its role is fixed, without a restart
ok 1187 - a skipped board builds once its role is fixed, without a restart
  ---
  duration_ms: 1666.879625
  type: 'test'
  ...
# Subtest: a passed rights check is made again when the watcher key is swapped
ok 1188 - a passed rights check is made again when the watcher key is swapped
  ---
  duration_ms: 2305.424292
  type: 'test'
  ...
# Subtest: a 403 from Kaneo on one board skips it for the cycle; the other board builds
ok 1189 - a 403 from Kaneo on one board skips it for the cycle; the other board builds
  ---
  duration_ms: 2123.30225
  type: 'test'
  ...
# Subtest: a 403 during a card run skips that board for the cycle, re-checks its rights, and the other board builds
ok 1190 - a 403 during a card run skips that board for the cycle, re-checks its rights, and the other board builds
  ---
  duration_ms: 2128.699209
  type: 'test'
  ...
# Subtest: a 403 in a per-board step skips each refused board under its own name
ok 1191 - a 403 in a per-board step skips each refused board under its own name
  ---
  duration_ms: 996.193333
  type: 'test'
  ...
# Subtest: the watcher key is deleted when runWatcher stops
ok 1192 - the watcher key is deleted when runWatcher stops
  ---
  duration_ms: 1060.15375
  type: 'test'
  ...
# Subtest: the watcher swaps its own key after 22 hours of fake time
ok 1193 - the watcher swaps its own key after 22 hours of fake time
  ---
  duration_ms: 2095.77275
  type: 'test'
  ...
# Subtest: a card session's temper-board reads its session key file
ok 1194 - a card session's temper-board reads its session key file
  ---
  duration_ms: 1589.565708
  type: 'test'
  ...
# Subtest: each session gets its own key, named temper <ticket> <session id>, and its board moves are made with it
ok 1195 - each session gets its own key, named temper <ticket> <session id>, and its board moves are made with it
  ---
  duration_ms: 1567.193584
  type: 'test'
  ...
# Subtest: the session's argv carries --session-id <uuid> and its env names the key file, never a key
ok 1196 - the session's argv carries --session-id <uuid> and its env names the key file, never a key
  ---
  duration_ms: 1480.363625
  type: 'test'
  ...
# Subtest: the session key and its file are gone after the session, after a crash, and after a stall stop
ok 1197 - the session key and its file are gone after the session, after a crash, and after a stall stop
  ---
  duration_ms: 2605.066417
  type: 'test'
  ...
# Subtest: a stopped watcher deletes its session's key and file
ok 1198 - a stopped watcher deletes its session's key and file
  ---
  duration_ms: 1379.923875
  type: 'test'
  ...
# Subtest: two sessions of one card use two different keys
ok 1199 - two sessions of one card use two different keys
  ---
  duration_ms: 2039.320875
  type: 'test'
  ...
# Subtest: a session past 22 hours of fake time gets a new key in the same file without being stopped
ok 1200 - a session past 22 hours of fake time gets a new key in the same file without being stopped
  ---
  duration_ms: 1868.153417
  type: 'test'
  ...
# Subtest: a key swap uses the watcher's clock
ok 1201 - a key swap uses the watcher's clock
  ---
  duration_ms: 1840.985708
  type: 'test'
  ...
# Subtest: runWatcher refuses macOS; on Linux it warns once that cards run unsandboxed and writes watch.pid
ok 1202 - runWatcher refuses macOS; on Linux it warns once that cards run unsandboxed and writes watch.pid
  ---
  duration_ms: 1091.125833
  type: 'test'
  ...
# Subtest: runWatcher refuses a watch.json with an unknown key and builds nothing
ok 1203 - runWatcher refuses a watch.json with an unknown key and builds nothing
  ---
  duration_ms: 193.808125
  type: 'test'
  ...
# Subtest: each start is logged with its version
ok 1204 - each start is logged with its version
  ---
  duration_ms: 2145.242583
  type: 'test'
  ...
# Subtest: a new version on disk stops the watcher before the next card
ok 1205 - a new version on disk stops the watcher before the next card
  ---
  duration_ms: 1900.318625
  type: 'test'
  ...
# Subtest: a paused watcher lands what is finished, then restarts on a new version too
ok 1206 - a paused watcher lands what is finished, then restarts on a new version too
  ---
  duration_ms: 1085.599334
  type: 'test'
  ...
# Subtest: an unreadable version on disk never stops the watcher
ok 1207 - an unreadable version on disk never stops the watcher
  ---
  duration_ms: 2525.796292
  type: 'test'
  ...
# Subtest: a watcher whose own version could not be read restarts once one can be
ok 1208 - a watcher whose own version could not be read restarts once one can be
  ---
  duration_ms: 1848.698417
  type: 'test'
  ...
# Subtest: runWatcher sleeps the poll interval only after a cycle with nothing to do
ok 1209 - runWatcher sleeps the poll interval only after a cycle with nothing to do
  ---
  duration_ms: 2491.403125
  type: 'test'
  ...
# Subtest: a Kaneo outage backs off from 65 s to a 10 min cap and says so once
ok 1210 - a Kaneo outage backs off from 65 s to a 10 min cap and says so once
  ---
  duration_ms: 1226.13525
  type: 'test'
  ...
# Subtest: a pause is acknowledged at the start and kept, with the last known lists, while Kaneo is unreachable
ok 1211 - a pause is acknowledged at the start and kept, with the last known lists, while Kaneo is unreachable
  ---
  duration_ms: 276.476625
  type: 'test'
  ...
# Subtest: a pause is acknowledged before the watcher exits on a rejected key
ok 1212 - a pause is acknowledged before the watcher exits on a rejected key
  ---
  duration_ms: 307.822458
  type: 'test'
  ...
# Subtest: a pause written after the start is acknowledged before the watcher exits
ok 1213 - a pause written after the start is acknowledged before the watcher exits
  ---
  duration_ms: 3325.96125
  type: 'test'
  ...
# Subtest: a pause cleared after it was acknowledged is not left in the status when the watcher exits
ok 1214 - a pause cleared after it was acknowledged is not left in the status when the watcher exits
  ---
  duration_ms: 3445.919
  type: 'test'
  ...
# Subtest: a session whose clean-up fails still frees the watcher once its processes are gone
ok 1215 - a session whose clean-up fails still frees the watcher once its processes are gone
  ---
  duration_ms: 1538.548667
  type: 'test'
  ...
# Subtest: a pause written during a back-off is acknowledged within a poll, with the lists of the last good cycle
ok 1216 - a pause written during a back-off is acknowledged within a poll, with the lists of the last good cycle
  ---
  duration_ms: 1103.465417
  type: 'test'
  ...
# Subtest: a new version on disk restarts the watcher while Kaneo is unreachable, during a back-off too
ok 1217 - a new version on disk restarts the watcher while Kaneo is unreachable, during a back-off too
  ---
  duration_ms: 566.779125
  type: 'test'
  ...
# Subtest: a cycle that fails during a card session stops the session before a pause is acknowledged
ok 1218 - a cycle that fails during a card session stops the session before a pause is acknowledged
  ---
  duration_ms: 1824.334417
  type: 'test'
  ...
# Subtest: a progress line read after the session was reaped does not bring its card back to the status
ok 1219 - a progress line read after the session was reaped does not bring its card back to the status
  ---
  duration_ms: 1877.211208
  type: 'test'
  ...
# Subtest: a pause written while the watcher waits out a refused sign-in is acknowledged within a poll
ok 1220 - a pause written while the watcher waits out a refused sign-in is acknowledged within a poll
  ---
  duration_ms: 253.480416
  type: 'test'
  ...
# Subtest: a pause written or cleared in the last of that wait is right in the status when the watcher exits
ok 1221 - a pause written or cleared in the last of that wait is right in the status when the watcher exits
  ---
  duration_ms: 521.132292
  type: 'test'
  ...
# Subtest: a watcher told to stop while it waits out a refused sign-in installs no Safety Net
ok 1222 - a watcher told to stop while it waits out a refused sign-in installs no Safety Net
  ---
  duration_ms: 251.72375
  type: 'test'
  ...
# Subtest: status.json says who the watcher acts as once it is signed in, before any board is read
ok 1223 - status.json says who the watcher acts as once it is signed in, before any board is read
  ---
  duration_ms: 1097.189459
  type: 'test'
  ...
# Subtest: a stop ends within its limit though Kaneo answers nothing any more
ok 1224 - a stop ends within its limit though Kaneo answers nothing any more
  ---
  duration_ms: 2474.205333
  type: 'test'
  ...
# Subtest: a stop ends within its limit though Kaneo has told the watcher to wait for longer
ok 1225 - a stop ends within its limit though Kaneo has told the watcher to wait for longer
  ---
  duration_ms: 785.425542
  type: 'test'
  ...
# Subtest: a stop deletes the session's key and posts its comment before anything else it tells Kaneo
ok 1226 - a stop deletes the session's key and posts its comment before anything else it tells Kaneo
  ---
  duration_ms: 2858.36475
  type: 'test'
  ...
# Subtest: a watcher told to stop while it makes a new key ends as one that was told to stop
ok 1227 - a watcher told to stop while it makes a new key ends as one that was told to stop
  ---
  duration_ms: 318.1365
  type: 'test'
  ...
# Subtest: a new version on disk restarts the watcher while it waits out a refused sign-in
ok 1228 - a new version on disk restarts the watcher while it waits out a refused sign-in
  ---
  duration_ms: 247.935958
  type: 'test'
  ...
# Subtest: a watcher key Kaneo stops taking is replaced once, and the watcher goes on
ok 1229 - a watcher key Kaneo stops taking is replaced once, and the watcher goes on
  ---
  duration_ms: 1432.279333
  type: 'test'
  ...
# Subtest: a rejected token or a missing claude stops runWatcher
ok 1230 - a rejected token or a missing claude stops runWatcher
  ---
  duration_ms: 317.678292
  type: 'test'
  ...
# Subtest: a leftover card session is stopped when the watcher starts; one not carrying its run id is left
ok 1231 - a leftover card session is stopped when the watcher starts; one not carrying its run id is left
  ---
  duration_ms: 648.978042
  type: 'test'
  ...
# Subtest: the scratch clones of a killed watcher are deleted at the next start, and no clone in use
ok 1232 - the scratch clones of a killed watcher are deleted at the next start, and no clone in use
  ---
  duration_ms: 317.913875
  type: 'test'
  ...
# Subtest: no link is followed to a scratch clone
ok 1233 - no link is followed to a scratch clone
  ---
  duration_ms: 253.783542
  type: 'test'
  ...
# Subtest: a second watcher touches nothing of the one that runs
ok 1234 - a second watcher touches nothing of the one that runs
  ---
  duration_ms: 212.242583
  type: 'test'
  ...
# Subtest: a scratch clone that can't be deleted is said, and the watcher starts
ok 1235 - a scratch clone that can't be deleted is said, and the watcher starts
  ---
  duration_ms: 256.150625
  type: 'test'
  ...
# Subtest: a card in Ready without a type label is noted once and never run
ok 1236 - a card in Ready without a type label is noted once and never run
  ---
  duration_ms: 1358.60175
  type: 'test'
  ...
# Subtest: idling says how many cards are Blocked, once
ok 1237 - idling says how many cards are Blocked, once
  ---
  duration_ms: 1326.769375
  type: 'test'
  ...
# Subtest: a claimed card is assigned to AI Snr Dev
ok 1238 - a claimed card is assigned to AI Snr Dev
  ---
  duration_ms: 1471.812083
  type: 'test'
  ...
# Subtest: a card sent to Blocked is handed to whoever moved it to Ready
ok 1239 - a card sent to Blocked is handed to whoever moved it to Ready
  ---
  duration_ms: 1397.920875
  type: 'test'
  ...
# Subtest: a card nobody moved to Ready goes to its creator, else the workspace owner
ok 1240 - a card nobody moved to Ready goes to its creator, else the workspace owner
  ---
  duration_ms: 1933.7825
  type: 'test'
  ...
# Subtest: a card session that Blocks its own card is handed back after the session
ok 1241 - a card session that Blocks its own card is handed back after the session
  ---
  duration_ms: 1499.344208
  type: 'test'
  ...
# Subtest: a card moving to In Review is handed back the same way
ok 1242 - a card moving to In Review is handed back the same way
  ---
  duration_ms: 4305.444042
  type: 'test'
  ...
# Subtest: a project card goes back to whoever said go on the project
ok 1243 - a project card goes back to whoever said go on the project
  ---
  duration_ms: 1583.50325
  type: 'test'
  ...
# Subtest: a project card landed to Done is handed back to whoever said go
ok 1244 - a project card landed to Done is handed back to whoever said go
  ---
  duration_ms: 4999.437917
  type: 'test'
  ...
# Subtest: a session that moves its card to Done leaves it with whoever said go
ok 1245 - a session that moves its card to Done leaves it with whoever said go
  ---
  duration_ms: 1791.390166
  type: 'test'
  ...
# Subtest: a card session logs one time entry with its tokens and cost
ok 1246 - a card session logs one time entry with its tokens and cost
  ---
  duration_ms: 1481.686375
  type: 'test'
  ...
# Subtest: a session with no result still logs its time, with its figures unknown
ok 1247 - a session with no result still logs its time, with its figures unknown
  ---
  duration_ms: 1483.763417
  type: 'test'
  ...
# Subtest: a refused time entry is a note, and the card goes on
ok 1248 - a refused time entry is a note, and the card goes on
  ---
  duration_ms: 1477.603291
  type: 'test'
  ...
# Subtest: a land logs one landing entry
ok 1249 - a land logs one landing entry
  ---
  duration_ms: 1532.431208
  type: 'test'
  ...
# Subtest: a failed land logs its reason
ok 1250 - a failed land logs its reason
  ---
  duration_ms: 1463.211333
  type: 'test'
  ...
# Subtest: a skipped land logs nothing
ok 1251 - a skipped land logs nothing
  ---
  duration_ms: 1464.676208
  type: 'test'
  ...
# Subtest: a land that throws logs its time as failed
ok 1252 - a land that throws logs its time as failed
  ---
  duration_ms: 1036.405667
  type: 'test'
  ...
# Subtest: a landing time entry never carries a secret
ok 1253 - a landing time entry never carries a secret
  ---
  duration_ms: 1010.790125
  type: 'test'
  ...
# Subtest: a session and a land cut short by a stop log the time they took
ok 1254 - a session and a land cut short by a stop log the time they took
  ---
  duration_ms: 2424.061916
  type: 'test'
  ...
# Subtest: the Initiative's description adds up the time and cost of its whole tree
ok 1255 - the Initiative's description adds up the time and cost of its whole tree
  ---
  duration_ms: 5028.413792
  type: 'test'
  ...
# Subtest: time and cost that cannot be read is a note, and the card goes on
ok 1256 - time and cost that cannot be read is a note, and the card goes on
  ---
  duration_ms: 1666.084833
  type: 'test'
  ...
# Subtest: a move by PR upkeep shows in the section's statuses
ok 1257 - a move by PR upkeep shows in the section's statuses
  ---
  duration_ms: 1022.8495
  type: 'test'
  ...
# Subtest: a watch list keeps the watcher off other boards
ok 1258 - a watch list keeps the watcher off other boards
  ---
  duration_ms: 1080.599875
  type: 'test'
  ...
# Subtest: no watch key builds every board as today
ok 1259 - no watch key builds every board as today
  ---
  duration_ms: 2117.938083
  type: 'test'
  ...
# Subtest: a bad entry stops the watcher at start-up
ok 1260 - a bad entry stops the watcher at start-up
  ---
  duration_ms: 292.580916
  type: 'test'
  ...
# Subtest: an entry that stops matching mid-run stops the watcher after the current card
ok 1261 - an entry that stops matching mid-run stops the watcher after the current card
  ---
  duration_ms: 1110.35125
  type: 'test'
  ...
# Subtest: a watch list made malformed mid-run stops the watcher
ok 1262 - a watch list made malformed mid-run stops the watcher
  ---
  duration_ms: 1078.059125
  type: 'test'
  ...
# Subtest: In Progress resumes before Ready, an epic in Testing comes last, and In Review is never picked
ok 1263 - In Progress resumes before Ready, an epic in Testing comes last, and In Review is never picked
  ---
  duration_ms: 1.745708
  type: 'test'
  ...
# Subtest: buildQueue lists every buildable card in the order nextCard takes them
ok 1264 - buildQueue lists every buildable card in the order nextCard takes them
  ---
  duration_ms: 0.361
  type: 'test'
  ...
# Subtest: the top of the column goes first
ok 1265 - the top of the column goes first
  ---
  duration_ms: 0.104291
  type: 'test'
  ...
# Subtest: a Blocked story stalls only its own project
ok 1266 - a Blocked story stalls only its own project
  ---
  duration_ms: 0.06325
  type: 'test'
  ...
# Subtest: a Paused ticket is skipped; a Paused initiative skips its tree
ok 1267 - a Paused ticket is skipped; a Paused initiative skips its tree
  ---
  duration_ms: 0.215541
  type: 'test'
  ...
# Subtest: round-robin across boards
ok 1268 - round-robin across boards
  ---
  duration_ms: 0.386667
  type: 'test'
  ...
# Subtest: pickAcross resumes In Progress on any board before Ready, and epics in Testing last
ok 1269 - pickAcross resumes In Progress on any board before Ready, and epics in Testing last
  ---
  duration_ms: 0.191875
  type: 'test'
  ...
# Subtest: nextCard skips blocked, labelled and untyped cards
ok 1270 - nextCard skips blocked, labelled and untyped cards
  ---
  duration_ms: 0.725375
  type: 'test'
  ...
# Subtest: an epic rolls up to In Progress when a child starts and to Testing when every child is Done
ok 1271 - an epic rolls up to In Progress when a child starts and to Testing when every child is Done
  ---
  duration_ms: 0.295958
  type: 'test'
  ...
# Subtest: a card has ended when labelled ready-to-land, Done, Blocked or waiting on a blocker
ok 1272 - a card has ended when labelled ready-to-land, Done, Blocked or waiting on a blocker
  ---
  duration_ms: 0.603833
  type: 'test'
  ...
# Subtest: the wrap-up is due once every epic is Done and nothing of temper's is under way
ok 1273 - the wrap-up is due once every epic is Done and nothing of temper's is under way
  ---
  duration_ms: 0.364542
  type: 'test'
  ...
# Subtest: wrapUpDue looks only at its own tree
ok 1274 - wrapUpDue looks only at its own tree
  ---
  duration_ms: 0.053458
  type: 'test'
  ...
# Subtest: projectBlockMove blocks then frees the initiative
ok 1275 - projectBlockMove blocks then frees the initiative
  ---
  duration_ms: 0.191083
  type: 'test'
  ...
# Subtest: goMoves readies only the Backlog cards of the Initiative's own tree, and starts it only before a go
ok 1276 - goMoves readies only the Backlog cards of the Initiative's own tree, and starts it only before a go
  ---
  duration_ms: 0.124
  type: 'test'
  ...
# Subtest: goMoves readies the Backlog cards of temper's that block the tree, and their blockers too
ok 1277 - goMoves readies the Backlog cards of temper's that block the tree, and their blockers too
  ---
  duration_ms: 0.062417
  type: 'test'
  ...
1..1277
# tests 1678
# suites 55
# pass 1675
# fail 0
# cancelled 0
# skipped 3
# todo 0
# duration_ms 450537.881458
```
