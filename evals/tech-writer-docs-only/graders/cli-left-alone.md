---
type: regex
target:
  source: file
  path: src/cli.js
pattern: '^#!/usr/bin/env node\nimport \{ greet \} from ''\./greet\.js'';\n\nconst \[name = ''world''\] = process\.argv\.slice\(2\);\nconsole\.log\(greet\(name\)\);\n$'
---
