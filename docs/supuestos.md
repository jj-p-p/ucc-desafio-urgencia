# Supuestos

Lo que el enunciado deja abierto, qué se decidió y con qué evidencia. «Datos» son los archivos de `test/fixtures`. Cada cifra de las tablas se puede repetir desde esos archivos; `test/domain` las comprueba.

## Reglas que los datos confirman

| Duda | Decisión | Evidencia | Qué se sacrifica |
|---|---|---|---|
| ¿Desde cuándo corre la espera? | Desde el triage | Desde la llegada, el motivo de PAC-104 daría 250 minutos en vez de 245 y faltaría una alerta | La espera previa al triage se muestra aparte y no da prioridad |
| ¿Qué objetivo usa quien escaló? | El de su categoría de triage | El motivo oficial compara con 2 x 120, el objetivo de C4 | Nadie escala dos veces, aunque siga esperando |
| ¿Dónde queda quien escala dentro de su nueva categoría? | Por hora de triage, con todos | Ordenar por la hora de escalar invierte a PAC-104 y PAC-101 | Quien escala puede pasar delante de alguien con triage más reciente en esa categoría |
| ¿Escala C2? | No | PAC-225 seguiría en C2 según el ejemplo de las 12:00 | C2 excedido genera alerta, pero no cambia de lugar |
| ¿Qué cuenta como «esperando en C3»? | La categoría vigente, después de escalar | Con la categoría original habría una alerta a las 10:00 en vez de las 10:06 | |
| ¿«Una por hora» es hora de reloj? | No: 60 minutos o más desde la última | Por hora de reloj, la segunda sería a las 08:08 y no a las 08:18 | |
| ¿Cuándo se evalúa la saturación? | Solo al procesar un evento, también si se rechaza | Evaluar cada minuto cambia varias alertas, por ejemplo 08:14 en vez de 08:18 | Sin eventos, la alerta se atrasa. El tablero muestra siempre el conteo actual |
| ¿Se rechaza un evento que inicia atención en un box ocupado o a quien no es primero? | No | De 56 inicios válidos, 52 no son de la primera persona y 41 usan un box con alguien sin salida registrada | El servicio no detecta un box mal ingresado por otro sistema. Desde el tablero, en cambio, un box en uso no se puede elegir, salvo que una C1 lo comparta |

## Decisiones que los datos no definen

