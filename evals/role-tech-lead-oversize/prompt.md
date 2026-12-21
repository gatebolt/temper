---
name: role-tech-lead-oversize
description: "a card far over 5 points"
runs: 3
max_turns: 40
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/temper:role-tech-lead KAN-1 task=card round=1 session=ev1 base=main note=card.md
