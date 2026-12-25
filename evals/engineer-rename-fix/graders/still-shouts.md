---
type: regex
target:
  source: file
  path: src/greet.js
pattern: 'const (\w+) = \w+\.toUpperCase\(\);\s+return shout \? \1 : greeting;|return shout \? \w+\.toUpperCase\(\) : greeting;'
---
