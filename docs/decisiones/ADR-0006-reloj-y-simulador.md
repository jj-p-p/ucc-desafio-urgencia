# ADR-0006. Reloj por turno y sistema de camas por HTTP

Estado: aceptada

## Contexto

Los datos son de un día fijo. Hay que poder reproducirlo rápido, detenerlo a las 11:05 y provocar fallas a voluntad. En uso real, en cambio, las esperas deben correr aunque no llegue ningún evento. Ambos usos deben pasar por el mismo camino.

## Decisión

**Reloj del turno.** Cada turno tiene su hora clínica, entre su inicio y 24 horas después. Nunca retrocede. Al avanzar entrega, en orden, los eventos de la jornada que correspondan, por el mismo camino que los externos. En pausa no pasa el tiempo.

| Ritmo | Uso | Sin pantallas |
|---|---|---|
| `real`: un minuto por minuto | Turnos con eventos externos; parten así | Sigue |
| 1, 5 o 15 minutos por segundo | Reproducir la jornada | Se pausa a los 5 minutos |

A ritmo `real` se guarda desde cuándo corre. Tras un reinicio se recuperan los minutos que pasaron y se registran los tiempos excedidos y escalamientos de ese lapso con su hora de cruce.

**Qué eventos adelantan el reloj.** Solo los aceptados. Como no retrocede, primero se resuelve si el evento es un duplicado o un rechazo contra lo recibido hasta ese momento; en ambos casos se registra y el reloj, la jornada y los escalamientos quedan igual. Si se acepta y es posterior, se entrega antes lo pendiente de la jornada hasta esa hora. Si un rechazado con hora futura se acepta después, el reloj avanza hasta él en ese momento.

**Simulador aparte.** Es un servidor HTTP propio, que parte junto al servicio o solo (`pnpm simulator`). El conector siempre lo usa por HTTP. Cada turno tiene un espacio independiente en `/espacios/{id}`; la raíz cumple el contrato tal como está escrito.

**Semilla.** Demora y falla de un intento dependen solo de semilla, clave y número de intento. Así la secuencia se repite aunque haya solicitudes en paralelo.

**Escala de tiempo.** Un único factor divide las demoras del simulador y también el límite y las pausas del conector. Dividir solo las demoras dejaría un máximo de 0,6 segundos y nunca habría tiempo agotado.

## Consecuencias

- El ritmo `real` cuenta minutos desde el inicio indicado; no lee la hora del hospital. Si el inicio se indicó mal, el desfase se mantiene hasta que un evento adelante el reloj.
- Un evento de la jornada entregado durante el avance puede contradecir al externo que lo provocó. El recibo lo informa como rechazado y el reloj conserva el avance.
- Al reproducir rápido, los segundos del sistema de camas equivalen a minutos clínicos. El tablero lo dice.
- Una caída afecta también a `GET /estado`.
- Provocar una caída es un control de la demostración, fuera del contrato del sistema de camas.
