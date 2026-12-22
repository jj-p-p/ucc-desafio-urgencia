# El digest es el del índice de la etiqueta: sirve para amd64 y arm64.
FROM node:24.14.1-bookworm-slim@sha256:b506e7321f176aae77317f99d67a24b272c1f09f1d10f1761f2773447d8da26c AS base
WORKDIR /app

FROM base AS web
ENV CI=1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0
# Antes que el código, para no reinstalar cuando solo cambia el código.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile
COPY vite.config.ts ./
COPY src/contract.ts src/
COPY web web
RUN pnpm build

FROM base
# El servicio solo necesita node: los gestores de paquetes quedarían como superficie de ataque.
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-* \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /usr/local/bin/yarn /usr/local/bin/yarnpkg \
  && install -d -o node -g node /data

COPY package.json ./
COPY test/fixtures/eventos.jsonl test/fixtures/
COPY src src
COPY --from=web /app/dist/web dist/web

# SQLite usa archivos temporales al ordenar o copiar mucho: /tmp no se puede escribir.
ENV SQLITE_TMPDIR=/data \
    URGENCIA_HOST=0.0.0.0 \
    URGENCIA_PORT=8080 \
    URGENCIA_DB=/data/urgencia.sqlite \
    URGENCIA_SIMULATOR_DB=/data/camas.sqlite

USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=1s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.URGENCIA_PORT}/api/salud`).then(({ ok }) => process.exit(ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "src/main.ts"]
