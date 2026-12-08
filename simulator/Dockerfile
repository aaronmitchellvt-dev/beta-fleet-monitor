# Build context: the repo root (npm workspaces: the simulator imports @bfm/shared).
# Run from the root: docker build -f simulator/Dockerfile .

# Build stage runs on the machine's own platform (no CPU emulation), bundling the
# simulator and its dependencies into one JavaScript file with esbuild.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /repo
# Manifests first, so the npm ci layer is cached until dependencies change.
COPY package.json package-lock.json ./
COPY infra/package.json infra/
COPY services/package.json services/
COPY shared/package.json shared/
COPY simulator/package.json simulator/
# Only the simulator's dependencies, plus the root's (esbuild).
RUN npm ci --workspace simulator --include-workspace-root --ignore-scripts --no-audit --no-fund
COPY shared/src shared/src
COPY simulator/src simulator/src
RUN npx esbuild simulator/src/main.ts --bundle --platform=node --target=node22 \
    --minify --sourcemap --outfile=/out/main.js

# Runtime stage: the target platform (arm64 on Fargate). Only copies files, so no
# emulation is needed to build it. No node_modules: everything is in main.js.
FROM node:22-alpine
WORKDIR /app
COPY --from=build /out/ ./
ENV NODE_ENV=production
# Don't run as root inside the container.
USER node
CMD ["node", "--enable-source-maps", "main.js"]
