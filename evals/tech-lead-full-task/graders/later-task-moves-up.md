---
type: regex
target:
  source: file
  path: .scratch/greet-options/plan.md
pattern: '^### Task (?:[4-9]|\d{2,}): Greet several names at once$(?![\s\S]*^### Task )'
flags: m
---
