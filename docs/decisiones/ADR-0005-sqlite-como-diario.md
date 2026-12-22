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

- `node:sqlite` es experimental. `src/main.ts` oculta solo ese aviso de Node. Se fija la versión de Node, y solo `src/persistence` y el simulador lo usan.
- Una sola instancia por archivo. Lo hace cumplir un archivo vecino terminado en `-lock`, que el sistema operativo suelta si el proceso muere: un segundo servicio no parte y no altera el diario. Para crecer habría que cambiar el adaptador `Store` y bloquear por turno.
- Guardar detiene el servicio un momento, y con `FULL` cada transacción espera al disco. Por eso cada paso del reloj, de 250 ms, guarda a lo más una vez, y solo si cambió el minuto: 100 turnos en marcha son como máximo 400 transacciones por segundo.
- Medido con el equipo casi libre (i5-14600KF, `node test/acceptance/measure.ts`): 472 eventos por segundo con 1 cliente y 589 con 16, uno por transacción. El margen sobre 400 es estrecho y depende del disco y de qué más ocupe el equipo: otra corrida, con él ocupado, dio 259 y 439. Si no alcanza, el reloj se atrasa y luego recupera los minutos; no se pierden datos. En un equipo más lento hay que medir y bajar `maxTurns`.
- Por lo mismo, un lote se guarda en grupos de hasta 50 líneas o 50 ms, una transacción por grupo, y entre grupos se atiende a los demás. Un lote de 2.000 eventos tomó 1,9 s.
- `synchronous=NORMAL` es mucho más rápido, pero un corte de energía podría perder un evento ya confirmado. Se descarta.
- El simulador tiene su propio archivo, porque representa a otro sistema.
