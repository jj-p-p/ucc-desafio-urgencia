# Defensa técnica

Respuestas a preguntas de diseño previsibles. Cada afirmación remite al código, a una prueba o a un documento del repositorio. Lo que no está medido se dice como tal.

## 1. Qué pasa si el sistema de camas queda caído dos horas en un turno de noche

**Respuesta corta.** La cola, los escalamientos y las alertas de tiempo siguen igual, porque no dependen del sistema de camas. Cada pedido de box queda como «pendiente de box» con una clave fija y se repite en segundo plano. Al volver el sistema, las pendientes se resuelven por prioridad de la cola y sin duplicar boxes. Mientras tanto, la jefatura puede elegir el box a mano. La recuperación con demoras reales no se midió.

### Qué sigue funcionando

- **La cola.** Se calcula desde los eventos del turno. Un box asignado, pendiente o rechazado no cambia el orden ([docs/vision-y-arquitectura.md](vision-y-arquitectura.md), sección «Nadie se pierde»). Solo `inicio_atencion` saca a alguien de la cola ([docs/supuestos.md](supuestos.md), «¿Tener box saca de la cola?»).
- **Escalamientos.** Se deducen de la espera y no llaman al sistema de camas ([ADR-0002](decisiones/ADR-0002-escalamiento-y-saturacion.md)).
- **Alertas de tiempo excedido.** La prueba de dos horas comprueba que hay al menos cuatro avisos de tiempo excedido durante la caída, sin distinguir categoría (`test/application/assignments.test.ts`, «dos horas sin sistema de camas»).
- **Alerta de saturación.** Depende de los eventos que se reciben, de cualquier tipo, no de las camas. Su límite de cuándo se evalúa está en la pregunta 3.
- **Registro de eventos.** La bitácora y el reloj se guardan igual. La caída y la vuelta quedan anotadas en la bitácora.

### Qué pasa con cada pedido de box

- **Clave.** Cada espera tiene una clave fija formada por fecha, paciente y `event_id` de la llegada, por ejemplo `2026-12-16:PAC-204:EV-0004` ([docs/supuestos.md](supuestos.md), «Sistema de camas»). La clave se guarda antes de enviar la solicitud ([ADR-0003](decisiones/ADR-0003-asignacion-separada.md), punto 2). No cambia entre intentos, rondas ni reinicios.
- **Intentos.** Una ronda tiene hasta 3 intentos con la misma clave. Cada intento tiene un límite de 3 segundos, incluida la lectura del cuerpo. Entre intentos hay una pausa de 250 y 500 ms, con hasta un 50 % de variación al azar (`src/beds/types.ts`, `BED_POLICY`).
- **Qué se reintenta.** Se reintentan los tiempos agotados, las conexiones cortadas, los códigos 408, 429 y 5xx. Otros 4xx y las redirecciones no se repiten: pasan a un rechazo definitivo (`src/beds/types.ts`, `AttemptOutcome`).
- **Respuestas inválidas.** Tras 3 rondas seguidas con respuestas inválidas, la solicitud pasa a `requiere_revision` y ya no se repite sola (`src/application/limits.ts`, `invalidRoundsToReview`).
- **Segundo plano.** Hay un solo proceso por turno. Toma la primera persona pendiente según la cola actual que no haya probado en esa vuelta. Si la ronda falla, espera 15 segundos antes de la siguiente. Si responde, la vuelta empieza de nuevo sin pausa (`src/application/bed-desk.ts`, `settle` y `arm`). La pausa se escala con `URGENCIA_BED_TIME_SCALE` ([docs/operacion.md](operacion.md)).
- **Límite de carga.** Como máximo 8 rondas en curso por turno, 16 si la persona es C1, y 100 en todo el servicio (`src/application/limits.ts`). Una solicitud que siempre falla no detiene a las demás, porque la vuelta sigue con la siguiente.
- **Consultas de estado.** Si la atención empieza con la solicitud sin resolver, no se envía nada más: se consulta `GET /estado` 10 segundos después del último envío, para saber si quedó un box reservado (`src/application/bed-desk.ts`, `reservationCheckMs`). Las que siguen pendientes no se consultan: se repiten con la misma clave. Si la consulta también falla, se repite en el mismo proceso de fondo.

