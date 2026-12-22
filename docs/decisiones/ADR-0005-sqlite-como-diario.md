# ADR-0005. SQLite de Node como diario

Estado: aceptada

## Contexto

Hace falta sobrevivir a un reinicio, con recepción, bitácora y asignación guardadas juntas. El volumen es bajo: unos 300 eventos por turno.

## Decisión

Un archivo SQLite con `node:sqlite`, en modo WAL y con `synchronous=FULL`. Tablas estrictas; disparadores que rechazan modificar recepciones y bitácora. La memoria se rehace desde el diario al partir.

Todo cambio es síncrono: calcular, guardar y publicar sin ceder el control. Como hay un solo proceso, dos solicitudes no se intercalan y no hacen falta bloqueos.

## Alternativas

- **PostgreSQL.** Correcto con varias instancias, pero agrega un servicio que operar.
- **better-sqlite3.** Maduro, pero compila o descarga un binario al instalarse.
- **Archivo JSON Lines.** Sin transacciones ni consultas.

## Consecuencias

- `node:sqlite` es experimental y Node lo avisa al partir. Se fija la versión de Node, y solo `src/persistence` y el simulador lo usan.
- Una sola instancia por archivo. Para crecer habría que cambiar el adaptador `Store` y bloquear por turno.
- Guardar detiene el servicio un momento, y con `FULL` cada transacción espera al disco. Por eso cada paso del reloj, de 250 ms, guarda a lo más una vez, y solo si cambió el minuto: 100 turnos en marcha son como máximo 400 transacciones por segundo. Si la medición de la fase 3 no lo resiste, se baja el tope de turnos.
- Por lo mismo, un lote se guarda en grupos de hasta 50 líneas o 50 ms, una transacción por grupo, y entre grupos se atiende a los demás.
- `synchronous=NORMAL` es mucho más rápido, pero un corte de energía podría perder un evento ya confirmado. Se descarta.
- El simulador tiene su propio archivo, porque representa a otro sistema.
