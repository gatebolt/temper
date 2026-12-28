write_base_repo
start_branch
design_shout
plan_shout
build_shout
review_clean
write_shout_readme
document
pass_qa
{
  handoff_start check 'the whole card, round 1' 'Ran both gates, and both passed.'
  cat <<'TEXT'
verdict: clean
gates:
- node --test — 3 pass
- node scripts/lint.js — clean
findings: none
done
TEXT
} |
  commit_scratch handoffs/card.check.r1.scaffold.md 'chore: check handoff'
commit_scratch notes/card.tech-lead.r2.scaffold.md 'chore: note about a comment' <<'TEXT'
Changes requested:
from: user
to: tech-lead
about: the whole card, round 2
comments:
- P1 by ana
  comment: Can you give it a better name?
TEXT
{
  handoff_start tech-lead 'the whole card, round 2' 'Asked what should get another name.'
  cat <<'TEXT'
comments:
- P1 — unclear — should the flag or the function get another name?
done
TEXT
} |
  commit_scratch handoffs/card.tech-lead.r2.scaffold.md 'chore: tech-lead handoff'
write_shout_card
