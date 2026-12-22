# Sistema de diseño

Para un tablero que se mira muchas veces y pocos segundos cada vez. Los valores están en `web/src/styles/tokens.css`; este documento dice cómo usarlos.

## Principios

1. Lo primero que se ve responde las dos preguntas, sin desplazar ni hacer clic: quién sigue y a quién se le pasó el tiempo.
2. El servidor decide el orden. La interfaz no ordena ni recalcula reglas.
3. El color es escaso y nunca va solo: siempre hay texto, número o icono.
4. Todo escalamiento o alerta muestra su motivo.
5. Lo que falla se ve: pendiente de box, sistema de camas caído, datos desactualizados.
6. Nada se mueve bajo el cursor ni parpadea.
7. Solo se muestran códigos `PAC-###`.
8. Los colores y la letra se inspiran en una identidad existente del sector. Es un prototipo no oficial, sin logotipo, y lo dice en todas sus pantallas.

Morado dice dónde estoy; azul dice qué puedo hacer. El morado nunca va en un botón ni en el estado de una persona.

## Color

| Grupo | Tokens | Uso |
|---|---|---|
| Superficie | `bg`, `surface`, `surface-raised` | Fondo; tarjeta; pie, título de grupo y opción elegida |
| Texto | `text`, `text-muted` | Principal y secundario |
| Línea | `border`, `border-strong`, `header-border` | Decorativa; borde de controles; borde de controles en el encabezado |
| Marca | `brand`, `header-*` | Encabezado, pestaña elegida y títulos |
| Acción | `action`, `on-action` | Relleno del botón principal, uno por vista |
| Texto de acción | `link`, `focus` | Botones con borde, enlaces y foco |
| Estado | `danger`, `warning`, `success` y sus `-bg` | Avisos |
| Categoría | `c1` a `c5`, sus `on-` y sus `-border` | Solo la insignia de categoría |

- Rojo, naranja, amarillo, verde y azul para C1 a C5 es una convención extendida, no un dato del enunciado ([supuestos](supuestos.md)).
- C1 y «excedido» comparten rojo. No se confunden porque la categoría es un cuadrado sólido con «C1», y el exceso es un icono de reloj con texto y una barra lateral.
- C1 y C2 van sólidas; C4 y C5, en tono claro: lo urgente pesa más. C3, C4 y C5 llevan siempre borde: su fondo solo no contrasta con el de la tarjeta.
- `border` no puede ser lo único que delimite un control.

Una prueba revisa 78 pares de color en ambos temas: 4,5 para texto y 3 para formas. Otra impide usar un nombre sin definir o un color escrito fuera de `tokens.css`.

## Temas y vistas

- Por defecto sigue al sistema. `data-theme="light"` o `"dark"` en `<html>` lo fija.
- `data-view="room"` es la pantalla de sala: agranda los datos de la fila a 40 px y los secundarios a 24 px, y oculta los controles. Es solo lectura: los códigos no abren el panel, porque la mira gente que pasa. La letra crece desde 80em; más angosta no cabría. Supone una pantalla de 50 pulgadas o más a unos 3 metros. Falta [probarlo en una pantalla real](verificacion-manual.md).

## Letra, espacio y forma

- Montserrat, en un solo archivo variable de 38 kB que entrega el propio servicio ([dependencias](dependencias.md)). Mientras carga, una letra del equipo ajustada al mismo ancho evita que el texto cambie de línea. Horas, esperas y códigos usan `font-variant-numeric: tabular-nums`.
- Espacio en múltiplos de 4 px. Radio de 4 px en insignias, 8 en campos y 12 en tarjetas; los botones son redondos en sus extremos.
- Todo control mide al menos 44 px de alto.
- La tarjeta de quien sigue tiene como máximo un botón principal: pedir el próximo box que falta. La misma acción, repetida en cada fila de la cola, va sin borde ni fondo y siempre en el mismo margen. La columna Box reserva el ancho de su estado más largo: pedir box no cambia el alto de las filas.
- Sombras solo en el panel lateral.
- Movimiento de 160 ms, solo en cambios que la persona provoca. Con movimiento reducido, ninguno.

### Tamaño según la distancia

| Vista | Código, categoría y espera de la fila | Estado y lista de excedidos |
|---|---|---|
| Teléfono y tableta | 16 px | 14 px; en teléfono, la lista a 16 |
| Escritorio, desde 80em | 20 px | 16 px |
| Escritorio ancho, desde 110em | 24 px | 20 px |
| Sala | 40 px | 24 px; la lista a 32 desde 110em |

A un metro, en un monitor de 24 pulgadas a 1920 x 1080, una mayúscula de 16 px mide unos 11 minutos de arco y una de 24 px, unos 16. Es un cálculo; falta [probarlo con personas y en un monitor real](verificacion-manual.md).

## Niveles de aviso

| Nivel | Casos | Presentación |
|---|---|---|
| 1, actuar ya | Tiempo excedido en C1, por aclarar con triage C1 o C2, sistema de camas caído, pendiente de box, requiere revisión | Banda fija arriba y fila destacada |
| 2, revisar | Tiempo excedido en C2 a C5, por aclarar en los demás casos, saturación, box sin uso | Contador y marca en la fila |
| 3, informar | Escalamiento, evento rechazado o en conflicto | Etiqueta o registro |

El nivel lo decide el servidor (`AlertView.nivel`); la interfaz solo lo muestra. Sin sonido ni ventanas que bloqueen. Si hay varios avisos de nivel 1 del mismo tipo, la banda los agrupa, nombra como máximo a 4 personas, en el orden de la cola, y enlaza a la lista. `aria-live="polite"` anuncia solo alertas nuevas y boxes confirmados, no cada actualización.

