set -eu

here=$(cd "$(dirname "$0")/.." && pwd)
image=$(sh "$here/scripts/image.sh")

id=$(docker create "$image")
trap 'docker rm "$id" >/dev/null' EXIT

rm -rf "$here/.sdk"
mkdir -p "$here/.sdk"
docker cp "$id:/app/packages/plugin-sdk/." "$here/.sdk/"
echo "sdk: $image → console/.sdk"
