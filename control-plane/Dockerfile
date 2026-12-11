FROM node:22-alpine AS build
WORKDIR /app
# Toolchain for better-sqlite3 in case no prebuilt binary matches this
# platform (musl on arm64, for instance). Only in the build stage.
RUN apk add --no-cache python3 make g++
COPY control-plane/package.json control-plane/package.json
RUN --mount=type=cache,target=/root/.npm npm install --prefix control-plane
COPY control-plane control-plane
RUN npm run build --prefix control-plane && npm prune --omit=dev --prefix control-plane

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/control-plane/package.json ./package.json
COPY --from=build /app/control-plane/node_modules ./node_modules
COPY --from=build /app/control-plane/dist ./dist
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
CMD ["node", "dist/index.js"]
