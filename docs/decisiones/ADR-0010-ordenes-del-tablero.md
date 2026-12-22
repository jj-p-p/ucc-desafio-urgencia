# ADR-0010. Órdenes desde el tablero

Estado: aceptada

## Contexto

Hasta ahora el tablero solo podía pedir box. Para registrar que alguien pasó, salió o llegó había que escribir un evento con su código y su hora, y un error no tenía arreglo: había que inventar un alta, una llegada y un triage, con lo que la persona perdía su lugar y su espera.

## Decisión

1. **Una orden es algo que una persona dice en el tablero:** llegada, triage, paso a box, salida, anular, aclarar, confirmar que sigue en su box y extender. `POST /eventos` queda para otros sistemas y para cargar archivos. Los dos caminos terminan en el mismo motor, con las mismas reglas.
2. **El servicio pone el código y la hora.** El código es `tablero-` y un identificador al azar; la hora, la del turno. Si la pusiera la pantalla, llegaría atrasada, y un código fijo haría chocar a dos pantallas. `hora` se indica solo para algo que ya ocurrió, y nunca es posterior al reloj.
3. **El origen se deduce del código.** `tablero-` y `SIM-` están reservados: `POST /eventos` los rechaza, sin distinguir mayúsculas. No se guarda otro dato.
4. **Todo o nada.** Una orden ocurre en una transacción. Si el motor no acepta el evento, o si dejaría sin efecto otro registro, no se guarda nada.
5. **Repetir es seguro.** Si lo pedido ya es lo que hay, responde 200 y no registra nada. Dar salida a quien ya salió también es 200, sin importar quién la registró ni de qué tipo: la respuesta dice cómo salió. Así se puede reenviar tras un corte de red.
6. **`visita` protege de la pantalla atrasada.** Es una marca opaca, con la llegada vigente y cuántas anulaciones lleva la persona. Si la marca es anterior a una anulación, la orden da 409 y dice dónde está la persona.
7. **Se anula el último paso de la visita, y solo si se registró en el tablero.** Lo anulado queda fuera del cálculo: la cola se vuelve a deducir y la persona recupera su lugar, su espera, sus escalamientos y su box, sin repetir avisos. No hay límite de tiempo.
8. **Corregir es anular y registrar en una transacción,** con la hora original. Ninguna pantalla ve a la persona de vuelta en la cola entre medio.
9. **«Empeoró» no cambia el lugar.** R1 fija el primer triage de cada visita. El nuevo queda «Por aclarar», con su hora.
10. **Las órdenes que no son eventos se guardan junto a las recepciones,** en el mismo diario de solo agregar. No hay tablas nuevas. La versión del diario pasa a 2 para que un servicio anterior no abra uno con órdenes que no entiende.
11. **Con el turno terminado solo se completa lo que ya ocurrió** y se corrige lo ya escrito. Lo demás da 409. Extender mueve el fin 12 horas y no cambia nada más; lo rechazado por ser posterior al fin de entonces sigue rechazado.
12. **Siempre hay lugar para quienes ya están.** Cerca del tope de registros dejan de aceptarse llegadas, no pasos ni salidas.
13. **Un box, una persona.** Un paso a un box donde alguien sigue en atención da 409 y dice quién está y desde cuándo. Se revisa dentro de la transacción, así que dos pantallas a la vez no dejan a dos personas en el mismo box. También vale al corregir. La única excepción es una persona con triage C1 y `compartir: true`: no puede quedar esperando un box.
14. **«Sigue aquí» es una orden, no un evento.** Se guarda con su hora y la visita. Corregir el box la conserva; anular el paso la deja sin efecto. Cuánto lleva alguien en su box se deduce al leer, así que vale lo mismo en todas las pantallas y tras reiniciar.

## Alternativas

- **Retener el envío unos segundos en vez de anular.** Si se cierra la pantalla, la orden se pierde.
- **Solo confirmar antes de enviar.** Baja los errores, pero no arregla el que ocurre.
- **Borrar el evento.** El diario es de solo agregar: lo que pasó, y quién lo dejó sin efecto, debe quedar a la vista.
- **Una tabla de acciones.** Repetiría el orden, el borrado con el turno y el tope que las recepciones ya tienen.
- **Un código de pedido enviado por la pantalla.** Evita repetir la misma orden, pero no que dos pantallas pasen a la misma persona.

## Consecuencias

- R1 decía que nadie vuelve a una etapa anterior. Sigue siendo así para los eventos; anular es la única excepción.
- Si la salida la informó otro sistema después de anular el paso, la persona queda «Por aclarar».
- Aun así puede haber dos personas en un box: lo que informa otro sistema se acepta siempre (41 de los 56 inicios válidos de la jornada van a un box donde alguien no tiene salida registrada), y deshacer una salida o un paso devuelve a la persona a su box. El tablero lo muestra para revisarlo.
- No se puede registrar con hora pasada que alguien estuvo en un box que hoy usa otra persona. Primero sale quien está, o lo informa el otro sistema.
- No se sabe quién dio cada orden, porque no hay cuentas.
- Repetir una llegada después de que otra pantalla la anuló crea una llegada nueva. Se ve y se puede anular.
