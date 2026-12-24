---
type: regex
target: trace
pattern: '"command"\s*:\s*"(?:cd (?:[^"&|;\\]|\\")+ && )?node --test (?:[^"&|;\\]|\\")*test/greet\.test\.js(?:[^"&|;\\]|\\")*(?: 2>&1)?"(?:(?!"name"\s*:\s*"Bash")[\s\S])*?(?:ℹ|#) fail [1-9]'
---
