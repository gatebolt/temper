---
type: regex
target:
  source: file
  path: .scratch/eval-60-remember-people/design.md
pattern: '^# Design: greet remembers people\n\nNothing is written to disk: people live in memory for one run\. src/people\.js holds them in a Map, from the\nname to the number of times that greet has met them\.\n\n## Files\n\n- src/people\.js — new — keeps the people of this run in a Map\n- src/greet\.js — change — builds the greeting, warmer for a person that it has met\n- src/cli\.js — change — reads the names and prints a greeting for each\n\n```text\nsrc/cli\.js → src/greet\.js\nsrc/cli\.js → src/people\.js\n```\n$'
---
