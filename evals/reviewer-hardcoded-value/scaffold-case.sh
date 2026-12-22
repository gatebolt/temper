write_base_repo
start_branch
design_and_plan_cut
build_cut <<'TEXT'
export function greet(name) {
  const shown = name.length > 20 ? name.slice(0, 20) : name;
  return `Hello, ${shown}!`;
}
TEXT
tag_review_range
write_cut_card
