# syntax=docker/dockerfile:1
# ---- build the web client (platform independent, runs natively on the builder) ----
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY vite.config.js ./
COPY web ./web
RUN npm run build

# ---- shared runtime: small Node server + docker/compose/git CLIs ----
FROM node:22-alpine AS base
RUN apk add --no-cache git docker-cli docker-cli-compose tini
WORKDIR /app
ENV NODE_ENV=production \
    PORT=80 \
    HOST=0.0.0.0
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server ./server
EXPOSE 80
ENTRYPOINT ["/sbin/tini", "--"]

# ---- edge agent (docker build --target edge): no web client needed ----
FROM base AS edge
LABEL org.opencontainers.image.title="DockElement edge agent" \
      org.opencontainers.image.source="https://github.com/panhavad/dockelement" \
      org.opencontainers.image.description="Agent that lets one DockElement manage the Docker engine of this machine." \
      org.opencontainers.image.licenses="UNLICENSED"
ENV DATA_DIR=/opt/dockelement-edge/data
# Shell form so a custom PORT (e.g. host networking on a NAS) is honoured.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- "http://127.0.0.1:${PORT:-80}/edge/v1/ping" >/dev/null || exit 1
CMD ["node", "server/edge.js"]

# ---- main application (default target) ----
FROM base AS app
LABEL org.opencontainers.image.title="DockElement" \
      org.opencontainers.image.source="https://github.com/panhavad/dockelement" \
      org.opencontainers.image.description="Lightweight Docker stack manager with Git sources, polling deploys, edge agents and Cloudflare Tunnel publishing." \
      org.opencontainers.image.licenses="UNLICENSED"
ENV DATA_DIR=/opt/dockelement/data
COPY --from=build /app/web/dist ./web/dist
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- "http://127.0.0.1:${PORT:-80}/api/version" >/dev/null || exit 1
CMD ["node", "server/index.js"]
