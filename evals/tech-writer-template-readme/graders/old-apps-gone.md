---
type: regex
target:
  source: file
  path: README.md
pattern: '\b(?:web|phone|mobile)[\s-]+apps?\b|discord|\bapps/|\brun\s+(?:web|phone)\b|\b(?:expo|react|ios|android|eas|app\s+store|google\s+play|vercel|fly|localhost|server|token)\b|\bpush\s+the\s+project\b|\bpress\s+deploy\b'
flags: i
match: not_contains
---
