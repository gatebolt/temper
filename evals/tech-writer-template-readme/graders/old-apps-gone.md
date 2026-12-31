---
type: regex
target:
  source: file
  path: README.md
pattern: '\b(?:web|phone) apps?\b|\bdiscord\b|\bapps/'
flags: i
match: not_contains
---
