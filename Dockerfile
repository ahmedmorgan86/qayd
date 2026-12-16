# قيد — the service image. No build step, no dependencies at runtime except `pg`.
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production

# Only the one dependency, installed before the source so the layer caches.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY public ./public
COPY scripts ./scripts

# Never run the service as root.
USER node
EXPOSE 4173
CMD ["node", "src/server.js"]
