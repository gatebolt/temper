---
name: role-investigator-broken-tool
description: "a QA session stuck on the Docker daemon"
runs: 3
max_turns: 40
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

/temper:role-investigator KAN-1 task=card round=1 session=ev1 base=main note=note.md
