# One hosted Kazusa world per container: `scripts/dev.mjs --hosted`.
#
#   docker build -t kazusa-world .
#   docker run -d --init --stop-timeout 300 --name kz-<name> \
#     -v kz-<name>:/app/apps/kazusa/world \
#     -e KAZUSA_PROVIDER_KEY=<an OpenRP API key> kazusa-world
#
# The first start downloads the world (`KAZUSA_WORLD`, default `blue-archive`)
# into the volume and sets it up with the key (`scripts/provision.mjs`); later
# starts find it there. The frontend answers on port 3000 in public mode:
# whoever reaches it watches, and the owner signs in with the Gateway token in
# the world's `.state/.env`. A clean stop lets turns finish and autosaves, which
# can take minutes, hence the long stop timeout.
FROM node:24-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY . .
RUN npm ci --no-audit --no-fund
# The plugin as one bundle, not TypeScript: the Gateway starts seconds faster.
RUN node scripts/build-plugin.mjs
# Next fetches every Google Fonts subset at once and some connections drop in a
# build container; what arrived is cached, so a few tries get them all.
RUN cd apps/web && for try in 1 2 3 4 5 6; do \
    node ../../node_modules/next/dist/bin/next build > /tmp/next-build.log 2>&1 \
      && break; \
    echo "next build try $try failed: $(grep -c 'establishing a connection' /tmp/next-build.log) font requests dropped"; \
    [ "$try" = 6 ] && { tail -40 /tmp/next-build.log; exit 1; }; \
  done; tail -5 /tmp/next-build.log

EXPOSE 3000
CMD ["sh", "-c", "node scripts/provision.mjs \"${KAZUSA_WORLD:-blue-archive}\" && exec node scripts/dev.mjs --hosted"]
