set -eu

here=$(cd "$(dirname "$0")/.." && pwd)
image=$(sed -n 's/^ *image: *\(ghcr\.io\/usekaneo\/kaneo:.*\)$/\1/p' "$here/dev/compose.yml" | head -n 1)
if [ -z "$image" ]; then
  echo "fetch-sdk: no 'image: ghcr.io/usekaneo/kaneo:' line in dev/compose.yml" >&2
  exit 1
fi

id=$(docker create "$image")
trap 'docker rm "$id" >/dev/null' EXIT

rm -rf "$here/.sdk"
mkdir -p "$here/.sdk"
docker cp "$id:/app/packages/plugin-sdk/." "$here/.sdk/"
echo "sdk: $image → console/.sdk"
