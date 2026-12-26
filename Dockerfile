# Production Google Cloud Run Dockerfile for SMART-HOSTO Agent & API
FROM node:20-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci || npm install

COPY . .
# Bundle only the Node Express server (dist/server.cjs) for fast Cloud Run builds & cold starts
RUN mkdir -p dist && npx esbuild server.ts --bundle --platform=node --format=cjs --packages=external --sourcemap --outfile=dist/server.cjs

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev || npm install --omit=dev

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/firebase-applet-config.json ./

EXPOSE 8080
CMD ["node", "dist/server.cjs"]
