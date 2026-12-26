FROM mirror.gcr.io/library/node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json nest-cli.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM mirror.gcr.io/library/node:22-alpine
WORKDIR /app
# pg_dump / pg_restore for the backups (src/backup.ts): the same major version as the db service in deploy/docker-compose.yml
RUN apk add --no-cache postgresql17-client && /usr/libexec/postgresql17/pg_dump --version && /usr/libexec/postgresql17/pg_restore --version
ENV NODE_ENV=production PORT=3000 PG_BIN=/usr/libexec/postgresql17
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
RUN mkdir -p /data/media && chown node:node /data/media
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "dist/main.js"]
