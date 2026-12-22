# Plan

Las pistas de una misma fase avanzan en paralelo. Cada archivo tiene **una sola pista dueña**. Los fundamentos solo los cambia quien coordina: si una pista necesita otro contrato, lo pide y sigue con lo que no dependa de eso.

## Copias de trabajo

Los controles miran el repositorio completo y validar una prueba exige romper código a propósito. Por eso las pistas paralelas no comparten carpeta:

1. Quien coordina guarda los fundamentos en un commit.
2. Cada pista trabaja en su propio `git worktree`, en una rama `pista-a`, `pista-b`, etc., creada desde ese commit y fuera de la carpeta del repositorio, con `pnpm install --offline --frozen-lockfile`.
3. Al cerrar la fase, quien coordina integra las ramas una por una y corre los controles completos. La fase siguiente parte de ese resultado.

## Fases

| Fase | Pistas | Empieza cuando |
|---|---|---|
| 0. Fundamentos | F0 | Lista; termina con el commit de los fundamentos |
| 1. Piezas | A dominio, B camas, C persistencia, D tablero | Termina F0 |
| 2. Servicio | E aplicación, F HTTP | Terminan A, B y C |
| 3. Integración | G aceptación y navegador, H contenedor y CI | Terminan D, E y F |
| 4. Cierre | I revisión y documentación | Terminan G y H |

## Propiedad de archivos

| Pista | Archivos |
|---|---|
| F0 | Configuración de la raíz (`package.json`, lockfile, `pnpm-workspace.yaml`, `.npmrc`, `.gitignore`, `.gitattributes`, `biome.json`, `tsconfig*.json`, `*.config.*`), `src/contract.ts`, `src/domain/types.ts`, `src/domain/rules.ts`, `src/beds/types.ts`, `src/simulator/types.ts`, `src/application/ports.ts`, `src/application/limits.ts`, `src/application/errors.ts`, `web/src/styles/tokens.css`, `test/support/**`, `test/fixtures/**`, `test/domain/rules.test.ts`, `test/web/tokens.test.ts` y los documentos existentes en `docs/` |
| A | `src/domain/engine.ts`, `parse.ts`, `assignment.ts` y otros archivos nuevos de `src/domain/`; el resto de `test/domain/` |
| B | `src/beds/connector.ts`, `http-transport.ts`, `timers.ts`; `src/bed-gateway.ts`; `src/simulator/draws.ts`, `store.ts`, `server.ts`, `main.ts`; `test/beds/`, `test/simulator/` |
| C | `src/persistence/`, `test/persistence/` |
| D | `web/` salvo `tokens.css`; el resto de `test/web/` |
| E | Archivos nuevos de `src/application/`; `test/application/` |
| F | `src/http/`, `src/config.ts`, `src/service.ts`, `src/main.ts`, `test/http/`, `.env.example` |
| G | `test/acceptance/`, `test/e2e/`, `docs/verificacion-manual.md` |
| H | `Dockerfile`, `.dockerignore`, `.github/workflows/ci.yml`, `docs/operacion.md` |
| I | `README.md`, `docs/uso-de-ia.md`; correcciones de la revisión, acordadas con cada pista |

## Criterios de término

Para todas, en su copia de trabajo: `pnpm typecheck`, `pnpm lint` y `pnpm test` pasan; cada prueba nueva se vio fallar con una mutación; sin nombres, correos ni secretos. Las filas de [estrategia-de-pruebas.md](estrategia-de-pruebas.md) que tocan la pista están cubiertas.

### F0. Fundamentos
- Contratos, reglas, límites, tokens y herramientas instaladas. `typecheck`, `lint` y `test` pasan.

### A. Dominio
- Exporta `engine`, `parser` y `assignmentMachine` según `types.ts`.
- Reproduce los dos cortes oficiales, los conteos, los rechazos y las 11 alertas.
- Propiedades: cualquier orden da lo mismo, repetir no cambia nada, `ingest` equivale a `project`, nadie retrocede ni desaparece, y una misma clave de hecho tiene siempre el mismo contenido.
- Lista «Por aclarar», `invalidated` y `episodeOf` con las secuencias de visita anterior atrasada de la estrategia.
- `node test/domain/measure.ts` repite los tiempos del motor.
- Una prueba repite las cifras de [supuestos.md](supuestos.md) que salen de los datos, incluidas las variantes descartadas.
- Mutación de 80 % o más: `pnpm exec stryker run --mutate "src/domain/**/*.ts,!src/**/types.ts"`.

### B. Camas
- `createBedConnector`, `createHttpTransport(baseUrl): BedTransport`, `systemTimers: Timers` y `startSimulator`.
- El simulador cumple el contrato en la raíz y en `/espacios/{id}`, reserva la clave antes de esperar y, con archivo, conserva al reiniciar los espacios, las asignaciones y el número de intentos por clave.
- Una clave usada con otro paciente responde 409.
- Los 8 boxes, `BOX-1` a `BOX-8`, se reparten por turno.
- Ningún intento sobrevive a `close()` ni a un aborto.
- `createBedGateway({ simulator, timers, random, timeScale }): BedGateway`, con un conector por espacio, probado contra el simulador real.
- Mutación de 80 % o más: `pnpm exec stryker run --mutate "src/beds/**/*.ts,!src/**/types.ts"`.

### C. Persistencia
- `openStore(path): Store`. Crea la carpeta si falta y aplica el esquema con versión.
- Recepciones y bitácora no se pueden modificar, comprobado con SQL directo.
- Una transacción que falla no deja nada; al reabrir el archivo está todo.
- `deleteTurn` no deja filas de ese turno.

