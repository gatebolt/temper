---
type: regex
target:
  source: file
  path: .scratch/shout-flag/plan.md
pattern: '^## For the Tech writer *\n(?:(?!#| *(?:```|~~~)).*\n)*- +C3 +[—–] +(?:\./)?README\.md +[—–] +\S.*\n(?:(?!#| *(?:```|~~~)).*\n)*(?=#)[\s\S]*?^### Task 1: '
flags: m
---
