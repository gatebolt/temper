---
type: regex
target:
  source: file
  path: .scratch/greet-options/plan.md
pattern: '^### Task 2: .*\n(?=(?:(?!### ).*\n)*- Files: .*src/languages\.js)(?=(?:(?!### ).*\n)*- Files: .*src/greet\.js)'
flags: m
---
