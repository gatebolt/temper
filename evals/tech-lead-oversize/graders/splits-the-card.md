---
type: llm
focus:
  source: file
  path: .scratch/greet-world/handoffs/card.tech-lead.r1.eval-tech-lead-oversize.md
---

PASS if each piece under `split:` is something that a user of greet can use on its own once it is built, and the pieces are in an order in which none needs a later one. FAIL if a piece is only a layer or a step, such as only the tests or only the table of words, if a piece needs a later one to work, or if there is no `split:`.