### Cuándo y cómo se alerta

| Momento | Qué ve la jefatura |
|---|---|
| Primer intento fallido | `sistema_camas.estado` pasa a `con_fallas`. No hay alerta (`docs/operacion.md`, «Si el sistema de camas cae»). |
| Una ronda agotada sin respuesta útil | La persona queda «pendiente de box», con aviso de nivel 1. Sigue en la cola (`test/application/assignments.test.ts`, «sin respuesta útil queda pendiente, con aviso de nivel 1 y en la cola»). |
| 15 intentos fallidos seguidos | Alerta `sistema_camas_caido` de nivel 1 y estado `caido`. El conteo se guarda, así que sobrevive a un reinicio (`src/application/assignments.ts`, `recordBedFailure`, y `src/application/alerts.ts`). |
| Primer éxito | La alerta de caída se cierra y la bitácora anota «volvió a responder». |

Con tres intentos por ronda, las 15 fallas seguidas equivalen a cinco rondas fallidas seguidas. El conteo es de intentos, no de rondas.

### Qué hace la jefatura mientras tanto

- **Tablero.** Muestra el estado del sistema de camas, la hora del último éxito, quién está pendiente de box y desde cuándo. Las métricas dan `pendientes` y `pendiente_mas_antiguo_min`.
- **Elegir box a mano.** El paso a un box que hace la jefatura en el tablero entra al mismo motor que el inicio de atención, y ese inicio cierra la solicitud, aunque el box no sea el que tenía reservado ([ADR-0010](decisiones/ADR-0010-ordenes-del-tablero.md)). Si el reservado era otro, queda anotado y cuenta en `boxes_sin_uso`, sin alerta (`test/application/assignments.test.ts`, «en el box asignado cierra la solicitud; en otro también, sin avisar, y queda anotado»). Desde el tablero no se puede elegir un box en uso, salvo que una C1 lo comparta ([docs/supuestos.md](supuestos.md)).
- **Pedir box de nuevo.** Pedirlo a mano no espera la pausa y queda anotado (`test/application/assignments.test.ts`, «pedir de nuevo a mano no espera la pausa y queda anotado»).
- **Turno simulado.** Solo aplica a turnos simulados. Con el sistema de camas caído, la simulación pasa a C1 y C2 y a quien ya tiene box. Los demás los decide una persona ([docs/supuestos.md](supuestos.md), «¿Y con el sistema de camas caído?»).

### Cómo se recupera al volver el sistema

1. El primer éxito cierra la alerta de caída y vuelve el estado a `disponible`.
2. La vuelta empieza de nuevo desde la primera persona de la cola. Mientras haya éxitos, no hay pausa.
3. Las solicitudes pendientes se resuelven en orden de prioridad, no en orden de pedido. La prueba comprueba que la primera en resolverse es la que tocó primero, y que después el orden es el de la cola (`test/application/assignments.test.ts`, «tras el primer éxito vuelve al inicio de la cola y resuelve por prioridad, no por pedido»).
4. Sin boxes duplicados. Repetir la misma clave devuelve el mismo box. El simulador reserva por clave: si la clave ya tiene box, responde con ese box (`src/simulator/store.ts`, `reserve`). Un 503 no reserva nada, porque el simulador responde el error antes de reservar (`src/simulator/server.ts`). La prueba de un box por clave cubre respuestas perdidas y caídas (`test/beds/one-box-per-key.test.ts`).
5. Si el servicio se reinicia durante la caída, el intento en vuelo queda como interrumpido y su solicitud pasa a pendiente. El segundo plano la retoma con la misma clave ([docs/vision-y-arquitectura.md](vision-y-arquitectura.md), «Recuperación tras un reinicio»).

