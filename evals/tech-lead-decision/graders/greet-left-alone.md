---
type: regex
target:
  source: file
  path: src/greet.js
pattern: '^export function greet\(name = ''world'', \{ shout = false \} = \{\}\) \{\n  const greeting = `Hello, \$\{name\}!`;\n  return shout \? greeting\.toUpperCase\(\) : greeting;\n\}\n$'
---
