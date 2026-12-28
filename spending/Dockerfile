# The spending service only. On Railway, set RAILWAY_DOCKERFILE_PATH=spending/Dockerfile on that service.
FROM oven/bun:1.3.11-slim
WORKDIR /app
COPY package.json bun.lock ./
COPY vendor ./vendor
RUN bun install --frozen-lockfile --production
COPY *.ts *.json ./
COPY spending ./spending
USER bun
EXPOSE 8788
CMD ["bun", "run", "spending/server.ts"]