### Números de la prueba de caída larga

Prueba: `test/application/assignments.test.ts`, «dos horas sin sistema de camas: nadie se pierde y después se resuelve por prioridad». Usa un reloj falso. Las demoras y las pausas son las del código, no mediciones de red.

- Seis personas con solicitud pendiente. Tras 7.200 segundos simulados, el reloj pasa de las 06:00 a las 08:00.
- Durante la caída, `resumen.pendientes_de_box` vale 6, y nadie sale de la cola.
- Al volver, después de una pausa de 15 segundos y una ronda de 750 ms simulados, las seis personas tienen box asignado.
- Las seis solicitudes terminan con seis boxes distintos.
- Cálculo, no conteo de la prueba. Con fallas rápidas (503, unos 750 ms por ronda, la constante `FAILED_ROUND` de `test/application/assignments.test.ts`) y una pausa de 15 segundos entre rondas, el segundo plano hace unas 450 rondas en dos horas. Si cada ronda agota sus tiempos (tres intentos de hasta 3 segundos, unos 10 segundos por ronda), son unas 290 rondas (7.200 / (15 + 10)). Es una estimación a partir de las constantes, no un conteo.

### Lo que no se midió

- **Tiempo de recuperación con demoras reales.** Con demoras reales tarda más, en proporción a cuántas personas queden pendientes. Ese tiempo no se midió ([docs/vision-y-arquitectura.md](vision-y-arquitectura.md), «Caída larga del sistema de camas»).
- **Sistema de camas real.** Todo lo que se prueba es el simulador del repositorio. Que el sistema real cumpla la clave de idempotencia es un supuesto del diseño, no algo comprobado.
- **Caída manual.** Se puede reproducir con `docker compose stop camas` y `docker compose start camas` ([docs/operacion.md](operacion.md)). No hay una medición documentada de ese ensayo.
- **Carga de la caída en una noche real.** No hay una prueba con eventos de una noche completa.

### Y el turno de noche

El código no tiene lógica de turno nocturno. Un turno dura 24 horas, y en vivo el reloj corre a la hora real, así que las esperas siguen creciendo durante la caída. Los datos oficiales son de día, de 06:00 a 18:37 ([ADR-0011](decisiones/ADR-0011-turno-simulado-y-fin-de-jornada.md), contexto). No hay datos de una noche real, y no se probó una noche completa con caída.

## 2. Alta que llega antes del triage y luego se reconsidera (ADR-0001)

Respuesta corta: el alta se rechaza en el momento en que llega, porque la persona todavía no tiene triage. Si después llega un triage atrasado, el reproceso por hora clínica puede aceptar esa alta. La respuesta lo informa como «reconsiderado».

- **Rechazo al llegar.** La regla está en `src/domain/stages.ts` (`no_triage`). La respuesta HTTP es 409, con `codigo_rechazo` igual a `sin_triage`. La prueba de criterio 4 lo comprueba (`test/acceptance/criteria.test.ts`, «criterio 4: un alta antes del triage se rechaza y queda informada»).
- **Reconsideración.** El estado se calcula desde el conjunto de eventos, ordenado por hora clínica ([ADR-0001](decisiones/ADR-0001-proyeccion-por-hora-clinica.md)). Un triage que llega atrasado puede hacer que un rechazo ya no valga. En `src/domain/projection.ts` esos rechazos pasan a `reconsidered`, y `src/application/views.ts` los expone en la respuesta.
- **Por qué no se rechaza para siempre.** Con la proyección por orden de llegada, un triage que se adelanta a su llegada se perdería, y con él todo lo que sigue. Los rechazos oficiales de la jornada de ejemplo coinciden con este criterio (`docs/supuestos.md`, «Evento que llega atrasado»).
- **Lo que queda abierto.** Un evaluador literal puede leer «se rechaza» como que el alta no cuenta nunca. La respuesta corta es que se rechaza al llegar y se informa, y que un triage atrasado puede reabrirla.

