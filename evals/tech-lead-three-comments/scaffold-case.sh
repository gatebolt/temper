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
write_shout_card
