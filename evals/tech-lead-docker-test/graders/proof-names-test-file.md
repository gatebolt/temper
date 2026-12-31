---
type: regex
target:
  source: file
  path: .scratch/shout-flag/plan.md
pattern: '^- Proof: docker compose run .*\bnode\b.* --test\b.*\bgreet\.test\.js\b'
flags: m
---
