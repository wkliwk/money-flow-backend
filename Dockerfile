# ---- Base ----
FROM node:22-alpine AS base
WORKDIR /app
COPY package.json package-lock.json ./

# ---- Dev (hot-reload with nodemon) ----
FROM base AS dev
RUN npm install
COPY tsconfig.json ./
# src/ is volume-mounted in docker-compose for hot-reload
EXPOSE 3001
CMD ["npx", "nodemon", "--exec", "npx ts-node ./src/app.ts", "--watch", "src", "--ext", "ts"]

# ---- Build ----
FROM base AS build
RUN npm ci --legacy-peer-deps
COPY tsconfig.json ./
COPY src ./src
RUN npx tsc

# ---- Production ----
FROM node:22-alpine AS prod
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --legacy-peer-deps && npm cache clean --force
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3001
CMD ["node", "dist/app.js"]
