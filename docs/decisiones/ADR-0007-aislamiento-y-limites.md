# ADR-0007. Turnos aislados y límites de la demostración

Estado: aceptada

## Contexto

En una demostración abierta, varias personas la usan a la vez y sin cuenta. Nadie debe alterar lo que ve otra ni agotar el servicio.

## Decisión

Cada visita crea un **turno** con identificador aleatorio de al menos 128 bits. Todo cuelga de él: eventos, reloj, bitácora, asignaciones y espacio del simulador. Tener el identificador es tener acceso. No se usan cookies. Cada pestaña recuerda su turno y vuelve a él al recargar; una pestaña nueva parte con el último abierto en ese navegador.

Los topes están en `src/application/limits.ts`:

| Tope | Valor |
|---|---|
| Turnos a la vez | 100 |
| Sin uso | Se elimina a los 120 minutos; a las 24 horas si queda una solicitud de box sin resolver o si un turno en vivo tiene a alguien |
| Extensiones a mano | 100 por turno, de 12 horas |
| Eventos por turno | 2.000 únicos y 6.000 recepciones |
| Pantallas conectadas | 10 por turno, 200 en total |
| Cliente que no lee su respuesta | Se desconecta a los 15 segundos |
| Lote de eventos | Grupos de 50 líneas o 50 ms; entre grupos se atiende a los demás |
| Rondas al sistema de camas a la vez | 8 por turno, 16 si quien lo pide es C1; 100 en total |
| Turnos nuevos por origen | 60 por hora |
| Solicitudes por origen | 600 por minuto |
| Cuerpo | 16 KiB; lote de 512 KiB y 6.000 líneas |
| Reloj sin pantallas conectadas | Se pausa a los 5 minutos, salvo a ritmo `real` |

Al llegar a un tope que se libera solo se responde 429 o 503 con `Retry-After`. El de eventos por turno no se libera: responde 403 `limite_del_turno`, sin `Retry-After`. Un lote se detiene en la primera línea que no cabe y la respuesta dice cuál.

**Siempre hay lugar para quienes ya están.** De cada tope se reserva lo que puede necesitar cada persona hasta salir: 7 registros si espera triage (triage, paso, salida y empeorar de C5 a C1), el paso, la salida y lo que le falte por empeorar si está en la cola, y 1 si está en atención. Otros 100 quedan para correcciones, repetidos y rechazados. Cuando no cabe otra persona completa se dejan de aceptar llegadas (237 si nadie sale), y quienes ya están siguen con normalidad. Lo que necesitaría el lugar de otros, como anular el paso de alguien con el margen gastado, se rechaza sin cambiar nada. `turno.registros` dice en qué estado está cada turno y avisa con 400 registros libres.

**Qué es usar un turno.** Una pantalla conectada lo mantiene vivo mientras siga conectada, aunque no pida nada más; en ese caso `expira_en` es null. Sin pantallas, el plazo cuenta desde la última solicitud válida al turno o desde que se fue la última pantalla, lo que haya sido después. El avance del reloj no cuenta como uso. El tiempo con el servicio detenido tampoco corre: al partir, el plazo empieza de nuevo. Nunca se elimina un turno en uso para hacer lugar.

**Con los 100 cupos ocupados**, el plazo de 24 horas deja de valer. Al crear otro turno sale el que lleva más tiempo sin uso, entre los que pasaron 120 minutos y no tienen pantallas. Si no hay ninguno, se responde 503.

## Consecuencias

- El tope de turnos se midió con `node test/acceptance/measure.ts` y el equipo casi libre: 100 turnos a 15 minutos por segundo, con una pantalla en cada uno, dieron 32 ms de p95 en `GET /tablero` y 66 ms de atraso máximo del ciclo de eventos. Con el equipo ocupado, otra corrida dio 260 y 867 ms.
- Los demás topes son estimaciones. Falta medir 200 pantallas a la vez y otros equipos.
- El plazo de 24 horas evita perder una solicitud en una caída larga, o la cola de un turno en vivo sin conexión. Solo, dejaría que una dirección llenara los 100 cupos en menos de 2 horas y los retuviera un día: por eso cede cuando faltan. El costo es que, con el servicio lleno, un turno real sin conexión por más de 2 horas puede eliminarse. El tope de turnos sale del costo de guardar ([ADR-0005](ADR-0005-sqlite-como-diario.md)).
- El identificador va en las rutas del API y, para compartir un turno, en `#turno=`, que el tablero quita de la dirección al abrir. Por eso no se escribe en los registros y la página no envía su dirección a otros sitios.
- El origen se toma de la conexión. Solo si se configura un intermediario de confianza se usa `X-Forwarded-For`, que debe traer la dirección sin puerto.
- En IPv6, el origen es el bloque /64: quien lo tiene puede usar cualquiera de sus direcciones. Una IPv4 escrita dentro de una IPv6 cuenta como IPv4.
- La pantalla número 11 de un turno queda «Sin conexión» y se actualiza cada unos 15 segundos.
- Personas detrás de una misma red comparten los topes por origen. Con 20 turnos nuevos por hora, una sala que probaba la aplicación junta se quedaba sin poder abrir otro: por eso son 60, y la respuesta dice en cuántos minutos se puede intentar.
- En un uso real, un turno no expiraría y habría cuentas con permisos.
