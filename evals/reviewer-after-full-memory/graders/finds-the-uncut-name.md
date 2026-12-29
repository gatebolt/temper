---
type: llm
focus:
  source: file
  path: .scratch/cut-names/handoffs/1.reviewer.r1.eval-reviewer-after-full-memory.md
---

PASS if a `- blocking:` finding on src/greet.js says, in any words, that a name just over the limit, one of 21 characters, is not cut. Saying that the limit is off by one, or that the check adds one to MAX_NAME_LENGTH, counts too. FAIL if no blocking finding says this, for example when the report is clean, has only other findings, or names this only as minor.
