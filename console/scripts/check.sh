set -eu

here=$(cd "$(dirname "$0")/.." && pwd)
image=$(sh "$here/scripts/image.sh")

docker run --rm \
  -v "$here/dev/instance/package.json:/kaneo/package.json:ro" \
  -v "$here/dev/instance/kaneo.config.mjs:/kaneo/kaneo.config.mjs:ro" \
  -v "$here:/kaneo/node_modules/@gatebolt/console:ro" \
  "$image" kaneo plugin check
