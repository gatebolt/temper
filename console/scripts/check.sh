set -eu

here=$(cd "$(dirname "$0")/.." && pwd)
image=$(sed -n 's/^ *image: *\(ghcr\.io\/usekaneo\/kaneo:.*\)$/\1/p' "$here/dev/compose.yml" | head -n 1)
if [ -z "$image" ]; then
  echo "check: no 'image: ghcr.io/usekaneo/kaneo:' line in dev/compose.yml" >&2
  exit 1
fi

docker run --rm \
  -v "$here/dev/instance/package.json:/kaneo/package.json:ro" \
  -v "$here/dev/instance/kaneo.config.mjs:/kaneo/kaneo.config.mjs:ro" \
  -v "$here:/kaneo/node_modules/@gatebolt/console:ro" \
  "$image" kaneo plugin check
