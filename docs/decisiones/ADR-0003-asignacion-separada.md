# ADR-0003. La asignación de box es una máquina aparte

Estado: aceptada

## Contexto

El sistema de camas demora hasta 6 segundos, falla 1 de cada 5 veces y se espera 3 como máximo. Con demoras uniformes, una ronda de 3 intentos falla el 21,6 % de las veces aunque todo esté sano, y en el 96,3 % de esos casos el box ya quedó asignado al otro lado (cálculo en [supuestos](../supuestos.md)).

## Decisión

1. **La cola no depende de la asignación.** Solo `inicio_atencion` saca a alguien de la cola.
2. **Guardar antes de enviar.** Clave e intento quedan en disco antes de cada solicitud.
3. **Una clave por espera**: fecha, paciente y `event_id` de la llegada. Se fija al pedir box por primera vez y no cambia entre intentos, rondas ni reinicios. Repetirla devuelve el mismo box, aunque ahora lo use otra persona: el tablero dice quién está y el box se elige a mano.
4. **«Pendiente de box» es resultado desconocido.** Se resuelve repitiendo con la misma clave.
5. **Un solo proceso de fondo por turno, por vueltas.** Lo que pide una persona parte enseguida; el proceso de fondo se ocupa de lo que quedó pendiente. Toma a la primera persona pendiente según la cola actual que no haya probado en esta vuelta y hace una ronda. Si falla, espera 15 segundos y sigue con la próxima. La vuelta empieza de nuevo con cada éxito o cuando ya probó con todas. Así se respeta la prioridad y una solicitud que siempre falla no detiene a las demás.
6. **La atención manda.** Si empieza con la solicitud abierta, no se envía nada más: repetir podría crear un box nuevo. Pasados 10 segundos del último envío se consulta `GET /estado`. Si quedó reservado un box distinto del usado, se anota en la bitácora y la solicitud se cierra sola: nadie tiene que revisarlo. Si la consulta falla, se repite en el mismo proceso de fondo, al final de cada vuelta, hasta tener respuesta.
7. **Caída general** tras 15 fallas seguidas. Se cierra con el primer éxito y no detiene los intentos.
   Con el **turno terminado** no parte ninguna ronda, ni a mano ni de fondo: la que está en vuelo termina y las pendientes esperan a que alguien extienda el turno. Quien ya pasó sin box confirmado sí se consulta, porque no reserva nada.
8. **Respuestas inválidas insistentes.** Tras 3 rondas seguidas de una clave que solo dieron respuestas inválidas, pasa a `requiere_revision`.
9. **Eventos atrasados.** La asignación guarda la llegada con que se pidió. Si esa llegada queda rechazada, pertenece al episodio que estaba abierto a esa hora. Un nuevo pedido para ese episodio devuelve la misma asignación. Solo la cierra una atención que empiece a la hora de esa llegada o después: el inicio de una visita anterior no cuenta. Si la persona queda «Por aclarar», su solicitud sigue abierta y se prueba después de las de la cola. Además:
   - Si esa llegada quedó dentro de una visita anterior ya en atención, la solicitud sigue en la visita siguiente, con la misma clave: es la misma espera, y otra clave reservaría un segundo box.
   - Un inicio de atención rechazado, posterior al triage, también la cierra: dice que a la persona ya la atienden.
   - Si un evento atrasado deja sin efecto el inicio que la cerró, pedir box la retoma con la misma clave.

## Alternativas

- **Cortacircuitos.** Con el sistema sano, 5 fallas seguidas tienen un 7,8 % de probabilidad (0,6⁵): se abriría sin motivo.
- **Un temporizador por persona.** En una caída larga las llamadas crecen con cada persona pendiente, y al volver resuelve primero a quien le toque el temporizador, no a quien sigue.
- **Reintentar siempre a la primera de la cola.** Respeta mejor la prioridad, pero una sola solicitud mala bloquea a todas.
- **Número de episodio en la clave.** Es más corto, pero cambia si llega atrasada una visita anterior y se reservaría un segundo box.
- **Abandonar tras los 2 reintentos.** Obliga a una persona a insistir a mano en 1 de cada 5 solicitudes.

## Consecuencias

- Los 2 reintentos del enunciado son por ronda; el total no tiene tope mientras la persona siga esperando.
- Tras una caída, la primera en resolverse puede no ser la primera de la cola; desde ahí se vuelve al orden.
- El box del evento manda sobre el asignado. La diferencia queda en la bitácora y en las métricas (`boxes_sin_uso`), sin aviso. El contrato no permite liberar un box: un sistema de camas real tendría que saber por su cuenta que la persona pasó a otro.
- Si el sistema de camas olvida sus claves al reiniciarse, el contrato no permite evitar un segundo box.
- Un evento atrasado puede cambiar el box usado después de cerrar la asignación. Queda en la bitácora; la asignación no se reabre sola.
