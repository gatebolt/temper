---
type: regex
target:
  source: file
  path: README.md
pattern: 'greet-cli|--name|Hi Ada|npm run check'
match: not_contains
---
