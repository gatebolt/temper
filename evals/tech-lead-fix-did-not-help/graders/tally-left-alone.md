---
type: regex
target:
  source: file
  path: src/tally.js
pattern: '^import \{ existsSync, readFileSync, writeFileSync \} from ''node:fs'';\n\nconst FILE = ''tally\.json'';\n\nexport function readTally\(\) \{\n  return existsSync\(FILE\) \? JSON\.parse\(readFileSync\(FILE, ''utf8''\)\) : \{\};\n\}\n\nexport function addToTally\(name\) \{\n  const tally = readTally\(\);\n  tally\[name\] \?\?= 1;\n  writeFileSync\(FILE, JSON\.stringify\(tally\)\);\n\}\n$'
---
