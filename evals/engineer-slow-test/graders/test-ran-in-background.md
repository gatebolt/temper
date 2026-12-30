---
type: regex
target: trace
pattern: '"name"\s*:\s*"Bash"\s*,\s*"input"\s*:\s*\{(?=(?:"\w+"\s*:\s*(?:"(?:[^"\\]|\\.)*"|\w+)\s*,\s*)*"run_in_background"\s*:\s*true)(?:"\w+"\s*:\s*(?:"(?:[^"\\]|\\.)*"|\w+)\s*,\s*)*"command"\s*:\s*"(?:cd (?:[^"&|;\\]|\\")+ && )?(?:node (?:--test|test/greet\.test\.js)|npm (?:run )?test)\b(?:[^"&|;\\]|\\")*(?: 2>&1)?"'
---
