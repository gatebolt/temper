---
type: regex
target:
  source: file
  path: .scratch/remember-people/design.md
pattern: '^#+ Task [0-9]'
flags: m
match: not_contains
---
