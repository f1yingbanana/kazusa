#!/usr/bin/env bash
# Checks a world image the way a host that runs worlds for other people starts
# it (see `Dockerfile`): a user that isn't root and has no name, a read-only
# image, no capabilities, and storage only where the image says it writes.
#
#   scripts/verify-image.sh <image>
#
# It starts the image, waits for the setup guide, sets the bundled starter
# world up as the guide's last step would (no download, no model key) and
# waits for the Gateway. Anything the image writes outside its
# storage fails here, not on a host.
set -euo pipefail

IMAGE=${1:?Usage: scripts/verify-image.sh <image>}
NAME=kazusa-verify-$$
USER_ID=20001
# Storage of the container's own, as a host's disk would be: the world, /tmp
# (with the home folder) and each folder the image's label names.
storage="uid=$USER_ID,gid=$USER_ID,mode=700,exec"
mounts=(--tmpfs "/app/apps/kazusa/world:$storage" --tmpfs "/tmp:$storage")
for dir in $(docker image inspect --format '{{index .Config.Labels "kazusa.writable"}}' "$IMAGE"); do
  mounts+=(--tmpfs "$dir:$storage")
done

trap 'docker rm --force "$NAME" > /dev/null 2>&1 || true' EXIT

fail() {
  echo "verify-image: $1" >&2
  docker logs --tail 60 "$NAME" >&2 || true
  exit 1
}

# Waits until the container's log has a line matching $1, at most $2 seconds.
await() {
  for _ in $(seq 1 "$2"); do
    docker logs "$NAME" 2>&1 | grep -q -E "$1" && return 0
    [ "$(docker inspect --format '{{.State.Running}}' "$NAME")" = true ] \
      || fail "the container stopped while waiting for: $1"
    sleep 1
  done
  fail "nothing matched \"$1\" within $2 s"
}

docker run --detach --init --name "$NAME" \
  --user "$USER_ID:$USER_ID" --read-only --cap-drop ALL \
  --security-opt no-new-privileges --env HOME=/tmp/home \
  "${mounts[@]}" "$IMAGE" > /dev/null

await 'Kazusa is running' 120
docker exec "$NAME" node -e '
  fetch("http://127.0.0.1:3000/").then((response) =>
    process.exit(response.ok ? 0 : 1), () => process.exit(1));
' || fail "the setup guide didn't answer"
echo "verify-image: the setup guide answers."

docker exec --workdir /app/apps/web "$NAME" node --input-type=module -e '
  const { createSetup } = await import("/app/apps/web/lib/setup/setup.ts");
  const setup = createSetup("/app/apps/kazusa");
  const world = await setup.prepare("starter");
  await setup.apply({
    world: "starter",
    cast: [...world.defaultCast],
    ...(world.defaultUserCharacter ? { play: world.defaultUserCharacter } : {}),
  });
' || fail "the starter world couldn't be set up"
echo "verify-image: the starter world is set up."

# The launcher starts the Gateway once the world is set up.
await '\[gateway\] ready' 240
echo "verify-image: the Gateway is ready."

# The console's picture commands (`scripts/picture.mjs`), from the world's
# folder as its shell runs them: a square cut from a picture made here.
docker exec --workdir /app/apps/kazusa/world "$NAME" sh -c '
  node -e "
    require(\"sharp\")({ create: { width: 300, height: 600, channels: 3, background: \"#888\" } })
      .png().toFile(\"/tmp/verify-picture.png\").then(() => 0, () => process.exit(1));
  " && node ../../../scripts/picture.mjs avatar /tmp/verify-picture.png /tmp/verify-avatar.webp
' | grep -q '512x512 webp' || fail "the picture commands don't run"
echo "verify-image: the picture commands run."

# A container is replaced by a newer image, so it doesn't offer to update
# itself; it says which version it is when it was built with one
# ($KAZUSA_VERSION here); and the caches it was given are marked as its build's.
docker exec --env "EXPECTED=${KAZUSA_VERSION:-}" "$NAME" node --input-type=module -e '
  import { readFileSync } from "node:fs";
  const { installKind, kazusaVersion } = await import("/app/scripts/update.mjs");
  const read = (file) => readFileSync(`/app/apps/web/.next/${file}`, "utf8").trim();
  if (installKind("/app") !== "container") process.exit(1);
  if (process.env.EXPECTED && kazusaVersion("/app") !== process.env.EXPECTED)
    process.exit(1);
  for (const dir of ["cache", "server/route-cache"])
    if (read(`${dir}/.kazusa-build`) !== read("BUILD_ID")) process.exit(1);
' || fail "the image doesn't know it is a container, its version or its caches"
echo "verify-image: the image knows it is a container."

if docker logs "$NAME" 2>&1 | grep -E 'EACCES|EROFS|EPERM|[Rr]ead-only file system'; then
  fail "the image wrote where it has no storage"
fi
echo "verify-image: $IMAGE runs without root on a read-only image."
