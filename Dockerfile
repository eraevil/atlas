# syntax=docker/dockerfile:1
# ---- build ---------------------------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

# ---- runtime -------------------------------------------------------------
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    DATA_DIR=/app/data

RUN apk add --no-cache su-exec
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY docker-entrypoint.sh /usr/local/bin/atlas-entrypoint
RUN chmod +x /usr/local/bin/atlas-entrypoint \
    && mkdir -p /app/data \
    && addgroup -S atlas && adduser -S atlas -G atlas \
    && chown -R atlas:atlas /app

# Starts as root only to chown the bind-mounted data volume, then drops to `atlas`.
ENTRYPOINT ["/usr/local/bin/atlas-entrypoint"]
CMD ["node", "dist/server/index.js"]

EXPOSE 8787
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=4s --start-period=10s --retries=3 \
    CMD wget -qO- http://127.0.0.1:8787/api/health >/dev/null || exit 1
