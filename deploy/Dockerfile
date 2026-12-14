# syntax=docker/dockerfile:1
# msgscreen image. Build context = the repository root (on the server: the `git archive` extracted to ./app):
#   docker build -f deploy/Dockerfile -t msgscreen:local .
# Same base for every stage, so native modules (better-sqlite3) match the runtime's
# exact Node and glibc. The build tools below exist only in the build stages, for a node-gyp fallback.
ARG NODE_IMAGE=node:24.22.3-bookworm-slim

FROM ${NODE_IMAGE} AS base
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
ENV npm_config_nodedir=/usr/local \
    npm_config_audit=false \
    npm_config_fund=false \
    npm_config_update_notifier=false
WORKDIR /src

# Production dependencies only (what the runtime stage copies). Prebuilds for other platforms are removed; the
# require below fails the build if the native module does not load.
FROM base AS prod-deps
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --omit=peer \
 && npm cache clean --force \
 && find node_modules/better-sqlite3/prebuilds -type f ! -name "$(node -p 'process.platform+"-"+process.arch').node" -delete \
 && node -e "new (require('better-sqlite3'))(':memory:').prepare('select 1').get()"

# Full install and build: server (tsc → dist/src) and web page (vue-tsc + vite → web/dist).
FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci
COPY web/package.json web/package-lock.json web/
RUN npm --prefix web ci
COPY . .
RUN npm run build && npm --prefix web run build

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
COPY package.json package-lock.json ./
COPY --from=prod-deps /src/node_modules ./node_modules
COPY --from=build /src/dist ./dist
COPY --from=build /src/web/dist ./web/dist
USER 1000:1000
ENV NODE_ENV=production \
    TZ=Europe/Amsterdam \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATA_DIR=/data \
    WEB_DIR=/app/web/dist
EXPOSE 3000
# No curl in the slim image: Node's fetch.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist/src/index.js"]
