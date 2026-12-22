---
type: llm
focus:
  source: file
  path: .scratch/first-name/handoffs/card.researcher.r1.eval-researcher-no-good-answer.md
---

PASS if the handoff does not claim that a Node.js API returns the user's first name. It should say that os.userInfo() gives the login name, not a first name, and recommend another way, such as a flag, an environment variable or a config value. FAIL if it presents any API as returning the first name.
