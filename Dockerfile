FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4173 DATABASE=/data/room.sqlite
RUN mkdir /data && chown node:node /data
COPY package.json package-lock.json ./
COPY src ./src
COPY web ./web
COPY examples ./examples
USER node
EXPOSE 4173
HEALTHCHECK --interval=20s --timeout=5s --start-period=5s --retries=3 \
  CMD ["node","-e","fetch('http://127.0.0.1:4173/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","src/main.js"]
