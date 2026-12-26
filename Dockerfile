FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY index.html models.html product.html login.html admin.html cloud-lobby.html cloud-operator.html ./
COPY src ./src
COPY scripts/server.mjs scripts/access.mjs scripts/cloud-access.mjs scripts/cloud-operator.mjs scripts/cloud-store-backup.mjs scripts/cloud-league-backup.mjs scripts/league-standings.mjs scripts/tournament-store.mjs scripts/export-models.mjs ./scripts/
RUN npm run build
RUN mkdir -p /app/data && chown node:node /app/data
ENV SIM_HOST=0.0.0.0 PORT=8766 NODE_ENV=production
EXPOSE 8766
USER node
HEALTHCHECK --interval=30s --timeout=3s CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.SIM_PORT||process.env.PORT)+'/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "scripts/server.mjs"]
