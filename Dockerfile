FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit
COPY . .
RUN npm run build && npm prune --omit=dev --ignore-scripts --no-audit \
    && mkdir -p /runtime/src \
    && mv node_modules dist package.json server.js /runtime/ \
    && mv src/server src/shared src/db /runtime/src/

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /runtime/ ./
USER node
EXPOSE 3000
CMD ["node", "server.js"]
