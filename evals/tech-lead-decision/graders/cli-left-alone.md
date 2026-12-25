---
type: regex
target:
  source: file
  path: src/cli.js
pattern: '^#!/usr/bin/env node\nimport \{ greet \} from ''\./greet\.js'';\n\nconst SHOUT_FLAG = ''--shout'';\nconst args = process\.argv\.slice\(2\);\nconst shout = args\.includes\(SHOUT_FLAG\);\nconst \[name = ''world''\] = args\.filter\(\(arg\) => arg !== SHOUT_FLAG\);\nconsole\.log\(greet\(name, \{ shout \}\)\);\n$'
---
