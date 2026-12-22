# ADR-0009. Una vista por uso

Estado: aceptada

## Problema

Todo estaba en una página: la cola, el seguimiento, los formularios, las métricas y la demostración. Con la jornada en marcha, las tarjetas crecían y movían lo que alguien estaba por tocar, y no se distinguía qué hacer primero.

## Decisión

- **Una vista existe si cambia quién la mira o qué hace.** Si solo cambia qué filas se ven, es un filtro.

| Vista | Para quién | Acción principal |
|---|---|---|
| Cola | Jefatura de turno | Pasar a alguien a un box |
| Triage | Admisión y triage | Registrar triage |
| Boxes | Equipo que atiende | Registrar salida |
| Historial | Quien recibe el turno o lo revisa | Ir a cada pendiente |
| Pantalla del personal | Equipo, de pie | Ninguna |
| Pantalla de la sala de espera | Público | Ninguna |

- **La vista va en la consulta**, `/?vista=boxes`, no en la ruta ni tras el `#`. El servicio ya responde a la consulta, un valor desconocido abre Cola y «Atrás» vuelve a la vista anterior. El identificador del turno sigue sin quedar en la dirección.
- **Marco fijo.** Encabezado, franja, tarjetas y pies tienen alto fijo. Cada lista se desplaza dentro de su lugar y su pie dice qué queda fuera. Con menos de 600 px de alto, o con zoom que lleve a eso, se desplaza la página.
- **Lo pendiente se cuenta en una sola función**, `pendingOf(board)`. Pestañas, franja, filtros y pantallas de pared toman de ahí su número, que es el largo de la lista que abre cada enlace.
- **Dos tableros en la página.** El último recibido alimenta la hora, la franja y las pestañas. La lista conserva el suyo mientras alguien actúa: sus esperas avanzan, pero nadie cambia de lugar hasta soltar o pulsar «Actualizar».
- **Un solo botón lleno por vista.**

## Alternativas

- **Rutas propias, como `/boxes`.** Obligan al servicio a conocer las vistas de la página.
- **Una biblioteca de rutas.** Son seis valores de un parámetro.
- **Contar en el servicio.** Todo sale ya del tablero; un segundo lugar para las mismas cuentas podría contradecirlo.
- **Congelar toda la página mientras alguien actúa.** Ocultaría una C1 que acaba de llegar.

## Consecuencias

- Una pantalla puede quedar fija en su vista con un enlace.
- Lo que muestra la lista puede ir unos segundos atrás de la franja; se dice cuántos cambios faltan.
- La preferencia de vista guardada en el navegador desaparece: la dirección ya lo dice.
