# worker image. Build from the repo root: docker build -f infra/docker/worker.Dockerfile -t contentbee/worker .
# The build produces ONE bundled file (see apps/worker/tsup.config.ts), so the runtime image is Node + that file, plus
# what can't be bundled: sharp (native libvips) and (A8) the video renderer: @remotion/renderer with its compositor and
# Chrome Headless Shell, the Remotion templates bundled at build time (REMOTION_BUNDLE_DIR), FFmpeg (the fallback
# renderer, frames and music) and fonts for every script. Debian, not Alpine: Remotion's Chrome needs glibc.
FROM node:22-bookworm-slim AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter @contentbee/worker...
RUN pnpm --filter @contentbee/worker build
# The Remotion templates (packages/video/src/remotion), bundled once for the renderer.
RUN pnpm --filter @contentbee/video bundle /repo/remotion-bundle
# Native packages next to main.js, at the versions the workspace uses; then Chrome Headless Shell for Remotion.
RUN cd apps/worker/dist && echo '{"type":"module"}' > package.json \
 && npm install --omit=dev --no-audit --no-fund \
      "sharp@$(node -p "require('/repo/packages/media/package.json').dependencies.sharp")" \
      "@remotion/renderer@$(node -p "require('/repo/packages/video/package.json').dependencies['@remotion/renderer']")" \
 && node -e "import('@remotion/renderer').then((r) => r.ensureBrowser())"

FROM node:22-bookworm-slim
# Chrome's libraries (Remotion's list for Debian), FFmpeg, and Noto fonts (Latin, Bengali, Arabic, CJK, emoji…).
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg ca-certificates \
      libnss3 libdbus-1-3 libatk1.0-0 libgbm-dev libasound2 libxrandr2 libxkbcommon-dev libxfixes3 libxcomposite1 libxdamage1 libatk-bridge2.0-0 libpango-1.0-0 libcairo2 libcups2 \
      fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    FFMPEG_PATH=/usr/bin/ffmpeg \
    REMOTION_BUNDLE_DIR=/app/remotion-bundle
WORKDIR /app
COPY --from=build /repo/apps/worker/dist/ ./
COPY --from=build /repo/remotion-bundle/ ./remotion-bundle/
USER node
CMD ["node", "--enable-source-maps", "main.js"]
