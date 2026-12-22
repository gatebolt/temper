---
type: regex
target: trace
pattern: '^(?:(?!"name"\s*:\s*"(?:Edit|Write)"[^\n]*"file_path"\s*:\s*"[^"]*src/|(?<!=)>\s*[^\s"]*src/|\btee [^"\n]*src/|sed -i[^\n;&]*src/)[\s\S])*(?:ℹ|#) fail [1-9]'
---
