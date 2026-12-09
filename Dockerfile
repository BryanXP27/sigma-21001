# syntax=docker/dockerfile:1

# Etapa 1: compila backend (TypeScript) y frontend (Vite).
FROM node:20-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY frontend/package.json ./frontend/package.json
RUN npm ci

COPY backend ./backend
COPY frontend ./frontend
RUN npm run build

# Etapa 2: solo dependencias de producción y artefactos compilados.
FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
# ENV PORT=8080 eliminado: Cloud Run asigna el puerto automáticamente

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY frontend/package.json ./frontend/package.json
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/backend/dist ./backend/dist
COPY --from=build /app/frontend/dist ./frontend/dist

USER node
EXPOSE 8080
CMD ["node", "backend/dist/server.js"]
