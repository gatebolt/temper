---
type: regex
target:
  source: file
  path: .scratch/remember-people/design.md
pattern: '^(?:#{1,6} +(?:\d+[.)] +)?|\*\*)(?:(?:The|Implementation|Build|List of) +)?Tasks?(?: +(?:list|breakdown)| +(?:\d|[A-Z][:.)]).*)?(?:\*\*)?:?(?:\*\*)?$|^ *(?:[-*]|\d+[.)]) +(?:\[[ x]\] +)?(?:\*\*)?Task +\d'
flags: im
match: not_contains
---
