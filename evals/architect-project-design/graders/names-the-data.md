---
type: llm
focus:
  source: file
  path: .scratch/remember-people/design.md
---

PASS if both hold: the design says in plain words or in a short example what the JSON file of people holds for each person; the design says that src/people.js is the one part that reads and writes that file. FAIL if either does not hold, or if another part reads or writes the file directly. FAIL too if the design has a section or a list for each ticket (EVAL-55, EVAL-56, EVAL-58 or EVAL-59) that says what that ticket builds: those details belong to the tickets. Naming a ticket in passing is fine.