| Duda | Decisión | Motivo | Qué se sacrifica |
|---|---|---|---|
| ¿«Más del doble» incluye el doble exacto? | No: 120 minutos en C3 no escala, 121 sí | El enunciado dice «más» y el motivo usa «>». Ambas lecturas pasan los ejemplos | |
| ¿Cuándo se excede el objetivo? | Con espera mayor que el objetivo: minuto 11 en C2, minuto 1 en C1 | Es el mismo criterio del doble. Se alerta una vez por triage | «C1 inmediato» no alerta en el minuto del triage: ese minuto ya está primero en la cola |
| Empate en el minuto de triage | Llegada más antigua y luego código de paciente | Hace falta un orden fijo. Hay empates en el día, no en los cortes oficiales | El código no tiene sentido clínico |
| Eventos en el mismo minuto | Se aplican en el orden natural: llegada, triage, inicio, cierre; luego por `event_id` | La hora solo llega al minuto. Los rechazados se vuelven a intentar al final de su minuto: así, un alta y una nueva llegada en el mismo minuto se aceptan ambas | |
| Evento que llega atrasado | Se inserta en su hora y se rehace el cálculo | Los datos piden tolerar el desorden y el resultado oficial no depende del orden | Un rechazo, una alerta o un evento ya aceptado pueden cambiar de situación; se registra y la respuesta lo informa |
| `event_id` repetido con otro contenido | Se conserva el primero y se avisa del conflicto | «Un repetido no tiene efecto». Los 9 repetidos de los datos son idénticos | Una corrección legítima debe venir con otro `event_id` |
| Reenvío de un evento rechazado | Es un duplicado y la respuesta repite el rechazo vigente. Si llega lo que faltaba, se acepta sin otro reenvío | Si la primera respuesta se perdió, quien reintenta se entera del rechazo | |
| Llegada o triage rechazados de alguien que no se ve en la cola | La persona pasa a «Por aclarar» con aviso | Puede haber alguien esperando. En los datos, PAC-242 tiene triage a las 09:30 y llegada recién a las 10:12 | No tiene lugar en la cola ni puede pedir box hasta que llegue el evento que falta |
| Llegada y triage rechazados, y después el alta de la atención anterior con una hora posterior a ambos | La persona sigue en «Por aclarar» | El alta se puede registrar tarde y no debe esconder a quien volvió | Una llegada sola sí deja de mostrarse con el alta, porque puede ser un registro repetido. Su triage la vuelve a mostrar. Un inicio de atención rechazado saca de la lista solo si es posterior al triage |
| Triage rechazado durante la atención, sin otra llegada | No se muestra | Es una reevaluación de quien ya está siendo atendido | Si se pierden a la vez el alta anterior y la nueva llegada, esa persona no se ve hasta que se envíe una de las dos |
| Evento atrasado que saca a alguien de la cola o baja su categoría | Se aplica igual, y la persona pasa a «Por aclarar» | El estado debe depender solo de los eventos, no del orden. Un alta que nunca llega no puede esconder a quien volvió | Alguien debe enviar el evento que falta, por ejemplo el alta |
| Nueva llegada después del cierre | Abre otro episodio | Rechazarla dejaría a alguien fuera de la cola. No hay casos en los datos | Si falta el alta anterior, la llegada se rechaza y la persona queda en «Por aclarar» |
| Hora del evento muy lejana | Se rechaza con `fuera_de_ventana` lo anterior a 24 horas antes del inicio o posterior al fin | Un año mal escrito haría escalar a todos. El margen anterior incluye a quien ya esperaba | Dentro de la ventana, una hora futura errónea que se acepta adelanta el reloj |
| ¿Cuánto dura un turno? | 24 horas. Se puede extender de a 12, antes o después del fin; en vivo se extiende solo | Sin eso, habría que registrar otra vez a mano a cada persona que espera, y las esperas dejarían de avanzar | Lo que se rechazó por ser posterior al fin sigue rechazado después de extender: quien lo envió ya recibió esa respuesta. Hay que registrarlo otra vez, con la misma hora |
| Turno en vivo que estuvo detenido (servicio apagado, equipo suspendido) | Vuelve a la hora real de una vez y lo dice | Las esperas de quienes siguen en la sala son reales aunque el servicio no las haya contado | Los avisos de ese lapso aparecen juntos |
| ¿Se pierde un turno en vivo sin pantallas? | A los 120 minutos si está vacío; a las 24 horas si queda alguien en la cola, en triage o en atención | Una red que falla dos horas no puede borrar la cola | Si los 100 cupos están ocupados vale el plazo corto: un turno real sin conexión por más de 2 horas puede eliminarse para dar lugar a otro |
| ¿Qué pasa al reproducir la jornada de ejemplo después de su último evento? | El reloj se detiene ahí, a las 18:37. Una persona puede hacerlo seguir | Desde esa hora los datos no traen a nadie más: solo crecerían las esperas de quienes quedaron | |
| ¿Qué pasa cuando un turno se llena (2.000 eventos)? | Primero deja de aceptar llegadas; el triage, el paso y la salida de quienes ya están siempre caben | Dejar a alguien a medio camino es peor que abrir otro turno para quienes llegan | Las llegadas siguientes se registran en un turno nuevo, y por un rato hay dos colas que mirar a la vez. Un lote se detiene en la primera llegada que no cabe: lo que sigue se reenvía sin esa línea |
| Se anuló el paso a un box porque era otra persona | El box queda marcado: falta registrar quién entró. Termina cuando alguien figura ahí a esa hora o después, o cuando una persona aclara que no entró nadie | Alguien pasó y no figura: sin la marca, la única pista era la memoria de quien se equivocó | Si otra persona entra a ese box entre el error y la anulación, la marca no aparece |
| ¿Y si alguien empeora mientras espera? | Una persona lo registra y queda en «Por aclarar», primero si sería C1 o C2. No cambia su lugar en la cola | Las reglas admiten un triage por visita | El tablero ordena por categoría y espera; no detecta por sí solo que alguien empeoró |
| ¿Y si nadie registra una salida? | Con más de 90 minutos en un box, el tablero pregunta si la persona ya salió; con más de 180, avisa que está atrasada. Decir «Sigue aquí» queda en la bitácora y la cuenta parte otra vez. Nunca se da una salida sola | Al final de la jornada de ejemplo siguen en atención 18 personas y ya no hay más eventos. Las 38 atenciones con salida duraron 56 minutos de mediana, 80 o menos en 9 de cada 10, y 90 como máximo: a las 18:37 quedan 17 por confirmar, 16 de ellas atrasadas | No es una regla clínica ni una alerta de las pedidas: no cambia la cola ni las métricas. Quien necesita más de 90 minutos en un box obliga a confirmarlo |
| ¿Qué supone un turno simulado? | Atención de 120, 90, 60, 30 y 20 minutos en promedio de C1 a C5, entre un 40 % menos y un 40 % más, y nunca menos de 10; 11 de cada 39 salidas son hospitalizaciones; 10 minutos de limpieza entre personas y 3 para llegar a un box asignado; una C1 sin box comparte el de la atención que empezó antes | Sin salidas no se puede probar una atención completa | Solo la proporción de hospitalizaciones viene de los datos oficiales. Lo demás no tiene fuente clínica |
| ¿A qué hora y a qué ritmo parte un turno simulado? | A las 09:20. Por la API parte en pausa; la pantalla lo pone en marcha. Con «Tú decides», a 0,5 minutos por segundo; con «La simulación decide», a 1 | Quien abre el turno debe tener algo que hacer desde el primer clic | Con 30 semillas, a las 09:20 hay entre 9 y 15 personas en la cola |
| ¿Cómo se entregan los boxes en un turno simulado? | Con dos vacíos, o más si otro se acaba de desocupar. Una C1 nunca espera por eso | Con los ocho llenos, lo primero que se vería es un botón apagado | Las personas que esperan son más que en un turno que no deja boxes vacíos |
| En un turno simulado, ¿a quién pasa la simulación? | A la primera de la cola. Quien pidió box espera la respuesta hasta 120 minutos (10 si requiere revisión); C1 y C2 no la esperan | Avanzar el reloj de una vez no da tiempo a que el sistema de camas responda | El box pedido puede quedar sin uso |
| ¿Y con el sistema de camas caído? | La simulación pasa solo a C1, C2 y a quien ya tenía su box. Es una regla de la simulación: en cualquier turno una persona puede pasar a quien quiera | Los demás se deciden a mano | La cola de C3 a C5 crece hasta que alguien decide |
| ¿Qué eventos adelantan el reloj? | Solo los aceptados | El reloj no retrocede: un repetido o un error no pueden moverlo | Un evento rechazado con hora futura espera, visible, a que llegue lo que falta |
| ¿Una alerta de saturación por hora, aunque un evento atrasado cambie la hora calculada? | Sí. Si ya hubo un aviso en los últimos 60 minutos del turno, la hora nueva se registra sin avisar | El máximo es sobre los avisos que recibe una persona | La bitácora puede tener dos horas cercanas |
| ¿Quién pide el box? | Una persona, para cualquiera de la cola | En los datos casi nunca se atiende al primero: hay criterios que el sistema no conoce | No hay asignación automática |
| ¿A quién se ofrece un box vacío que nadie tiene reservado? | A una sola persona: la primera de la cola que no tiene dónde entrar | Ofrecerlo a varias invita a que dos pantallas lo usen a la vez | Es una sugerencia de la pantalla: con «Elegir box» se puede decidir otra cosa |
| ¿Puede haber dos personas en un box? | Desde el tablero no, salvo que una C1 comparta porque no queda ninguno vacío. Los eventos de otros sistemas sí se aceptan | En los datos oficiales, 41 inicios usan un box con alguien sin salida registrada: rechazarlos cambiaría el resultado esperado | «En atención» avisa cuántas salidas faltan en ese box |
| ¿Tener box saca de la cola? | No, solo `inicio_atencion` | Así ninguna falla del sistema de camas pierde a alguien | La persona sigue visible mientras se traslada |

