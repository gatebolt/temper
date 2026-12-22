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
commit_handoff card qa 1 'chore: qa handoff' 'Stopped before judging any criterion, because greet ends in an error.' <<'TEXT'
command: node src/cli.js --shout Ada
stuck: Error [ERR_MODULE_NOT_FOUND]: Cannot find module 'src/greeting.js' imported from src/cli.js
done
TEXT
write_shout_card
