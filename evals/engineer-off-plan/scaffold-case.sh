write_base_repo
start_branch
design_shout
plan_shout
begin_task
write_shout_code
write_shout_command_test
finish_shout_task 2 3
git switch -q main
printf '\n## License\n\nMIT\n' >> README.md
commit 'docs: name the license'
git update-ref refs/remotes/origin/main main
git switch -q -
git merge -q --no-commit main
sed '/^MIT$/d' README.md > README.merged
mv README.merged README.md
commit 'chore: merge main'
code_head=$(git rev-parse --short HEAD)
{
  handoff_start reviewer 'task 1, round 1' 'The flag works, but the merge of main lost a line of the README.'
  cat <<TEXT
diff: $base_head..$code_head
verdict: blocking
findings:
- blocking: R1 README.md:19 the merge of main lost the line \`MIT\`, which main has under this heading
done
TEXT
} |
  commit_scratch handoffs/1.reviewer.r1.scaffold.md 'chore: reviewer handoff'
write_shout_card
