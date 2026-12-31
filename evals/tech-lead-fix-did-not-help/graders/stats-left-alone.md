---
type: regex
target:
  source: file
  path: src/stats.js
pattern: '^#!/usr/bin/env node\nimport \{ readTally \} from ''\./tally\.js'';\n\nconst \[name = ''world''\] = process\.argv\.slice\(2\);\nconst times = Number\(readTally\(\)\[name\] \?\? 0\);\nconsole\.log\(`greeted: \$\{times\}`\);\n$'
---
