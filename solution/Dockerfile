FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src/ src/
COPY public/ public/
# Files uploaded over SFTP can arrive owner-only (Synology ACLs); make the app readable by the node user.
RUN chmod -R a+rX /app && mkdir -p /data && chown node:node /data
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION PORT=8125 CONFIG_PATH=/data/config.json NODE_ENV=production TZ=Europe/Rome
USER node
EXPOSE 8125
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD node -e "fetch('http://127.0.0.1:8125/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","src/main.js"]
