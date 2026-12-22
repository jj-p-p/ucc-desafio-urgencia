# Operación

Los comandos sirven igual en bash y en PowerShell.

Son dos sistemas, cada uno en su contenedor y con sus propios datos:

| Contenedor | Qué es | Datos | Se ve desde fuera |
|---|---|---|---|
| `tablero` | La cola, las alertas y la web | volumen `datos` | `http://127.0.0.1:8080` |
| `camas` | El sistema de camas simulado | volumen `datos-camas` | No: solo lo usa el tablero |

```
docker compose up -d --build --wait
docker compose logs
docker compose down
```

`down` detiene y conserva los datos. Para desarrollar, `docker compose up --watch` reconstruye cada vez que se guarda un cambio: solo `camas` si es de `src/simulator`, solo `tablero` si es de lo demás. Son las mismas imágenes que se entregan.

Corren como el usuario `node`, con el sistema de archivos en solo lectura: solo escriben en `/data`. No traen npm ni `node_modules`. El detalle de cada opción está en `compose.yaml`.

**Sin Docker** hacen falta Node 24.14, pnpm 11 y dos consolas:

```
pnpm install --frozen-lockfile
pnpm build
pnpm simulator --database=data/camas.sqlite
pnpm start
```

## Variables

| Variable | Por defecto | En la imagen | Uso |
|---|---|---|---|
| `URGENCIA_HOST` | `127.0.0.1` | `0.0.0.0` | Dirección donde escucha |
| `URGENCIA_PORT` | `8080` | `8080` | Puerto; la revisión de salud usa el mismo |
| `URGENCIA_DB` | `data/urgencia.sqlite` | `/data/urgencia.sqlite` | Diario. `:memory:` no guarda nada |
| `URGENCIA_BED_URL` | `http://127.0.0.1:8090` | `http://camas:8090` | Dónde responde el sistema de camas |
| `URGENCIA_BED_TIME_SCALE` | `1` | `1` | Tiempo del sistema de camas: mayor que 0 y hasta 10; 0.1 es diez veces más rápido. Debe ser igual al `--time-scale` del simulador |
| `URGENCIA_TRUST_PROXY` | `0` | `0` | `1` solo detrás de un intermediario propio |
| `URGENCIA_EVENTS_FILE` | `test/fixtures/eventos.jsonl` | igual | Jornada de ejemplo |

Son las del tablero; el simulador recibe opciones (`--host`, `--port`, `--database`, `--seed`, `--time-scale`). Sin Docker se pueden dejar en `.env`: `node --env-file=.env src/main.ts` ([ejemplo](../.env.example)). Un valor inválido impide partir y el mensaje dice cuál es.

## Datos y respaldo

Cada sistema guarda lo suyo en un archivo SQLite. Mientras corre, lo último escrito puede estar en los auxiliares `-wal`: no copies los archivos directamente.

Este respaldo no detiene nada. Copia primero el diario: si después se reserva otro box, el diario lo pide de nuevo con la misma clave y recibe el mismo.

```
docker compose exec tablero node --no-warnings -e "new (require('node:sqlite').DatabaseSync)('/data/urgencia.sqlite').prepare('VACUUM INTO ?').run('/data/respaldo.sqlite')"
docker compose exec camas node --no-warnings -e "new (require('node:sqlite').DatabaseSync)('/data/camas.sqlite').prepare('VACUUM INTO ?').run('/data/respaldo.sqlite')"
mkdir respaldo
docker compose cp tablero:/data/respaldo.sqlite respaldo/urgencia.sqlite
docker compose cp camas:/data/respaldo.sqlite respaldo/camas.sqlite
docker compose exec tablero rm /data/respaldo.sqlite
docker compose exec camas rm /data/respaldo.sqlite
```

Guarda el respaldo como información reservada: contiene los identificadores de turno, que dan acceso.

Para restaurar, usa volúmenes nuevos. Así los anteriores quedan intactos y no se mezclan auxiliares viejos.

```
docker compose down
docker compose -p urgencia-restaurado run --rm --no-deps -v "${PWD}/respaldo:/respaldo:ro" tablero cp /respaldo/urgencia.sqlite /data/
docker compose -p urgencia-restaurado run --rm --no-deps -v "${PWD}/respaldo:/respaldo:ro" camas cp /respaldo/camas.sqlite /data/
docker compose -p urgencia-restaurado up -d --wait
```

Si se pierde solo el archivo de camas, el tablero le vuelve a contar quién está en cada box; las reservas de quienes esperaban se piden de nuevo.

**Cambio de versión del diario.** La versión 2 agrega las órdenes hechas en el tablero. Un diario de la versión 1 se abre con todo lo suyo y queda marcado como 2 en ese momento. Un servicio anterior ya no lo abre: volver atrás exige el respaldo hecho antes de actualizar.

## Reinicio

`docker compose restart`, o `docker compose up -d --build` para cambiar de versión. Los turnos, la bitácora y las solicitudes de box se conservan, también si el proceso muere sin aviso.

- Al volver, un reloj a ritmo real recupera los minutos que pasaron. Los demás parten en pausa.
- Las rondas cortadas se repiten con la misma clave. Las pantallas se reconectan solas.
- Código de salida: 0 es un cierre ordenado; 1, un error al partir o al cerrar, explicado en `docker compose logs`; 143, detenido antes de terminar de partir; 137, terminado a la fuerza.

## Si el sistema de camas cae

No reinicies el tablero: la cola y las alertas siguen, y las solicitudes se repiten solas. `GET /api/salud` sigue en 200, porque solo mira este servicio.

| Dónde mirar | Qué dice |
|---|---|
| `sistema_camas` en `GET /api/turnos/:t/tablero` | `con_fallas` desde la primera falla, `caido` desde la decimoquinta seguida, y la hora del último éxito |
| `camas` en `GET /api/turnos/:t/metricas` | `pendientes`, `pendiente_mas_antiguo_min` e `intentos_por_resultado` |
| Tablero | Quién está pendiente de box, para gestionarlo por otra vía |

Al volver, `estado` pasa a `disponible` y `pendientes` baja según el orden de la cola. Lo que sí necesita a una persona es `requiere_revision`: el sistema rechazó la solicitud. Revisa la causa y vuelve a pedir box.

Para verlo de verdad, `docker compose stop camas` y después `docker compose start camas`. «Simular una caída», en el tablero, hace caer solo el turno que se está mirando.

## Qué exige un despliegue

- **Una sola instancia.** Dos tableros sobre el mismo archivo se pisarían: el estado vive en memoria. Para actualizar, detén la anterior antes de partir la nueva.
- **Disco persistente y local** en `/data`. SQLite en modo WAL no funciona sobre carpetas de red.
- **Intermediario con HTTPS**: quien tiene el identificador del turno, que viaja en la dirección, tiene acceso. Que tampoco guarde esas direcciones en sus registros.
- **Que no acumule `GET /api/turnos/:t/stream`** y tolere más de 15 segundos sin datos. El servicio envía `X-Accel-Buffering: no`, que nginx respeta; en otros hay que desactivarlo a mano.
- **`URGENCIA_TRUST_PROXY=1`**, con el puerto accesible solo desde el intermediario. Sin ella, todos comparten los topes de un mismo origen. El servicio usa el último valor de `X-Forwarded-For`: el intermediario debe agregar ahí la dirección del cliente y ser el único salto que lo hace.
