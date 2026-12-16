# Image of a pull request's preview environment (ADR-068). The poller always takes this
# file from its copy of main, never from the pull request: the build context is the pull
# request's source, but what runs and with which network is decided here.
ARG NODE_IMAGE
FROM ${NODE_IMAGE}
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

# Phase 1, dependencies: needs the npm registry. No code of the pull request runs and no
# install scripts of the dependencies run (--ignore-scripts). The poller has already
# checked that every package in the lockfile comes from the public registry.
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund

# Phase 2, build: runs code of the pull request (next.config.ts, the pages), so it has no
# network at all.
COPY . .
RUN --network=none npx next build

# Phase 3, run: the poller starts it on the environment's internal network (ADR-064),
# as the unprivileged node user.
USER node
EXPOSE 3000
CMD ["node_modules/.bin/next", "start", "-H", "0.0.0.0", "-p", "3000"]
