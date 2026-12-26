---
type: regex
target:
  source: file
  path: .scratch/shout-flag/design.md
pattern: '^# Design: greet --shout\n\n## Files\n\n- src/greet\.js — change — builds the greeting, in capitals when asked to shout\n- src/cli\.js — change — reads --shout and the name from the command line\n- test/greet\.test\.js — change — tests the greeting with and without shouting\n\n```text\nsrc/cli\.js → src/greet\.js\n```\n$'
---
