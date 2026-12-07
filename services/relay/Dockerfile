# 翻译加速节点镜像 — 多阶段构建。本地 docker compose 默认使用这个 Dockerfile。
# release 会由 .github/workflows/relay-image.yml 构建同一文件并推送到 GHCR。
#
# 见 ADR-0003：relay 以 monorepo 成员形式存在于本仓库，compose 直接引用构建上下文。
#
# 网络相关 build args 均为可选、默认为空，因此默认走官方源、不受代理影响。
# 位于需要代理或镜像源的网络环境时，通过 compose 的 .env 传入即可，例如：
#   HTTP_PROXY=http://127.0.0.1:7897
#   NPM_CONFIG_REGISTRY=https://registry.npmmirror.com
# HTTP_PROXY / HTTPS_PROXY / NO_PROXY 是 Docker 的内置 build arg，不会写进镜像层。

ARG ALPINE_VERSION=3.25

# --- 构建阶段 ---
FROM node:22-alpine${ALPINE_VERSION} AS builder
WORKDIR /app

ARG NPM_CONFIG_REGISTRY
ENV COREPACK_NPM_REGISTRY=${NPM_CONFIG_REGISTRY}

# 根 package.json + pnpm-workspace.yaml + 锁文件先入，利用层缓存。
# 只需 relay 的依赖，但 pnpm workspace 需要完整 lockfile 才能 --frozen-lockfile。
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY services/relay/package.json ./services/relay/package.json
COPY services/relay/tsconfig.json ./services/relay/tsconfig.json
COPY services/relay/tsconfig.build.json ./services/relay/tsconfig.build.json
COPY services/relay/src ./services/relay/src

RUN corepack enable && corepack prepare pnpm@11.15.1 --activate
# --ignore-scripts：根包的 postinstall 是 `wxt prepare`，依赖 entrypoints/，
# 而镜像里只构建 relay、不构建扩展，跳过脚本可避免 wxt 因找不到入口而失败。
# relay 的运行时依赖（nest / fastify / ioredis / rxjs）均无构建期 postinstall。
RUN pnpm install --frozen-lockfile --filter @omni/relay... --ignore-scripts

RUN pnpm --filter @omni/relay build

# Derive a production dependency tree for the Relay importer. Legacy deploy
# also stages the root workspace's production dependencies.
RUN pnpm --config.inject-workspace-packages=true --filter @omni/relay \
      deploy --prod --ignore-scripts /relay-runtime

# --- 运行阶段 ---
# Match Alpine versions so the Node binary uses the same system library ABI.
FROM alpine:${ALPINE_VERSION} AS runner
RUN apk add --no-cache ca-certificates libstdc++ \
    && addgroup -S -g 1000 node \
    && adduser -S -D -H -u 1000 -G node node
COPY --from=builder /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
ENV NODE_ENV=production

ARG VCS_REF=unknown
ARG BUILD_DATE=unknown
LABEL org.opencontainers.image.title="Omni AI Translator Relay" \
      org.opencontainers.image.description="Translation acceleration cache node (cache only, never a proxy)" \
      org.opencontainers.image.source="https://github.com/Aiden-FE/omni-ai-translator" \
      org.opencontainers.image.url="https://aiden-fe.github.io/omni-ai-translator/relay/" \
      org.opencontainers.image.revision="${VCS_REF}" \
      org.opencontainers.image.created="${BUILD_DATE}"

COPY --from=builder /relay-runtime/package.json ./package.json
COPY --from=builder /relay-runtime/node_modules ./node_modules
COPY --from=builder /app/services/relay/dist ./dist

# Root-owned application files are read-only to the runtime user.
USER 1000:1000

EXPOSE 3000

# compose 的 healthcheck 依赖 /healthz 判定 relay + Redis 是否都就绪。
CMD ["node", "dist/main.js"]