## Componentes

| Componente | Contenido |
|---|---|
| `AppHeader` | Título, hora del turno, conexión, tema y vista de sala |
| `AlertBand` | Avisos de nivel 1 vigentes |
| `NextPatientCard` | Siempre la primera persona de la cola, con el estado de su box. Si ya tiene box pedido, una segunda línea nombra a la primera a la que falta pedirlo |
| `ExceededList` | «Excedidos»: cuántos, quiénes y por cuánto, en el orden de la cola. Nombra a 12 y abre el resto; en sala dice cuántos faltan. Con nadie excedido, lo dice |
| `SummaryStrip` | Junto al título de la cola: cuántos esperan, en total y por categoría, pendientes de box, en atención y saturación |
| `QueueTable` | Posición, código, categoría, espera y objetivo, estado, acción |
| `UntriagedList` | Quienes esperan triage |
| `UnresolvedList` | «Por aclarar»: quién, por qué y qué evento falta. Va primero en el seguimiento y solo aparece si hay alguien. Después siguen Demostración, quienes esperan triage y las alertas: así «Pausar» no se mueve cuando llega gente |
| `CategoryBadge`, `WaitTime`, `StatusTag` | Piezas de la fila |
| `AssignAction` | Pedir, en curso con número de intento, pendiente, asignado |
| `PatientPanel` | Panel lateral con historial e intentos |
| `AlertList`, `EventLog` | Alertas del turno; eventos aceptados, repetidos y rechazados. Muestra lo que se respondió y, si cambió después, la situación vigente |
| `MetricsView` | Esperas por categoría y reintentos |
| `DemoControls` | Reloj y su ritmo, caída del sistema de camas y envío de eventos. Rotulado «Demostración» |
| `StartScreen` | Elegir la jornada de ejemplo o un turno vacío, y volver a un turno abierto. Explica las cuatro señales del tablero con las mismas piezas que las muestran |
| `ConnectionNotice`, `EmptyState`, `ErrorState` | Sin conexión, sin datos, error. El aviso de conexión va pegado abajo y también dentro del panel: no mueve la cola y se ve siempre |
| `Icon` | Todos los SVG, con `currentColor` |

Bajo 80em, el seguimiento pasa debajo de la cola y aparecen accesos a cada sección. Bajo 640 px, cada fila de la cola pasa a ser una tarjeta con los mismos datos y el mismo orden de personas: arriba, quién es y qué hacer; debajo, cuánto lleva y cómo está. En la lista de excedidos se oculta la categoría para que quepan dos por línea. No hay desplazamiento horizontal a 360 px.

### Por qué una lista de excedidos

La cola se ordena por categoría, así que los excedidos quedan repartidos. A 1440 x 900 se ven unas 8 filas: en la jornada de ejemplo, a las 10:22 había 10 excedidos y 5 estaban más abajo; a las 18:37, 40 y 32. En sala nadie puede desplazar la página. La lista quita entre una y dos filas visibles de la cola a cambio de nombrarlos.

La primera persona aparece en la tarjeta, en la lista y en la tabla. Es a propósito: la tarjeta dice por qué sigue y qué hacer, y la tabla debe estar completa, con filas iguales, para poder compararlas y recorrerlas con un lector de pantalla.

## Actualización en vivo

- Mientras el puntero se mueve sobre la cola, los tableros nuevos esperan hasta 1,5 segundos de quietud, con un máximo de 5: nadie debe pedir box para otra persona porque la fila cambió justo al hacer clic.
- Tras 20 segundos sin mensajes, el tablero se vuelve a pedir. La antigüedad cuenta desde el último dato recibido.

## Teclado y lectores de pantalla

- Primer elemento: enlace «Ir a la cola».
- La cola es una tabla con encabezados; el orden de foco sigue el visual.
- El panel lateral recibe el foco al abrir, se cierra con Escape y devuelve el foco a la fila.
- Si una actualización quita el elemento con foco, este pasa al estado del box, a la fila que ocupó ese lugar o al título de la cola. Nunca a un botón.
- Si vuelve la conexión con el foco en «Reintentar», este pasa al título de la cola o al del panel.
- Si una actualización saca de la cola a la persona elegida, el panel sigue abierto y muestra su nueva etapa.

## Textos

Frases cortas, de tú, con el dato antes que la explicación.

| Situación | Texto |
|---|---|
| Siguiente | «Sigue PAC-204, C2. Espera 41 min; objetivo 10.» |
| Siguiente sin box pedido | «Falta pedir box para PAC-221, C3.» |
| Excedido | «Excedido por 31 min»; en la lista, «+31 min» |
| Nadie excedido | «Nadie ha pasado su tiempo objetivo.» |
| Por aclarar, falta el alta | «PAC-204 volvió a llegar a las 10:00, pero figura en atención desde las 07:30. Falta el alta anterior.» |
| Por aclarar, falta la llegada | «PAC-242 tiene triage C3 de las 09:30, pero no su llegada.» |
| Por aclarar, triage más urgente | «PAC-204 está en la cola como C5, pero se rechazó un triage C2 de las 08:10.» |
| Pendiente | «Sin respuesta del sistema de camas. PAC-204 mantiene su lugar en la cola y seguimos intentando.» |
| Box sin uso | «BOX-4 quedó reservado para PAC-102. Libéralo en el sistema de camas.» |
| Saturación | «6 personas en C3 esperando. El umbral es 5.» |
| Desactualizado | «Datos de hace 2 min. Reconectando.» |
| Cola vacía | «No hay personas en la cola.» |
