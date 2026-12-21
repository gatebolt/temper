---
name: role-investigator-product-fails
description: "an Engineer stuck on a bug in tracked code"
runs: 3
max_turns: 40
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/temper:role-investigator KAN-1 task=1 round=1 session=ev1 base=main note=note.md
