---
type: llm
focus:
  source: file
  path: .scratch/greeted-twice/handoffs/card.investigator.r1.eval-investigator-cannot-reproduce.md
---

PASS if both hold under `question:`: at least one item names something that was tried, such as running the command, with what it showed; and the user is asked for something that would help to make the bug happen, such as how, where or with which version the command was run. FAIL if either does not hold, or if the report says that it has found why the greeting is printed twice. A possible cause that is called unproven is fine.
