---
name: role-engineer-build
description: "plan task 1: a greet function"
runs: 3
max_turns: 40
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/temper:role-engineer KAN-1 task=1 round=1 session=ev1 base=main note=card.md
