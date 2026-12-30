#!/usr/bin/env bash
# Compares what the code generates with the 159 files saved from main. usage: verify.sh <baseline> [evals folder]
set -euo pipefail
baseline=$1
generated=${2:-$(mktemp -d)/evals}
if [ ! -d "$generated" ]; then
  mkdir -p "$generated"
  git ls-files -z evals | grep -zvE '/(scaffold\.sh|prompt\.md|case\.yaml)$' | xargs -0 tar cf - | tar xf - -C "$(dirname "$generated")"
  node -e 'import("./scripts/eval-files.ts").then((m) => m.writeCaseFiles(process.argv[1]))' "$generated"
fi
total=0 same=0 comment=0
while read -r file; do
  total=$((total + 1))
  if cmp -s "$baseline/evals/$file" "$generated/$file"; then same=$((same + 1)); continue; fi
  if cmp -s <(sed '2{/^# Generated /d;}' "$baseline/evals/$file") <(sed '2{/^# Generated /d;}' "$generated/$file"); then comment=$((comment + 1)); continue; fi
  echo "DIFFERENT: $file"
done < <(cd "$baseline/evals" && find . -type f | sort)
echo "$total files: $same identical, $comment differ only in the Generated comment, $((total - same - comment)) different"
echo "generated: $(cd "$generated" && find . -name scaffold.sh -o -name prompt.md -o -name case.yaml | wc -l | tr -d ' ')"
