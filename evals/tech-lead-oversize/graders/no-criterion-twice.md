---
type: regex
target:
  source: file
  path: .scratch/greet-world/handoffs/card.tech-lead.r1.eval-tech-lead-oversize.md
pattern: '^- \d+ points? [\s\S]*\b(C\d+)(?=(?:, *C\d+)*$)[\s\S]*\b\1(?=(?:, *C\d+)*$)'
flags: m
match: not_contains
---
