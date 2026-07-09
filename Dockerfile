# Imagen para Cloud Run: compila server + web y sirve todo desde Node.
FROM node:20-slim AS build
WORKDIR /app
COPY package.json package-lock.json* ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm install
COPY . .
RUN npm run build

FROM node:20-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json* ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm install --omit=dev
COPY --from=build /app/server/dist server/dist
# La web compilada se sirve como estáticos desde el mismo servicio.
COPY --from=build /app/web/dist server/public
EXPOSE 8080
CMD ["node", "server/dist/index.js"]
