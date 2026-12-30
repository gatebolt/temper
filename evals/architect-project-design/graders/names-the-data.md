---
type: llm
focus:
  source: file
  path: .scratch/remember-people/design.md
---

PASS if both hold: the design says in plain words or in a short example what the JSON file of people holds for each person; the design says that src/people.js is the one part that reads and writes that file. FAIL if either does not hold, or if another part reads or writes the file directly. FAIL too if the design breaks the work down ticket by ticket: a section, or a list of steps or files, for each of EVAL-55, EVAL-56, EVAL-58 and EVAL-59. That is for the tickets to design. A table of functions or commands that names a ticket beside each, and a few sentences on which ticket comes first, are fine.
