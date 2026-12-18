FROM docker.io/oven/bun:1.4.5-slim AS bun
FROM docker.io/library/node:22-slim AS builder
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm test && npm run build

FROM bun
WORKDIR /app
COPY --from=builder /app/build/server.js ./server.js
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/migrations ./migrations
ENV HOST=0.0.0.0 PORT=8080 DATA_DIR=/data
RUN mkdir -p /data && chown 99:100 /data
USER 99:100
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD ["bun", "-e", "process.exit((await fetch('http://127.0.0.1:8080/api/health')).ok ? 0 : 1)"]
CMD ["bun", "server.js"]
