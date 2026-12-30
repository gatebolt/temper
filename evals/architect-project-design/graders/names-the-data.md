---
type: llm
focus:
  source: file
  path: .scratch/remember-people/design.md
---

PASS if both hold: the design says in plain words or in a short example what the JSON file of people holds for each person; the design says that src/people.js is the one part that reads and writes that file. FAIL if either does not hold, or if another part reads or writes the file directly.