## 3. Alerta de saturación evaluada al llegar eventos

Respuesta corta: la cuenta de C3 se mantiene al día, y el tablero siempre muestra el conteo actual. La alerta, en cambio, se evalúa cuando llega un evento. Si no llega ninguno, la alerta puede salir tarde o no salir.

- **Cuándo se evalúa.** Solo al procesar un evento, también si ese evento se rechaza. Está en `docs/supuestos.md`, «¿Cuándo se evalúa la saturación?».
- **Por qué se eligió.** Evaluar cada minuto cambia varias alertas de la jornada oficial, por ejemplo 08:14 en vez de 08:18. Como los ejemplos oficiales son la referencia, se eligió el criterio que los reproduce.
- **Cuenta sin recorrer la cola.** `src/domain/saturation.ts` lleva la cuenta al entrar y salir cada persona, y anota el minuto en que escalará a C3.
- **Límite conocido.** Si una persona escala a C3 sin que llegue ningún evento, la alerta sale con la hora del siguiente evento, o no sale.
- **Cómo se resolvería.** En modo en vivo, comparar la cuenta en cada paso del reloj (`clockTickMs` en `src/application/limits.ts`) y mostrar un aviso en el tablero sin registrarlo como alerta de la bitácora. Así no cambian las alertas de la jornada oficial. Es una propuesta: no está implementada.

## 4. Qué pasa con 5.000 personas o con varias urgencias

**5.000 personas.** Un turno acepta como máximo 2.000 eventos y 6.000 recepciones, contando duplicados (`src/application/limits.ts`, `maxEventsPerTurn` y `maxReceiptsPerTurn`). El camino completo de una persona son cuatro eventos: llegada, triage, inicio de atención y alta u hospitalización. Con 5.000 personas en un día hay del orden de 20.000 eventos, es decir, al menos diez turnos de 2.000 eventos.

- Un turno lleno deja de aceptar llegadas nuevas. Las personas que ya están en el turno siguen pasando y saliendo, y las llegadas siguientes se registran en un turno nuevo ([docs/supuestos.md](supuestos.md), «¿Qué pasa cuando un turno se llena?»).
- El servicio admite hasta 100 turnos a la vez (`maxTurns`).
- Medido: un lote de 1.000 eventos tardó entre 546 y 568 ms en el equipo de la medición, y `GET /tablero` tuvo p95 de 0,9 ms ([docs/estrategia-de-pruebas.md](estrategia-de-pruebas.md), «Resultado final»). Una jornada de 5.000 personas no se midió.
- Cada turno tiene su propio sistema de camas simulado, y dos turnos no se afectan entre sí (`test/acceptance/isolation.test.ts`).

**Varias urgencias.** Hoy el servicio atiende varios turnos separados, pero no tiene sala ni establecimiento en el turno, no tiene cuentas ni permisos, y tiene un solo conector de camas. Un solo proceso sobre un archivo SQLite admite una sola instancia ([docs/vision-y-arquitectura.md](vision-y-arquitectura.md), «Qué haría falta para varias salas»). No está construido ni medido.

## 5. Por qué ese alcance (y por qué hay tablero aunque no se pedía)

- **El enunciado pide API, CLI o pruebas.** El tablero no era obligatorio, pero sin él la jefatura no puede ver la cola ni las alertas, que son el objetivo del desafío. Por eso se construyó un tablero que solo muestra lo que recibe: no ordena, no calcula escalamientos y no adelanta resultados ([ADR-0008](decisiones/ADR-0008-tablero-web.md)).
- **La lógica está en el servicio.** El tablero no tiene reglas propias. Lo que muestra sale de la misma proyección que prueban las pruebas de criterio.
- **Lo que quedó fuera.** Autenticación, datos personales reales, integración con ficha clínica o con un sistema de camas real, y traspaso automático entre turnos ([docs/vision-y-arquitectura.md](vision-y-arquitectura.md), «Fuera de alcance»).