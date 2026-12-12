# migrate image: the one-shot that prepares the database before a new api starts (specs/backend/architecture.md §6).
# Build from the repo root: docker build -f infra/docker/migrate.Dockerfile -t contentbee/migrate .
# Runs `roles` (as the Postgres superuser, DATABASE_ADMIN_URL) then `migrate` (as cb_migrator, DATABASE_MIGRATOR_URL).
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter @contentbee/db...
RUN pnpm --filter @contentbee/db build

FROM node:22-alpine
ENV NODE_ENV=production DB_MIGRATIONS_DIR=/app/migrations
WORKDIR /app
COPY --from=build /repo/packages/db/dist/ ./
COPY --from=build /repo/packages/db/migrations/ ./migrations/
USER node
CMD ["sh", "-c", "node --enable-source-maps cli.js roles && node --enable-source-maps cli.js migrate"]
