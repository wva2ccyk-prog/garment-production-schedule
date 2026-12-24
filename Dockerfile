FROM node:26-alpine
WORKDIR /app
COPY server.mjs schema.sql seed*.json ./
COPY public ./public
RUN mkdir /data && chown node:node /data
USER node
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4310 DB=/data/app.db BACKUP_DIR=/data/backup
VOLUME /data
EXPOSE 4310
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:4310/healthz || exit 1
CMD ["node", "server.mjs"]