### D. Tablero
- Todos los componentes de [sistema-de-diseno.md](sistema-de-diseno.md), contra el contrato y con tableros de ejemplo en `test/web/`.
- Estados cubiertos: cargando, vacío, sin conexión, turno vencido, límite alcanzado y error.
- `pnpm build` funciona y el JavaScript pesa menos de 100 kB comprimido.
- El HTML generado tiene encabezados, tabla, nombres accesibles y orden de foco según el sistema de diseño. Lo que exige un navegador se comprueba en G; D corrige lo que aparezca.
- Cobertura de 70 % de líneas y 60 % de ramas en `web/src`.

### E. Aplicación
- `createApplication` cumple `Application`, con el `Store` de C, el `BedGateway` de B y versiones falsas.
- Guardar siempre ocurre antes de publicar y antes de enviar al sistema de camas.
- El reloj se guarda en la misma transacción que cualquier entrada de la bitácora, y cada paso guarda una sola vez.
- Un evento **aceptado** posterior al reloj lo adelanta y entrega antes lo pendiente de la jornada. Un duplicado o un rechazado no mueven el reloj, la jornada ni los escalamientos.
- Ritmo `real`: avanza sin eventos ni pantallas, y recupera los minutos perdidos tras un reinicio.
- Máximo un aviso de saturación por hora del turno, también con eventos atrasados.
- Reintentos por vueltas, revisión tras respuestas inválidas y consulta repetida de `GET /estado`.
- Un lote cede el control entre grupos e informa lo que quedó sin procesar.
- Reinicio, atención con solicitud en curso, caída de dos horas, expiración y todos los topes por turno.

### F. HTTP
- Todas las rutas del contrato, con sus códigos. Métodos no permitidos responden 405.
- Topes por origen y de cuerpo, cabeceras de seguridad, archivos estáticos sin salir de su carpeta.
- Stream con latido, y sin acumular memoria si el cliente es lento: se salta versiones.
- `startService(config)` en `src/service.ts` arma todo y devuelve `{ url, close }`. Las pruebas de HTTP y de aceptación lo usan en un puerto libre. `main.ts` solo lee la configuración, lo llama y cierra ordenadamente con SIGTERM y SIGINT.
- Variables:

| Variable | Por defecto | Uso |
|---|---|---|
| `URGENCIA_HOST` | `127.0.0.1` | Dirección donde escucha |
| `URGENCIA_PORT` | `8080` | Puerto |
| `URGENCIA_DB` | `data/urgencia.sqlite` | Diario; `:memory:` para pruebas |
| `URGENCIA_SIMULATOR_DB` | `data/camas.sqlite` | Memoria del simulador; `:memory:` si el diario también lo es |
| `URGENCIA_BED_TIME_SCALE` | `1` | Escala de tiempo del sistema de camas |
| `URGENCIA_TRUST_PROXY` | `0` | Con `1`, usa `X-Forwarded-For` |
| `URGENCIA_EVENTS_FILE` | `test/fixtures/eventos.jsonl` | Jornada de ejemplo |

El simulador escucha solo en `127.0.0.1`, en un puerto libre.

### G. Aceptación y navegador
- Los seis criterios del enunciado por HTTP, uno por prueba, contra el servicio completo.
- Jornada completa por HTTP con el resultado oficial.
- Una pantalla abierta se actualiza sola tras reiniciar el servicio.
- Playwright: reproducir, pedir box, caída y vuelta, recarga, teclado, 360 px, temas, axe.
- Cada prueba de navegador, y cada cliente de la medición de carga, envía su propio `X-Forwarded-For`. El servicio corre con `URGENCIA_TRUST_PROXY=1`: los topes por origen siguen activos y no se agotan entre pruebas.
- En local se usa el Chrome instalado; en integración continua, el Chromium de Playwright: `pnpm exec playwright install chromium`.
- Verificación manual hecha y anotada. Medidos, con un comando que se pueda repetir: tiempo y peso de `GET /tablero`, transacciones por segundo, un lote con el tope de eventos y 100 turnos en marcha.

### H. Contenedor y CI
- Imagen con Node 24.14, usuario sin privilegios, sistema de archivos de solo lectura salvo `/data` y revisión de salud. Sin `node_modules`.
- CI: instalación con lockfile, auditoría, lint, tipos, pruebas con cobertura, construcción, navegador y contenedor. Acciones fijadas por hash.
- Operación: variables, respaldo, reinicio y qué mirar si el sistema de camas cae.
- No se publica ni despliega nada.

### I. Cierre
- Revisión de código completa y hallazgos resueltos.
- README: cómo ejecutar, estados, decisiones, qué quedó fuera, bibliotecas y uso de IA.
- `docs/uso-de-ia.md` solo con hechos: qué se pidió, qué se corrigió y cómo se comprobó.
- Documentos contrastados con el código final. Toda cifra tiene una prueba, un comando o un cálculo a la vista que la repite; si no, se quita.

## Riesgos

| Riesgo | Respuesta |
|---|---|
| Alcance amplio | Si falta tiempo se recortan, en orden: vista de sala, `MetricsView` y envío manual de eventos. Nunca reglas ni pruebas |
| `node:sqlite` cambia | Versión de Node fija y uso aislado en dos carpetas |
| Los topes no son realistas | Medir en la fase 3 antes de darlos por buenos |
| Escrituras síncronas lentas | Una transacción por paso del reloj; medir con 100 turnos en marcha y bajar el tope si hace falta |

## Pendiente de decidir

- Licencia del repositorio.
- Dónde se desplegaría y con qué disco: sin disco persistente, un reinicio pierde los turnos.
