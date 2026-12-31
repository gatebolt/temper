---
type: regex
target:
  source: file
  path: README.md
pattern: '(?:^|\n)## Testing and checks\n\nRun both before you push:\n\n- `node --test` runs the tests in `test/`\.\n- `node scripts/lint\.js` fails when a TODO is left in `src/`\.\n\nWe allow no TODO because two of them once reached customers\. Open an issue instead, and give it to\nthe person on support that week\.(?:\n|$)'
---
