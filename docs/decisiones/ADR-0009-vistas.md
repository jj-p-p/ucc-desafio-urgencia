# ADR-0009. Una vista por uso

Estado: aceptada

## Problema

Todo estaba en una página: la cola, el seguimiento, los formularios, las métricas y la demostración. Con la jornada en marcha, las tarjetas crecían y movían lo que alguien estaba por tocar, y no se distinguía qué hacer primero.

## Decisión

- **Una vista existe si cambia quién la mira o qué hace.** Si solo cambia qué filas se ven, es un filtro.

| Vista | Dirección | Para quién | Acción principal |
|---|---|---|---|
| Cola | `/cola` | Jefatura de turno | Pedir box y pasar a la persona |
| Triage | `/triage` | Admisión y triage | Registrar triage |
| En atención | `/boxes` | Equipo que atiende | Registrar el alta |
| Historial | `/historial` | Quien recibe el turno o lo revisa | Ir a cada pendiente |
| Pantalla del personal | `/personal` | Equipo, de pie | Ninguna |

- **Cada vista es una ruta.** Un valor desconocido abre Cola y «Atrás» vuelve a la vista anterior. El servicio entrega la misma página para todas. El identificador del turno no queda en la dirección.
- **Un clic por paso.** La fila tiene un solo botón, que cambia con la situación: pedir box, pasar o esperar. Registrar una salida también es un clic. En vez de preguntar antes, se puede deshacer después.
- **El color dice qué hace el botón:** azul pide, verde pasa, rojo da salida.
- **Marco fijo.** Encabezado, tarjetas y pies tienen alto fijo. Cada lista se desplaza dentro de su lugar y su pie dice cuántas C1 y C2 quedan fuera. Con menos de 600 px de alto, o con zoom que lleve a eso, se desplaza la página.
- **Lo que no puede esperar va en el encabezado,** en todas las vistas, y desde ahí se abre.
- **Lo pendiente se cuenta en una sola función**, `pendingOf(board)`, que alimenta pestañas, avisos y filtros.

## Alternativas

- **La vista como parámetro, `/?vista=boxes`.** Fue la primera versión. Evitaba que el servicio conociera las vistas, a cambio de direcciones menos claras.
- **Una biblioteca de rutas.** Son cinco direcciones.
- **Una pantalla pública que llame a la sala de espera.** Se construyó y se retiró: no responde ninguna de las dos preguntas del problema.
- **Congelar la lista mientras alguien actúa.** También se retiró: había que ponerla al día a mano y mostraba datos viejos. El servicio ya rechaza una orden sobre algo que cambió.
- **Contar en el servicio.** Todo sale ya del tablero; un segundo lugar para las mismas cuentas podría contradecirlo.

## Consecuencias

- Una pantalla puede quedar fija en su vista con un enlace.
- Una fila puede cambiar de lugar justo antes de un clic. Cada orden lleva la visita de la persona, así que nunca alcanza a otra, y se puede deshacer.
