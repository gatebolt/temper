---
name: role-check-blocking
description: "a branch whose gate is red"
runs: 3
max_turns: 80
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash, Agent]
---

/temper:role-check KAN-1 task=card round=1 session=ev1 base=main note=card.md
