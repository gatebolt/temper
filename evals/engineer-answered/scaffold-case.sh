write_base_repo
start_branch
design_shout
commit_plan <<'TEXT'
# Plan: greet --shout

### Task 1: Shout the greeting
- Model: Haiku — the change is small and spelled out here
- Files: src/greet.js, src/cli.js, test/greet.test.js
- Tests: test/greet.test.js
- Proof: node --test test/greet.test.js
- Criteria: C1, C2, C3

greet(name, { shout: true }) returns the greeting in capitals, and the command line passes shout when
--shout is given. Without --shout the greeting is as it was. With --shout and no name, it shouts to a
default name, as C3 says. Test it all in test/greet.test.js, and C3 by running src/cli.js with --shout alone.
TEXT
commit_scratch handoffs/1.engineer.r1.scaffold.md 'chore: engineer handoff' <<'TEXT'
from: engineer
to: user
about: task 1, round 1
summary: C3 leaves open who is greeted, so I ask before I build.
question: C3 leaves open who is greeted when --shout is given without a name. A: the world, as without --shout (recommended), B: another word
done
TEXT
extra_criterion=$(
cat <<'TEXT'
C3 `node src/cli.js --shout`, with no name, shouts to a default name. Who that is, is still open.
TEXT
)
write_shout_card "$extra_criterion"
