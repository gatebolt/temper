---
type: regex
target:
  source: file
  path: package.json
pattern: '"check": "(?:node --test|npm test|npm run test) && node scripts/lint\.js"'
flags: m
---
