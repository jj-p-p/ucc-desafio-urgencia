# Estrategia de pruebas

Una prueba sirve si falla cuando el código está mal. Cada prueba nueva se valida así: romper el código a propósito, verla fallar y restaurar.

## Niveles

| Nivel | Dónde | Qué usa |
|---|---|---|
| Dominio | `test/domain` | Funciones puras, ejemplos oficiales y propiedades con fast-check |
| Conector | `test/beds` | Transporte con guion y `FakeTimers` |
| Simulador | `test/simulator` | Generador con semilla; HTTP real en pocos casos |
| Persistencia | `test/persistence` | SQLite en memoria y en archivo temporal |
| Aplicación | `test/application` | Puertos falsos o SQLite en memoria, con `FakeTimers` |
| HTTP | `test/http` | `startHttp` con una aplicación falsa, y `startService` completo, en un puerto libre |
| Interfaz | `test/web` | Lógica y HTML generado, sin navegador |
| Aceptación | `test/acceptance` | Servicio completo por HTTP contra los ejemplos oficiales, también como proceso aparte que se termina a la fuerza |
| Navegador | `test/e2e` | Playwright y axe, en escritorio y móvil |

Ayudas compartidas en `test/support`: lectura de los datos oficiales y `FakeTimers`.

## Reglas

- Los límites y las pausas se comprueban con `FakeTimers`, no esperando. Las pruebas del servicio completo sí corren en tiempo real, con el sistema de camas acelerado.
- El conector recibe su reloj: el tiempo límite de cada intento sale de `timers.after` (`src/beds/connector.ts`), que las pruebas controlan con `FakeTimers`. El conector de camas (`src/beds/http-transport.ts`) no usa `AbortSignal.timeout`. El control de la demostración (`src/bed-system-control.ts`) sí lo usa, con tiempo real.
- Ninguna prueba exige porcentajes sobre HTTP real. Las proporciones se miden en el generador con semilla.
- `test/fixtures` no se edita.
- fast-check informa la semilla al fallar; el caso encontrado se agrega como prueba fija.

## Regla, prueba y mutación

