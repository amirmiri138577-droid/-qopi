FROM node:22-alpine
RUN apk add --no-cache curl unzip \
 && curl -fsSL -o /tmp/x.zip https://github.com/XTLS/Xray-core/releases/latest/download/Xray-linux-64.zip \
 && unzip -j /tmp/x.zip xray -d /usr/local/bin && chmod +x /usr/local/bin/xray \
 && rm /tmp/x.zip && apk del unzip curl
WORKDIR /app
COPY package.json server.js panel.html ./
ENV NODE_ENV=production
CMD ["node","server.js"]
