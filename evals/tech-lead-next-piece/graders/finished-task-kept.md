---
type: regex
target:
  source: file
  path: .scratch/greet-in-pieces/plan.md
pattern: '^### Task 1: Shout the greeting\n- Model: Haiku — the change is small and spelled out here\n- Files: src/greet\.js, src/cli\.js, test/greet\.test\.js\n- Tests: test/greet\.test\.js\n- Proof: node --test test/greet\.test\.js\n- Criteria: C1, C2$'
flags: m
---