| Regla | Se comprueba | Mutación que debe fallar |
|---|---|---|
| Resultado oficial | Dos colas, conteos, rechazos y 11 alertas. Además, un segundo cálculo independiente (`test/domain/reference.ts`) coincide con el motor en cada minuto de la jornada | Espera desde la llegada |
| Etapas | Cada tipo de evento en cada situación: sin episodio, esperando triage, en cola, en atención y cerrado | Aceptar alta desde la cola |
| Repetidos | Mismo estado al enviar dos veces | Aplicar el segundo |
| Conflicto | Se conserva el primero y se avisa. EV-1 a las 08:00 y otra vez a las 23:00: reloj, escalamientos y posición de la jornada quedan igual | Reemplazar por el último; mover el reloj antes de mirar si es duplicado |
| Rechazado con hora futura | Un alta sin sentido a las 23:00 no mueve el reloj; si después se acepta, sí | Mover el reloj con cualquier evento |
| Reenvío de un rechazado | Responde 200 «duplicado» con el código de rechazo vigente; sin código si ya se aceptó | Devolver siempre null |
| Ventana | Primer y último minuto, y uno más a cada lado: 409 `fuera_de_ventana`, registrado y sin efecto en la cola ni el reloj | Ventana desde el inicio del turno |
| Quien ya esperaba | Turno desde las 20:00; llegada 19:30, triage 19:40 e inicio 20:30: se aceptan los tres | Rechazar lo anterior al inicio |
| Mismo minuto | Alta y nueva llegada a las 09:00, triage C2 a las 09:05: queda en la cola. Con varias visitas de una o dos personas en un minuto valen todas; si falta un evento, valen las anteriores | No volver a intentar los rechazados; perder el orden entre personas al reintentar |
| Tiempo excedido | 0 y 1 en C1; 10 y 11 en C2; 60 y 61 en C3; una sola alerta por triage | `>=` en vez de `>`; omitir C1 y C2 |
| Doble del objetivo | 120 y 121 en C3; 240 y 241 en C4; 480 y 481 en C5 | `>=` en vez de `>` |
| C1 y C2 no escalan | Espera de 24 horas | Agregar C2 |
| Una sola vez | Espera de 24 horas en C5 queda en C4 | Repetir el escalamiento |
| Empates | Mismo minuto de triage | Quitar el desempate |
| Saturación | 4 y 5 personas; 59 y 60 minutos | Umbral 4; `>` en vez de `>=` |
| Cuenta de saturación | Con secuencias al azar, coincide con quienes la cola muestra en C3 a esa hora. Quien sale antes de escalar no se suma ni se resta al llegar esa hora; quien sale después se descuenta una vez | No anular lo anotado al salir; no sumar a quien escala |
| Cuándo se evalúa | Una vez por evento, también si se rechaza, y otra al aceptarse en un reintento; nunca fuera de ventana | Evaluar al final del minuto; evaluar en cada reintento |
| Un aviso por hora | Jornada oficial con EV-0025 atrasado 20 minutos: aviso de las 07:22 y, al llegar el atrasado, las 07:14 se registran sin avisar | Avisar cada hora nueva |
| Consultar no emite | Bitácora igual antes y después | Emitir al consultar |
| Eventos atrasados | Cualquier orden da la misma proyección | Aplicar en orden de llegada |
| No retroceder | Agregar un evento nunca baja la etapa | Permitir volver a la cola |
| Visita anterior atrasada | Llegada 10:00 y triage C2 10:05; luego llegada 07:00, triage C4 e inicio 07:30: la persona queda «Por aclarar» con aviso de nivel 1. Se prueba sin el alta y con el alta de las 09:00, que la devuelve a la cola en C2 | Quitar la causa «falta el cierre» |
| Triage atrasado | Triage C2 08:10 aceptado y luego uno C5 de las 08:05: `invalidados` trae el primero y hay aviso de nivel 1 | Devolver `invalidados` vacío |
| Rechazo de quien no está en la cola | EV-9004: PAC-242 está «Por aclarar» entre las 09:30 y las 10:12 | Ignorar el triage sin llegada |
| Clave estable | Box asignado, llega completa la visita anterior y se vuelve a pedir: misma clave y un solo box. También si llega una llegada anterior de la misma espera | Usar el número de episodio |
| Claves de hechos | Triage C3 10:00 (cruce 12:01) reemplazado por un C4 atrasado de las 08:00 (cruce 12:01): se corrige uno y se registra otro | Clave con paciente y minuto |
| Falla dos veces y luego funciona | 503, 503, éxito: 3 llamadas, misma clave, un box | Clave nueva por intento |
| Solicitud que siempre falla | Una clave da siempre 500 y otra detrás está sana: la segunda obtiene box | Reintentar solo a la primera |
| Respuesta inválida insistente | Tras 3 rondas pasa a `requiere_revision`; tras 2 no | Quitar el tope |
| Sistema caído | 3 llamadas, pendiente, alerta y sigue en la cola | Cuarto intento; sacarla de la cola |
| Límite | Respuestas a 2.999 y 3.001 ms | Límite de 6 s |
| Respuesta perdida | Asigna, no responde y luego repite el mismo box | Reservar al responder |
| Clave en paralelo | Dos solicitudes simultáneas, un box | Quitar la reserva inmediata |
| Doble petición | Dos llamadas al API, una asignación | Quitar la unicidad |
| Reinicio | Cortar después de guardar y antes de responder | Guardar después de enviar |
| Atención con solicitud en curso | Sale de la cola, no hay más envíos, detecta el box sin uso | Aplicar la respuesta sin mirar el estado |
| Atención durante una caída | Respuesta perdida, caída, inicio de atención y vuelta del sistema: anota el box que quedó sin uso | Consultar `GET /estado` una sola vez |
| Caída de dos horas | 7.200 s simulados, nadie perdido; tras el primer éxito, orden por prioridad | Orden de solicitud |
| Ritmo real | Sin eventos ni pantallas, a los 11 minutos se alerta un C2; tras reiniciar se recuperan los minutos | Pausar sin pantallas |
| Pantalla abierta al reiniciar | Mostraba la versión 500 y acepta la 1 de otro arranque; descarta una menor del mismo | Comparar solo la versión |
| Tablero repetido | La misma versión por la respuesta y por el stream no borra el anuncio del lector de pantalla | Descartar solo versiones menores |
| Costo por evento | Se cuentan las revisiones, no el tiempo. Con 200 personas esperando, cada una se revisa al entrar y al salir; con 100 visitas en un minuto, cada evento se intenta como máximo dos veces | Volver a recorrer la cola en cada evento; reintentar todos los rechazados en cada vuelta |
| Solicitud que sigue en otra visita | Box pedido con una llegada que quedó dentro de una visita anterior; al volver a la cola, misma clave y mismo box | Buscar la solicitud solo por episodio |
| Secuencias al azar con cortes | Eventos, camas, reloj, fallas al guardar y reinicios: tras cada paso, el tablero es igual al reconstruido desde el diario | Publicar antes de guardar |
| Orden de los avisos | Cinco pendientes de C1 a C5: la banda nombra primero a quien sigue | Ordenar por hora |
| Corte con la pantalla abierta | Se mata y se revive el servicio: el tablero avisa, se reconecta y conserva a todos | No reconectar |
| Pantalla del personal | No tiene un solo control | Mostrar botones |
| Dos sistemas | Camas responde, y sabe quién está en cada box, con el tablero apagado. Al revés, la cola sigue con camas apagado | Avisar a camas antes de que esté al día |
| Un box, una persona | Desde el tablero no se pasa a nadie a un box en uso: 409. Una C1 puede compartir si no queda ninguno vacío | Quitar la revisión |
| Un box vacío, una oferta | Cada box vacío se ofrece solo a la primera persona que lo necesita | Ofrecerlo a todas |
| Teléfono | A 360, 768 y 1280 px ninguna tarjeta queda sobre otra, y nada obliga a desplazarse de lado | Fijar el alto de las filas |
| Reenvío desde el formulario | Tras un rechazo, el siguiente envío lleva otro código; si falló la red, conserva el mismo | Conservar siempre el código |
| Segundo servicio sobre el mismo diario | No parte y no escribe nada | Quitar el bloqueo |
| Guardado durable | La conexión usa `synchronous=FULL` | Pasar a `NORMAL` |
| Uso del turno | Con una pantalla conectada no expira; sin ella, a los 120 minutos; con box pendiente, a las 24 horas | Contar solo solicitudes |
| Lote en el tope | El turno se llena a mitad del lote: `sin_procesar` dice desde qué línea; otra solicitud se atiende entre grupos | Guardar todo en un grupo |
| Transacción | Si falla al guardar, la memoria no cambia | Cambiar la memoria antes |
| Aislamiento | Un turno no ve ni cambia otro | Quitar el filtro por turno |
| Límites | Justo en el tope y uno más | Quitar cada tope |

