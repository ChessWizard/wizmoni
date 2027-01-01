# syntax=docker/dockerfile:1

# =============================================================================
# wizmoni: one image for linux/amd64 and linux/arm64, so the same tag runs on Linux servers,
# macOS and Windows. It carries the console, its background jobs, the programs they run and,
# unless DATABASE_URL is set, its own PostgreSQL.
#
# The application is compiled once, natively on the machine that builds; only the packages
# with native code (Prisma's engines, sharp) are installed per target platform, and the
# target image refuses to build if anything native in it is for another processor.
# See docs/en/15-docker.md (running) and docs/en/19-images.md (building and publishing).
# =============================================================================

ARG NODE_IMAGE=node:22-alpine3.24
ARG NATS_BOX_IMAGE=natsio/nats-box:0.20.2

FROM ${NATS_BOX_IMAGE} AS natsbox

FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS build
RUN apk add --no-cache libc6-compat openssl
ENV CHECKPOINT_DISABLE=1 NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN --mount=type=cache,target=/root/.npm,sharing=locked npm ci --no-audit --no-fund
COPY . .
# The base path is written over this placeholder at start (WIZMONI_BASE_PATH), so one build
# serves at the root and under any path.
ENV NEXT_TELEMETRY_DISABLED=1 \
    WIZMONI_BUILD_BASE_PATH=/__wizmoni_base__
RUN npm run build \
 && npm run api:build \
 && cd .next/standalone/node_modules \
 && rm -rf .prisma @prisma sharp @img

FROM ${NODE_IMAGE} AS native
RUN apk add --no-cache libc6-compat openssl
ENV CHECKPOINT_DISABLE=1 NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /opt/wizmoni/native
COPY package-lock.json /tmp/package-lock.json
COPY prisma/schema.prisma ./prisma/schema.prisma
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    locked() { node -p "require('/tmp/package-lock.json').packages['node_modules/$1'].version"; } \
 && printf '{"name":"wizmoni-native","private":true}\n' > package.json \
 && npm install --no-audit --no-fund --omit=dev \
      "prisma@$(locked prisma)" "@prisma/client@$(locked @prisma/client)" "sharp@$(locked sharp)" \
 && node node_modules/prisma/build/index.js generate --schema prisma/schema.prisma \
 && rm /tmp/package-lock.json

FROM ${NODE_IMAGE} AS pgvector
ARG POSTGRES_MAJOR=17
ARG PGVECTOR_VERSION=0.8.1
RUN apk add --no-cache build-base git "postgresql${POSTGRES_MAJOR}" "postgresql${POSTGRES_MAJOR}-dev" \
 && git clone --depth 1 --branch "v${PGVECTOR_VERSION}" https://github.com/pgvector/pgvector.git /tmp/pgvector \
 && test -x "/usr/libexec/postgresql${POSTGRES_MAJOR}/pg_config" \
 && make -C /tmp/pgvector PG_CONFIG="/usr/libexec/postgresql${POSTGRES_MAJOR}/pg_config" OPTFLAGS="" with_llvm=no \
 && make -C /tmp/pgvector install PG_CONFIG="/usr/libexec/postgresql${POSTGRES_MAJOR}/pg_config" OPTFLAGS="" with_llvm=no DESTDIR=/opt/pgvector \
 && test -f "/opt/pgvector/usr/lib/postgresql${POSTGRES_MAJOR}/vector.so" \
 && rm -rf /tmp/pgvector

FROM ${NODE_IMAGE} AS runtime

# The built-in database's major version is fixed: a data folder opens only with the major
# that created it, so a new major is a deliberate migration, never a side effect of a base image.
ARG POSTGRES_MAJOR=17
ARG EMBEDDED_POSTGRES=true
ARG INSTALL_DOCKER_CLI=true
ARG INSTALL_CLAUDE_CODE=false

RUN apk add --no-cache libc6-compat openssl tini su-exec openssh-client "postgresql${POSTGRES_MAJOR}-client" \
 && if [ "$EMBEDDED_POSTGRES" = "true" ]; then \
      apk add --no-cache "postgresql${POSTGRES_MAJOR}"; \
    fi \
 && if [ "$INSTALL_DOCKER_CLI" = "true" ]; then \
      apk add --no-cache docker-cli docker-cli-compose; \
    fi

RUN if [ "$INSTALL_CLAUDE_CODE" = "true" ]; then \
      npm install -g @anthropic-ai/claude-code && npm cache clean --force; \
    fi

COPY --from=natsbox /usr/local/bin/nats /usr/local/bin/nats
COPY --from=pgvector /opt/pgvector/ /
COPY --from=native /opt/wizmoni/native /opt/wizmoni/native

WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    CHECKPOINT_DISABLE=1 \
    PORT=3200 \
    HOSTNAME=0.0.0.0 \
    WIZMONI_HOME=/data

COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/prisma ./prisma
# The API the SDKs talk to: a second program in the same image, run beside the console
# (WIZMONI_API=on) or in containers of its own (command: node api/server.mjs).
COPY --from=build --chown=node:node /app/dist/api ./api
COPY LICENSE THIRD-PARTY-NOTICES.md ./

RUN --mount=type=bind,source=docker/native-check.mjs,target=/tmp/native-check.mjs \
    for name in .prisma @prisma sharp @img; do \
      ln -s "/opt/wizmoni/native/node_modules/$name" "/app/node_modules/$name"; \
    done \
 && node /tmp/native-check.mjs /app /opt/wizmoni/native/node_modules /usr/local/bin/nats \
 && node -e "const load = require('node:module').createRequire('/app/node_modules/next/package.json'); load('sharp'); load('@prisma/client');" \
 && node -e "const load = require('node:module').createRequire('/app/api/server.mjs'); load.resolve('onnxruntime-web'); load.resolve('@huggingface/tokenizers');" \
 && node /app/api/server.mjs --check

COPY --chmod=0755 docker/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY docker/base-path.mjs /usr/local/lib/wizmoni/base-path.mjs
COPY deploy/compose.yaml deploy/Caddyfile deploy/clickhouse.xml deploy/.env.example deploy/install.sh deploy/install.ps1 /opt/wizmoni/deploy/
RUN sed -i 's/\r$//' /usr/local/bin/entrypoint.sh /opt/wizmoni/deploy/install.sh \
 && mkdir -p /data \
 && chown -R node:node /data

# Local backups, the assistant's working folder, the generated secret and, when there is
# one, the built-in database.
VOLUME ["/data"]

EXPOSE 3200 3201

HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --start-interval=5s --retries=3 \
  CMD wget -q --spider "$(cat /run/wizmoni-health 2>/dev/null || echo "http://127.0.0.1:${PORT:-3200}$(cat /app/.next/.wizmoni-base-path 2>/dev/null)/api/health")" || exit 1

ARG VERSION=dev
ARG REVISION=
ARG CREATED=
ARG SOURCE=
LABEL org.opencontainers.image.title="wizmoni" \
      org.opencontainers.image.description="Self-hosted console to monitor and operate your resources, act on metrics and ask Claude." \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.created="${CREATED}" \
      org.opencontainers.image.source="${SOURCE}"

ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/entrypoint.sh"]
CMD ["node", "server.js"]
