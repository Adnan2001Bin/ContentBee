# worker image. Build from the repo root: docker build -f infra/docker/worker.Dockerfile -t contentbee/worker .
# The build produces ONE bundled file (see apps/worker/tsup.config.ts), so the runtime image is just Node + that file (and sharp, which is native).
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter @contentbee/worker...
RUN pnpm --filter @contentbee/worker build
# sharp is native (libvips), so it isn't bundled: install the version packages/media uses, for this platform (musl).
RUN cd apps/worker/dist && echo '{"type":"module"}' > package.json \
 && npm install --omit=dev --no-audit --no-fund "sharp@$(node -p "require('/repo/packages/media/package.json').dependencies.sharp")"

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /repo/apps/worker/dist/ ./
USER node
CMD ["node", "--enable-source-maps", "main.js"]