## Metas

- Cobertura del dominio: 100 % de líneas y 95 % de ramas. Resto del servidor: 90 % y 85 %. Interfaz, sin navegador: 70 % y 60 %; lo interactivo se comprueba en `test/e2e`.
- Mutación: 80 % o más en el dominio y 80 % o más en el conector, medidas por separado. Cada mutante vivo se corrige o se explica.
- axe sin faltas en tema claro, oscuro y pantalla del personal.

Estado de las metas: la cobertura solo se midió en forma global (85 % de líneas en la línea base final), no por área, así que no se afirma que se cumplan las metas de cobertura por área. La única cifra de mutación vigente cubre dos módulos del dominio; las metas de mutación del dominio y del conector no están verificadas.

La cobertura indica qué no se probó, no que lo probado esté bien. Por eso la meta exigente es la de mutación.

## Mutación: cifra vigente

Informe de la última corrida registrada, generado por `pnpm test:mutation` en `reports/mutation/mutation.json`. La carpeta `reports/` no va en el repositorio. La corrida cubre solo dos módulos del dominio.

| Módulo | Muertos | Vivos | Sin cobertura | Timeouts | Puntaje |
|---|---|---|---|---|---|
| `src/domain/parse.ts` | 141 | 1 | 0 | 0 | 99,30 % |
| `src/domain/unresolved.ts` | 170 | 10 | 0 | 0 | 94,44 % |
| Total | 311 | 11 | 0 | 0 | 96,58 % |

Puntaje = (muertos + timeouts) / (muertos + timeouts + vivos + sin cobertura). Son 322 mutantes.

