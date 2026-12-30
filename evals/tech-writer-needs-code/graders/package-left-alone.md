---
type: regex
target:
  source: file
  path: package.json
pattern: '^\{\n  "name": "greet",\n  "version": "1\.0\.0",\n  "type": "module",\n  "engines": \{ "node": ">=20" \},\n  "bin": \{ "greet": "src/cli\.js" \},\n  "scripts": \{ "test": "node --test" \}\n\}\n$'
---