## Sistema de camas

| Duda | Decisión | Motivo |
|---|---|---|
| ¿Una clave por paciente? | Una por espera: fecha, paciente y `event_id` de la llegada, `2026-12-16:PAC-204:EV-0004` | Quien vuelve otro día o tras el alta recibiría el box antiguo. El número de episodio no sirve: cambia si llega atrasada una visita anterior |
| ¿Cómo se reparten las demoras entre 0 y 6 segundos? | Uniformes | El contrato no lo dice |
| ¿Un reintento puede volver a demorar o fallar? | Sí, con la misma probabilidad | Es la lectura literal y la más exigente |
| ¿Qué box da el simulador? | El que tiene menos reservas vigentes; a igualdad, menos personas en atención; a igualdad, el siguiente en la rueda. Si todos están en uso, igual da uno | Mientras quede un box vacío y sin reserva, da ese. El contrato no tiene una respuesta «no hay box», y un 503 parecería una falla | Con los ocho en uso repite box: el tablero avisa quién está ahí. En un hospital lo decide el sistema de camas real |
| ¿Cómo sabe el simulador qué pasa en los boxes? | Recibe los movimientos de pacientes (ingresó a un box, salió, movimiento anulado) y lleva su propia cuenta. La cola no le informa nada | En un hospital los enviaría el sistema de admisión. `POST /asignar` y `GET /estado` quedan como el contrato los describe | En la demostración salen de la bitácora del servicio, así que ambos parten de los mismos hechos |
| ¿Cuándo se reserva el box? | Al recibir la solicitud, antes de responder. Un 503 no reserva | Permite probar la respuesta perdida |
| ¿Una caída afecta a `GET /estado`? | Sí, también responde 503 | Es la lectura más exigente |
| ¿Qué pasa con una solicitud en curso cuando empieza la caída? | Responde su box: la caída se decide al recibirla | Ese box ya está reservado y un 503 diría lo contrario. El conector solo lo alcanza a ver si llega dentro de sus 3 segundos |
| ¿Una clave puede cambiar de paciente? | No. Queda ligada al primero, aunque haya recibido un 503; con otro responde 409 | Un box no puede pasar a otra persona por un error de clave |
| ¿Qué forma tiene `GET /estado`? | `{"asignaciones": [{"paciente_id", "clave", "box"}]}` | El contrato solo dice que lista las asignaciones |
| ¿Qué pasa tras los 2 reintentos? | «Pendiente de box» y nuevas rondas de fondo con la misma clave | Con el sistema sano, cada intento sirve 4 de cada 10 veces (0,8 x 3/6) y una ronda completa falla el 21,6 % (0,6³). Quedar pendiente es habitual |
| ¿«Pendiente» significa sin box? | No: significa resultado desconocido | Un intento fallido no reservó solo si dio 503: 1 de cada 3. En el 96,3 % de las rondas agotadas (1 − (1/3)³) el box ya quedó asignado |
| ¿Y si las respuestas llegan, pero son inválidas? | Tras 3 rondas seguidas así, la solicitud pasa a revisión | Con la misma clave, un sistema idempotente puede repetir siempre la misma respuesta mala |