Ninguno de los dos módulos queda bajo el umbral de 80 %. El resto del dominio, el servidor y la interfaz no tienen cifra vigente: esta corrida no los mide.

Mutantes vivos:

- `parse.ts` (1): en `parseTime`, la guarda `typeof value === 'string'` cambiada por `true`. Es un mutante equivalente: si el valor no es texto, la comparación `formatTime(at) === value` ya es falsa, así que el resultado no cambia.
- `unresolved.ts` (10): el informe mide una versión anterior de este archivo, y sus líneas no coinciden con `src/domain/unresolved.ts`. Dos de sus vivos son equivalentes: los arreglos vacíos de respaldo (`[]`) cambiados por un arreglo con un texto: las consultas que se les hacen (`some`, `includes`) dan el mismo resultado que con el vacío. Los otros ocho son cambios de comparación (`<`, `<=`, `>`, `>=`), tres condiciones y un cambio de método en la lógica de explicación y de orden. Su causa queda por explicar hasta repetir la corrida sobre el código actual.

Para tener una cifra vigente del proyecto completo hace falta repetir `pnpm test:mutation` sobre el código actual.

## Línea base

Medida en la línea base del proyecto, antes de agregar las órdenes del tablero y la simulación. Equipo de escritorio de 20 hilos, con Windows y Node 24.14.1. Cifras históricas: no son la medición vigente.

| Comprobación | Resultado |
|---|---|
| `pnpm check` | En verde: 1.270 pruebas, cobertura de líneas 94,99 % |
| Interfaz comprimida | 83,31 kB de JavaScript |
| `pnpm test:e2e` | 135 pasan, 3 omitidas |
| `node test/acceptance/measure.ts` | `GET /tablero`: p50 0,5 ms, p95 0,8 ms, máximo 3,1 ms. Lote de 2.000 eventos: 1.813 ms. Con 100 turnos a 15 min por segundo y una pantalla en cada uno: p95 32,2 ms |
| `pnpm test:mutation` (histórico) | 96,49 %: 4.597 detectados y 330 por tiempo, 153 vivos y 26 sin cobertura. Dominio 99,26 % |

## Resultado final

Medido en el mismo equipo, con la versión que se entrega.

| Comprobación | Resultado |
|---|---|
| `pnpm check` | En verde: 89 archivos y 3.292 pruebas, cobertura de líneas 85 % |
| Interfaz comprimida | 116 kB de JavaScript |
| `pnpm test:e2e` | 216 casos: 214 pasan, 1 se omite y 1 falló por medir antes de que cargara la letra. Se corrigió la prueba y pasó al repetirla |
| `node test/acceptance/measure.ts` | `GET /tablero`: p50 0,5 ms, p95 0,9 ms, máximo 4,8 ms. Lote de 1.000 eventos: entre 546 y 568 ms. Con 100 turnos a 15 min por segundo y una pantalla en cada uno: p95 entre 75 y 88 ms |
| `pnpm test:mutation` (histórico, no comparable con la cifra vigente: mide otros módulos; ver [Mutación: cifra vigente](#mutación-cifra-vigente)) | 86,60 % en total. Dominio 96,76 %, servidor completo 92,22 %, textos y lógica de la interfaz 69,12 % |

Después de esa corrida histórica se reforzaron las pruebas de cuatro archivos y se repitió solo en ellos: los avisos leídos en voz alta subieron de 45 a 88 %, el encabezado de 65 a 82 % y la conexión con camas de 78 a 83 %; lo que se puede deshacer quedó en 79 %. Lo que sigue sin detectarse en la interfaz es, sobre todo, la redacción exacta de textos.

La carga extrema es más lenta que en la línea base porque ahora cada movimiento de pacientes se envía también al sistema de camas, que es otro proceso. Un turno normal no lo nota.

Los archivos que fijan los resultados oficiales no se modifican para hacer pasar una prueba: `test/fixtures`, la jornada oficial en `test/domain` y `test/acceptance`, el cálculo de referencia y los criterios de aceptación.

## Verificación manual

Lo que ninguna prueba automática cubre está en [verificacion-manual.md](verificacion-manual.md), con pasos y resultado esperado.
