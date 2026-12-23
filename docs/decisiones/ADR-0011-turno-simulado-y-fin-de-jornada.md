# ADR-0011. Turno simulado y fin de la jornada de ejemplo

Estado: aceptada

## Contexto

La jornada de ejemplo trae 103 llegadas y 57 inicios de atención. Después de las 18:37 no hay más eventos: el reloj seguía corriendo y las esperas de 46 personas crecían sin fin. Además, no servía para probar una atención completa, porque nadie sale por sí solo.

## Decisión

1. **La jornada se detiene en su último evento.** Al reproducir, a cualquier ritmo y también tras un reinicio, el reloj llega a las 18:37 y queda en pausa. Quien quiera seguir vuelve a reproducir o avanza a una hora. Los datos y los resultados oficiales no cambian.
2. **Un turno simulado es otro tipo de turno,** fijado al crearlo. La simulación representa al hospital: entrega las llegadas y los triages de la jornada, cierra cada atención según una duración y, solo si se eligió «La simulación decide», pasa a las personas a un box. En los demás turnos no se llama.
3. **La simulación no es una función del producto.** No cambia categorías ni el orden, no pide box, no llama, no anula ni aclara. Todo lo que hace entra como un evento, con el prefijo `SIM-`, y el tablero lo rotula como simulado.
4. **Es una función pura del estado y del minuto,** con semilla. Se evalúa en cada minuto que cruza el reloj, después de los eventos de la jornada de ese minuto. La misma semilla da los mismos hechos de golpe, minuto a minuto o tras un reinicio.
5. **El reloj avanza por un solo camino.** También cuando un evento externo con hora posterior lo mueve: si no, la simulación se saltaría esos minutos.
6. **Se detiene sola cuando nadie decide.** Con «Tú decides», tras 60 minutos sin pasos, con un box disponible y alguien en la cola. Avanzar a una hora no se detiene: lo pidió una persona.
7. **Cerca del tope de registros deja de traer personas,** pero quienes están siguen pasando y saliendo ([ADR-0007](ADR-0007-aislamiento-y-limites.md)). Si aun así un paso o una salida no cabe, el reloj se queda en ese minuto y lo dice: seguir de largo dejaría a esa persona donde está, sin que se note.
8. **Con el sistema de camas caído, la simulación solo pasa a C1, C2 y a quien ya tenía su box.** Es una regla suya, no de R6: una persona puede pasar a cualquiera a mano.

## Alternativas

- **Agregar salidas a la jornada oficial.** Cambiaría los datos de entrada.
- **Que la simulación pida box por el conector.** Las respuestas usan tiempo real: el resultado no se repetiría y, al avanzar de golpe, nadie pasaría.
- **Avanzar la simulación con un temporizador propio.** Dependería del ritmo y de los reinicios.

## Consecuencias

- Las duraciones de atención, limpieza y traslado son supuestos de la demostración, sin fuente clínica ([supuestos](../supuestos.md)).
- Si alguien pide box en un turno simulado, el resultado ya no se repite: la respuesta depende del tiempo real.
- Un evento externo enviado a un turno simulado se acepta, y la respuesta lo advierte con `turno_simulado`.
