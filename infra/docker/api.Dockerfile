# api image. Build from the repo root: docker build -f infra/docker/api.Dockerfile -t contentbee/api .
# The build produces ONE bundled file (see apps/api/tsup.config.ts), so the runtime image is just Node + that file (and sharp, which is native).
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter @contentbee/api...
RUN pnpm --filter @contentbee/api build
# sharp is native (libvips), so it isn't bundled: install the version packages/media uses, for this platform (musl).
RUN cd apps/api/dist && echo '{"type":"module"}' > package.json \
 && npm install --omit=dev --no-audit --no-fund "sharp@$(node -p "require('/repo/packages/media/package.json').dependencies.sharp")"

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /repo/apps/api/dist/ ./
USER node
CMD ["node", "--enable-source-maps", "main.js"]
