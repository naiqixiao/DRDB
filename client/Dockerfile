FROM --platform=$BUILDPLATFORM node:20-bookworm-slim AS build

WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:1.27-alpine
ARG DRDB_REVISION=unknown
LABEL org.opencontainers.image.version="3.4.1" \
      org.opencontainers.image.revision="${DRDB_REVISION}"

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80
