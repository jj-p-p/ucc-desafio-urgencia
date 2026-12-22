# ADR-0002. Cuándo se evalúan los tiempos y la saturación

Estado: aceptada

## Contexto

Estas reglas dependen del paso del tiempo, pero los ejemplos oficiales las tratan distinto. El motivo de PAC-104 a las 11:05 dice 245 minutos, aunque cumplió la condición a las 11:01. Las 11 alertas de saturación solo se reproducen si se evalúan al procesar eventos.

## Decisión

**Escalamiento: se deduce, no se guarda como estado.** Una persona en C3, C4 o C5 está escalada si su espera supera el doble del objetivo de su categoría de triage.

- La cola calcula el motivo con la espera a la hora consultada: 245.
- La bitácora anota la hora exacta del cruce, con 241, y la hora en que el servicio lo registró.
- Se anota al avanzar el reloj del turno o al procesar un evento, nunca al consultar.

**Tiempo excedido: igual que el escalamiento.** Una sola vez por triage, en el primer minuto con espera mayor que el objetivo: 11 en C2, 1 en C1. Genera una alerta de nivel 1 en C1 y de nivel 2 en las demás, vigente mientras la persona siga en la cola. También rige en C1 y C2, que no escalan.

**Saturación: se evalúa después de cada evento único**, también si se rechaza, salvo que esté fuera de la ventana del turno. Se cuenta a quienes esperan con categoría vigente C3. Con 5 o más, y si no hubo una alerta en los 60 minutos previos, se emite. El reloj y las consultas no emiten.

**Calcular no es avisar.** Un evento atrasado puede cambiar las horas de saturación calculadas. Si el turno ya dio un aviso en los últimos 60 minutos de su reloj, la hora nueva se anota como `saturacion_sin_aviso` y no se avisa otra vez. El aviso sigue vigente mientras se supere el umbral.

## Alternativas

- **Evaluar todo cada minuto.** Cambia varias alertas y congela el motivo en 241: no cumple los ejemplos.
- **Escalar solo al consultar la cola.** Da una alerta a las 10:00 en vez de las 10:06.

## Consecuencias

- Escalar una sola vez queda garantizado por construcción.
- La cola se puede consultar a cualquier hora pasada sin efectos.
- Con la jornada oficial en orden, las horas calculadas y los avisos son los mismos 11. Si un evento llega atrasado, puede haber menos avisos que horas, nunca dos en una hora.
- Sin eventos, una alerta de saturación se atrasa. El tablero muestra siempre el conteo actual contra el umbral.