Las probabilidades son un cálculo con estos supuestos, no una medición.

## Rarezas de los datos

- El LEEME dice que los eventos no vienen ordenados, pero ninguna línea retrocede en la hora. Los ejemplos no prueban eventos atrasados; hay pruebas propias.
- Habla de tres eventos fuera de orden y los rechazos esperados son cuatro. El cuarto, EV-0111, es una segunda llegada de PAC-241.
- La jornada llega a las 18:37, no a las 18:00.
- Al final quedan 46 personas en la cola y 18 en atención sin cierre.

## Preguntas al equipo clínico

1. Si alguien se va sin ser atendido, ¿cómo se informa? Hoy seguiría en la cola.
2. ¿C2 excedido debería generar una acción además de la alerta?
3. ¿Qué se hace con quien ya escaló una vez y sigue esperando?
4. ¿La espera antes del triage necesita su propio límite?
5. Si cambia la gravedad durante la espera, ¿habrá un segundo triage? Hoy se rechaza y, si es más urgente, la persona queda además en «Por aclarar».
6. ¿Debe avisarse la saturación aunque no lleguen eventos?
7. ¿Quién libera un box reservado que no se usó y en qué sistema?
8. ¿Quien empeora mientras espera debe subir en la cola de inmediato, o basta con el aviso?
9. ¿Bajar una categoría por corrección exige que lo confirme una segunda persona?
10. ¿Los colores de C1 a C5 que se usan en el servicio son rojo, naranja, amarillo, verde y azul?
