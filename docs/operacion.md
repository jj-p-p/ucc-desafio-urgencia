# Operación

Los comandos sirven igual en bash y en PowerShell.

## En local

Requiere Node 24.14 y pnpm 11.

```
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

El tablero queda en `http://127.0.0.1:8080`. Se detiene con Ctrl+C.

## En contenedor

```
docker build -t urgencia-sol1 .
docker run -d --name urgencia-sol1 --init --stop-timeout 15 --read-only --cap-drop ALL --security-opt no-new-privileges -p 127.0.0.1:8080:8080 -v urgencia-sol1-datos:/data urgencia-sol1
docker inspect -f "{{.State.Health.Status}}" urgencia-sol1
docker logs urgencia-sol1
```

La imagen corre como el usuario `node` y solo escribe en `/data`. No trae npm ni `node_modules`.

- `--init`: sin él, una señal que llegue mientras el servicio parte se ignora, y Docker termina matándolo.
- `--stop-timeout 15`: al cerrar, el servicio da hasta 5 segundos a lo que está en curso. Docker 29.9.3 en Docker Desktop lo cortó antes de eso con el plazo por defecto.

## Variables

| Variable | Por defecto | En la imagen | Uso |
|---|---|---|---|
| `URGENCIA_HOST` | `127.0.0.1` | `0.0.0.0` | Dirección donde escucha |
| `URGENCIA_PORT` | `8080` | `8080` | Puerto; la revisión de salud usa el mismo |
| `URGENCIA_DB` | `data/urgencia.sqlite` | `/data/urgencia.sqlite` | Diario. `:memory:` no guarda nada |
| `URGENCIA_SIMULATOR_DB` | `data/camas.sqlite` | `/data/camas.sqlite` | Memoria del sistema de camas simulado. Si el diario está en memoria, en la imagen hay que indicar `:memory:` también aquí |
| `URGENCIA_BED_TIME_SCALE` | `1` | `1` | Tiempo del sistema de camas: mayor que 0 y hasta 10; 0.1 es diez veces más rápido |
| `URGENCIA_TRUST_PROXY` | `0` | `0` | `1` solo detrás de un intermediario propio |
| `URGENCIA_EVENTS_FILE` | `test/fixtures/eventos.jsonl` | igual | Jornada de ejemplo |

En local se pueden dejar en `.env`: `node --env-file=.env src/main.ts` ([ejemplo](../.env.example)). Un valor inválido impide partir y el mensaje dice cuál es.

## Datos y respaldo

Todo está en dos archivos SQLite. Mientras el servicio corre, lo último escrito puede estar en los auxiliares `-wal`: no copies los archivos directamente.

Este respaldo no detiene el servicio. Copia primero el diario: si después se reserva otro box, el diario lo pide de nuevo con la misma clave y recibe el mismo.

```
docker exec urgencia-sol1 node --no-warnings -e "const { DatabaseSync } = require('node:sqlite'); for (const n of ['urgencia', 'camas']) new DatabaseSync('/data/' + n + '.sqlite').prepare('VACUUM INTO ?').run('/data/respaldo-' + n + '.sqlite')"
mkdir respaldo
docker cp urgencia-sol1:/data/respaldo-urgencia.sqlite respaldo/urgencia.sqlite
docker cp urgencia-sol1:/data/respaldo-camas.sqlite respaldo/camas.sqlite
docker exec urgencia-sol1 rm /data/respaldo-urgencia.sqlite /data/respaldo-camas.sqlite
```

En local, el mismo `node -e` sirve cambiando `/data/` por `data/`. Guarda el respaldo como información reservada: contiene los identificadores de turno, que dan acceso.

Para restaurar, usa un volumen nuevo. Así el anterior queda intacto y no se mezclan auxiliares viejos.

```
docker run --rm -v urgencia-sol1-restaurado:/data -v "${PWD}/respaldo:/respaldo:ro" urgencia-sol1 cp /respaldo/urgencia.sqlite /respaldo/camas.sqlite /data/
docker stop urgencia-sol1
docker rm urgencia-sol1
```

Después repite el `docker run` de arriba con `-v urgencia-sol1-restaurado:/data`.

**Cambio de versión del diario.** La versión 2 agrega las órdenes hechas en el tablero. Un diario de la versión 1 se abre con todo lo suyo y queda marcado como 2 en ese momento. Un servicio anterior ya no lo abre: volver atrás exige el respaldo hecho antes de actualizar.

## Reinicio

`docker restart urgencia-sol1`, o `stop`, `rm` y `run` con el mismo volumen para cambiar de versión. Los turnos, la bitácora y las solicitudes de box se conservan, también si el proceso muere sin aviso.

- Al volver, un reloj a ritmo real recupera los minutos que pasaron. Los demás parten en pausa.
- Las rondas cortadas se repiten con la misma clave. Las pantallas se reconectan solas.
- Código de salida: 0 es un cierre ordenado; 1, un error al partir o al cerrar, explicado en `docker logs`; 143, detenido antes de terminar de partir; 137, terminado a la fuerza.

## Si el sistema de camas cae

No reinicies el servicio: la cola y las alertas siguen, y las solicitudes se repiten solas. `GET /api/salud` sigue en 200, porque solo mira este servicio.

| Dónde mirar | Qué dice |
|---|---|
| `sistema_camas` en `GET /api/turnos/:t/tablero` | `con_fallas` desde la primera falla, `caido` desde la decimoquinta seguida, y la hora del último éxito |
| `camas` en `GET /api/turnos/:t/metricas` | `pendientes`, `pendiente_mas_antiguo_min` e `intentos_por_resultado` |
| Tablero | Quién está pendiente de box, para gestionarlo por otra vía |

Al volver, `estado` pasa a `disponible` y `pendientes` baja según el orden de la cola. Lo que sí necesita a una persona:

- `requiere_revision`: el sistema rechazó la solicitud. Revisa la causa y vuelve a pedir box.
- `box_sin_uso`: libera el box en el sistema de camas y confirma el cierre en el tablero.

En la demostración el sistema de camas es simulado y vive dentro del servicio. Se hace caer con «Simular una caída» en el tablero o con `PUT /api/turnos/:t/simulador`.

## Qué exige un despliegue

- **Una sola instancia.** Dos procesos sobre los mismos archivos se pisarían: el estado vive en memoria. Para actualizar, detén la anterior antes de partir la nueva.
- **Disco persistente y local** en `/data`. SQLite en modo WAL no funciona sobre carpetas de red.
- **Intermediario con HTTPS**: quien tiene el identificador del turno, que viaja en la dirección, tiene acceso. Que tampoco guarde esas direcciones en sus registros.
- **Que no acumule `GET /api/turnos/:t/stream`** y tolere más de 15 segundos sin datos. El servicio envía `X-Accel-Buffering: no`, que nginx respeta; en otros hay que desactivarlo a mano.
- **`URGENCIA_TRUST_PROXY=1`**, con el puerto accesible solo desde el intermediario. Sin ella, todos comparten los topes de un mismo origen. El servicio usa el último valor de `X-Forwarded-For`: el intermediario debe agregar ahí la dirección del cliente y ser el único salto que lo hace.
