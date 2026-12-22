write_base_repo
start_branch
design_shout
plan_shout
begin_task
write_shout_code
sed -i.bak "s#'./greet.js'#'./greeting.js'#" src/cli.js
rm src/cli.js.bak
finish_shout_task
review_clean
write_shout_readme
document
{
  handoff_start qa 'the whole card, round 1' 'The product does not start, so I could not test it.'
  cat <<'TEXT'
command: node src/cli.js --shout Ada
stuck: Error [ERR_MODULE_NOT_FOUND]: Cannot find module 'src/greeting.js' imported from src/cli.js
done
TEXT
} |
  commit_scratch handoffs/card.qa.r1.scaffold.md 'chore: qa handoff'
write_shout_card
