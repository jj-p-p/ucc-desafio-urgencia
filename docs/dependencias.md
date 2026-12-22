# Dependencias

Política: el servidor no usa bibliotecas externas. Toda dependencia nueva se revisa aquí antes de instalarla: para qué sirve, licencia, scripts de instalación, avisos y antigüedad.

## Protecciones

- Versiones exactas y lockfile. Nada con menos de 7 días publicado (`minimumReleaseAge`).
- Ningún paquete ejecuta scripts al instalarse (`ignoreScripts`, `allowBuilds` vacío).
- pnpm 11 toma la política de `pnpm-workspace.yaml`; `.npmrc` la repite para npm.

## Aprobadas

| Paquete | Versión | Uso | Licencia |
|---|---|---|---|
| `react`, `react-dom` | 19.3.1 | Tablero; van dentro del JavaScript construido | MIT |
| `vite`, `@vitejs/plugin-react` | 8.4.3, 6.3.1 | Construir la web | MIT |
| `typescript` | 7.0.2 | Revisar tipos | Apache-2.0 |
| `@biomejs/biome` | 2.6.11 | Formato, lint y fronteras entre capas | MIT o Apache-2.0 |
| `vitest`, `@vitest/coverage-v8` | 5.1.2 | Pruebas y cobertura | MIT |
| `fast-check` | 4.11.0 | Pruebas de propiedades | MIT |
| `@playwright/test` | 1.66.0 | Pruebas en navegador | Apache-2.0 |
| `@axe-core/playwright` | 4.14.1 | Accesibilidad | MPL-2.0 |
| `@stryker-mutator/core`, `@stryker-mutator/vitest-runner` | 10.1.1 | Pruebas de mutación | Apache-2.0 |
| `@types/node`, `@types/react`, `@types/react-dom` | 24.19.5, 19.3.4, 19.3.0 | Tipos | MIT |

Solo React y React DOM, con `scheduler` (MIT), que este último arrastra, llegan al navegador. El resto es de desarrollo.

## Archivos incluidos

| Archivo | Origen | Licencia | SHA-256 |
|---|---|---|---|
| `montserrat-latin-wght-normal.woff2`, 37.956 bytes | `@fontsource-variable/montserrat` 5.3.1; se copió el archivo, no se instala el paquete | SIL OFL 1.1, en `web/src/styles/fonts/OFL.txt` | `06b16db7a969135d48d38c49183be7fb88d4452e2a3011957c7851941f4e4879` |

Una prueba compara ese resumen con el archivo.

## Resultado de la revisión (22-12-2026)

- `pnpm audit`: sin avisos después de los ajustes.
- Ninguno de los 234 paquetes instalados en Windows declara scripts de instalación. En otros sistemas pueden bajar paquetes opcionales distintos; ahí rige el bloqueo.
- Licencias del árbol: MIT, Apache-2.0, ISC, BSD-3-Clause, BlueOak-1.0.0, 0BSD, CC-BY-4.0 y MPL-2.0. MPL-2.0 solo aparece en herramientas de desarrollo.
- `pnpm build` deja los avisos de licencia de React, React DOM, Scheduler y la letra en `licencias.md`, junto a la web construida.

## Ajustes

Stryker arrastra versiones con avisos moderados. Se fuerzan versiones corregidas en `pnpm-workspace.yaml`:

| Paquete | Traía | Se fuerza | Avisos |
|---|---|---|---|
| `qs` | 6.15.1 | 6.17.1 | GHSA-q8mj-m7cp-5q26, GHSA-x5fp-wj9c-mxmx, GHSA-4mjr-xmp4-gh2g, GHSA-6pq8-jhm2-2vcw |
| `minimatch` | 10.2.6 | 11.0.11 | GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4 |

`minimatch` 11 está fuera del rango que declara Stryker (`~10.2.4`). Se comprobó que Stryker funciona con ambas versiones en un proyecto mínimo.

## Descartadas

| Paquete | Motivo |
|---|---|
| `marked` | Ninguna pantalla necesita mostrar Markdown |
| Fastify, Express | [ADR-0004](decisiones/ADR-0004-node-sin-compilar.md) |
| `better-sqlite3` | [ADR-0005](decisiones/ADR-0005-sqlite-como-diario.md) |
| Bibliotecas de componentes, estado o rutas | [ADR-0008](decisiones/ADR-0008-tablero-web.md) |
