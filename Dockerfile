FROM node:22-bookworm-slim

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY --chown=node:node . .
RUN mkdir -p /data && chown node:node /data

ENV NODE_ENV=production \
    PORT=3000 \
    DATABASE_PATH=/data/library.db \
    OPEN_BROWSER=0

USER node
EXPOSE 3000

CMD ["node", "server.js"]
