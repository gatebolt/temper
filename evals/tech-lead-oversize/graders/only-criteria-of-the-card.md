---
type: regex
target:
  source: file
  path: .scratch/greet-world/handoffs/card.tech-lead.r1.eval-tech-lead-oversize.md
pattern: '^- \d+ points? .*\bC(?![1-6]\b)\d+(?=(?:, *C\d+)*$)'
flags: m
match: not_contains
---
