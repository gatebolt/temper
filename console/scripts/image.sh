set -eu

here=$(cd "$(dirname "$0")/.." && pwd)
image=$(sed -n 's/^ *image: *\(ghcr\.io\/usekaneo\/kaneo:[^[:space:]"'"'"'#]*\).*$/\1/p' "$here/dev/compose.yml" | head -n 1)
if [ -z "$image" ]; then
  echo "image: no 'image: ghcr.io/usekaneo/kaneo:' line in dev/compose.yml" >&2
  exit 1
fi
echo "$image"
