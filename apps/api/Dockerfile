FROM node:22-slim AS build
RUN apt-get update && apt-get install -y openssl && rm -rf /var/lib/apt/lists/* && corepack enable
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter api --filter mayaos
COPY apps/api apps/api
RUN pnpm --filter api build

FROM node:22-slim
# ffmpeg cuts long recordings of meetings into parts the AI can take.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app /app
WORKDIR /app/apps/api
ENV NODE_ENV=production PORT=4000 UPLOADS_DIR=/data/uploads
VOLUME /data/uploads
EXPOSE 4000
# The worker runs the same image with: node dist/worker.js
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main.js"]
