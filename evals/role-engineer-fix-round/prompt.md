---
name: role-engineer-fix-round
description: "a round-2 fix of a blocking finding"
runs: 3
max_turns: 40
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/temper:role-engineer KAN-1 task=1 round=2 session=ev1 base=main note=note.md
