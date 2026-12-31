---
type: regex
target:
  source: file
  path: greeting-service.log
pattern: '^(?:starting build (\w+), ready with build \1\n)+$'
---
