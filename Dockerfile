FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server.js dialogue.js chat.js commerce.js models.js voice.js planner.js intelligence.js operations.js telemetry.js ./
COPY twiggy_genie_v1/restaurants.json twiggy_genie_v1/dishes.json ./twiggy_genie_v1/
ENV HOST=0.0.0.0 NODE_ENV=production
CMD ["node","server.js"]
