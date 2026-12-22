# ADR-0001. Estado calculado desde los eventos, por hora clínica

Estado: aceptada

## Contexto

Los eventos pueden llegar repetidos o atrasados. Si se aplican en orden de llegada, un triage que se adelanta a su llegada se pierde, y con él todo lo que sigue de esa persona.

## Decisión

El estado es una función pura del **conjunto** de eventos recibidos. Se ordenan por hora clínica, luego por etapa (llegada, triage, inicio, cierre) y luego por `event_id`, y se aplican uno a uno. Un evento de un minuto posterior a todos los demás se agrega en un paso; con cualquier otro se rehace el cálculo.

**Reintentos dentro de un minuto.** La hora no distingue qué ocurrió primero dentro de un minuto, así que un alta y una nueva llegada deben valer ambas aunque la llegada se ordene antes. Tras la primera pasada se vuelve a intentar solo lo rechazado de quienes acaban de salir, un evento por persona y etapa en cada vuelta: nadie más puede avanzar. Cada evento se intenta como máximo dos veces (`src/domain/minute.ts`).

**Cuenta de saturación.** Se lleva al paso, sin recorrer la cola. Cuando alguien entra ya se sabe en qué minuto escalará: ese cambio queda anotado y se suma al llegar la hora; si sale antes, se anula. El umbral se revisa una vez por evento y otra si un rechazado se acepta al reintentarlo (`src/domain/saturation.ts`).

Cada resultado se expresa como un hecho con una clave estable: transición, rechazo, tiempo excedido, escalamiento o saturación. La clave usa el `event_id` que lo origina, o el minuto si es de saturación. Nunca usa el número de episodio, que cambia si llega atrasada una visita anterior. La aplicación compara los hechos con los ya registrados: agrega los nuevos y anota una corrección para los que dejaron de valer.

**Por aclarar.** Un evento rechazado puede significar que alguien espera sin que la cola lo muestre bien. De la misma proyección sale una lista con esas personas:

| Causa | Cuándo |
|---|---|
| Falta la llegada | Triage rechazado de alguien sin episodio abierto. También una llegada **y** su triage rechazados durante una atención que ya se cerró |
| Falta el cierre | Llegada rechazada de alguien que figura en atención |
| Triage más urgente | Está en la cola, pero desde su llegada se rechazó un triage de categoría más urgente |
| Fuera de ventana | Llegada o triage con una hora imposible, de alguien sin episodios o posterior a su último cierre |

Se avisa con nivel 1 si hay un triage C1 o C2 y con nivel 2 si no. La persona sale de la lista cuando llega el evento que falta o un inicio de atención, aunque ese inicio también se rechace: dice que ya la atienden.

Una llegada **sola** durante la atención deja de mostrarse al cerrarse esa atención, porque puede ser un registro repetido. Si la persona de verdad volvió, su triage la muestra de nuevo. Llegada y triage juntos son dos señales de otra visita y no se esconden, aunque el alta anterior se haya registrado tarde.

## Alternativas

- **Aplicar en orden de llegada.** Más simple, pero el resultado depende de la red.
- **Esperar unos minutos antes de procesar.** Atrasa toda la cola y no cubre atrasos mayores.
- **Repetir todos los rechazados en cada vuelta y contar la cola en cada evento.** Fue la primera versión y es más corta, pero cada evento recorre a todos los que esperan. Con 1.000 personas en la cola, rehacer 2.000 eventos tomaba 26 ms en vez de 0,6, y recibirlos de a uno, 9,4 s en vez de 0,3.
- **Rechazar todo lo atrasado.** Pierde información real de una persona.
- **Cerrar solo la visita anterior cuando llega una nueva.** Evitaría la lista en ese caso, pero inventa un alta que nadie informó y acepta un evento fuera de orden.

## Consecuencias

- El resultado oficial no depende del orden de recepción. Se comprueba barajando la jornada.
- Si después llega lo que faltaba, un evento rechazado se acepta sin que haya que reenviarlo.
- Agregar un evento nunca devuelve a alguien a una etapa anterior: cada evento avanza una etapa o no hace nada.
- Sí puede dejar rechazado un evento que ya se había aceptado. Ejemplo: alguien espera con llegada 10:00 y triage C2 10:05, y llegan atrasados la llegada, el triage y el inicio de una visita de las 07:00. Mientras no llegue el alta de esa visita, figura en atención. Por eso la respuesta informa los `invalidados` y la persona pasa a «Por aclarar» con aviso de nivel 1.
- Una alerta ya emitida puede quedar corregida. No se borra.
- Un evento fuera de la ventana del turno se registra como rechazado y no participa en ningún cálculo.
- Rehacer la proyección cuesta en proporción a los eventos del turno, con un tope de 2.000. Con el turno lleno, la mediana fue de 0,5 a 1,2 ms según el caso, incluidas 1.000 personas esperando y 300 visitas en un minuto (i5-14600KF, `node test/domain/measure.ts`). Por eso no se guardan instantáneas intermedias.
- Con el mismo `event_id` y distinto contenido gana el primero recibido. Para la proyección, es el único caso en que importa el orden de llegada.
