# LED storefront (Next.js standalone). Built by GitHub Actions → ghcr.io/narekyeghishyan/led-web.
FROM mirror.gcr.io/library/node:22-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci

FROM mirror.gcr.io/library/node:22-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM mirror.gcr.io/library/node:22-alpine
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:3000/ru/catalog >/dev/null || exit 1
CMD ["node", "server.js"]
