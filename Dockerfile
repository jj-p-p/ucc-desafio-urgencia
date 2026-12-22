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

# Lo que comparten los dos sistemas al funcionar: solo node.
FROM base AS runtime
# Los gestores de paquetes quedarían como superficie de ataque.
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-* \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /usr/local/bin/yarn /usr/local/bin/yarnpkg \
  && install -d -o node -g node /data
COPY package.json ./
# SQLite usa archivos temporales al ordenar o copiar mucho: /tmp no se puede escribir.
ENV SQLITE_TMPDIR=/data
USER node

# El sistema de camas simulado. No lleva nada del tablero.
FROM runtime AS camas
COPY src/simulator src/simulator
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=1s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8090/estado').then(({ ok }) => process.exit(ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--disable-warning=ExperimentalWarning", "src/simulator/main.ts", "--host=0.0.0.0", "--port=8090", "--database=/data/camas.sqlite"]

FROM runtime AS tablero
COPY test/fixtures/eventos.jsonl test/fixtures/
COPY src src
COPY --from=web /app/dist/web dist/web
ENV URGENCIA_HOST=0.0.0.0 \
    URGENCIA_PORT=8080 \
    URGENCIA_DB=/data/urgencia.sqlite \
    URGENCIA_BED_URL=http://camas:8090
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=1s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.URGENCIA_PORT}/api/salud`).then(({ ok }) => process.exit(ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "src/main.ts"]
