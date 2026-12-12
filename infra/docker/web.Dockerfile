# Next.js web app, standalone output. Build from the repo root: docker build -f infra/docker/web.Dockerfile -t contentbee/web .
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter @contentbee/web...
ENV NEXT_OUTPUT=standalone
# Browser-visible settings are fixed at build time. Same origin in production, so the API url is empty.
ARG NEXT_PUBLIC_API_MODE=mock
ARG NEXT_PUBLIC_API_REAL_AREAS=
ARG NEXT_PUBLIC_DEMO=
ENV NEXT_PUBLIC_API_MODE=$NEXT_PUBLIC_API_MODE NEXT_PUBLIC_API_REAL_AREAS=$NEXT_PUBLIC_API_REAL_AREAS NEXT_PUBLIC_DEMO=$NEXT_PUBLIC_DEMO
# public/ may be empty (git does not keep empty folders), but the runtime stage copies it.
RUN mkdir -p apps/web/public && pnpm --filter @contentbee/web build

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
