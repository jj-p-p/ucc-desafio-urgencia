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

## Vistas

Una vista por trabajo, con la misma cabecera y la misma franja ([ADR-0009](decisiones/ADR-0009-vistas.md)). La dirección las distingue: `?vista=cola`, `triage`, `boxes`, `historial` (con `&seccion=`), `personal` y `espera`.

| Vista | Pregunta que responde |
|---|---|
| Cola | Quién sigue, a quién se le pasó el tiempo y qué hacer ahora |
| Triage | A quién falta clasificar y qué datos faltan por aclarar |
| Boxes | Quién figura en cada box, quién está por llegar y a quién registrar la salida |
| Historial | Qué cambió desde el relevo, qué queda abierto, qué se recibió y las métricas |
| Pantalla del personal | Lo mismo que la Cola, para leer a tres metros. Sin un solo control |

## Marco

| Zona | Desde 1280 px | Hasta 1279 px |
|---|---|---|
| Encabezado | 56, con las pestañas | 56 |
| Franja de avisos | 48: personas, el resto; camas, 336; avisos, 156 | 72: dos líneas de personas y una de camas |
| Lista | Lo que queda; se desplaza por dentro | Igual |
| Fila y título de grupo | 48 y 32 | 70 y 28 |
| Columna derecha de la Cola | 392; 360 bajo 1440 | No hay: la tarjeta va sobre la lista |
| Pestañas | En el encabezado | 56, abajo |
| Demostración | 48, abajo | En «Más» |

- **Los altos y las columnas son fijos.** Lo que se dice cambia dentro de su lugar: la franja elige la redacción más larga que cabe y el resto se cuenta en «+N». Nada empuja a nada.
- La página no se desplaza; se desplazan las listas. Con texto al 200 % en un teléfono, sí, y todo puede ocupar más líneas.
- Los altos están en `rem`: si la persona agranda la letra, crecen juntos.
- Las pantallas de pared son una composición de 1920 x 1080 que escala entera. Ahí nadie puede desplazar: si algo no cabe, se dice con número.

## Tema

Por defecto sigue al sistema. `data-theme="light"` o `"dark"` en `<html>` lo fija; se elige en «Más».

## Letra, espacio y forma

- Montserrat, en un solo archivo variable de 38 kB que entrega el propio servicio ([dependencias](dependencias.md)). Mientras carga, una letra del equipo ajustada al mismo ancho evita que el texto cambie de línea. Horas, esperas y códigos usan `font-variant-numeric: tabular-nums`.
- Texto de 16 px y secundario de 14; en teléfono, 12 solo en pestañas y fichas. La hora del turno, 28. En la pantalla del personal a 1920, entre 30 y 84 px.
- Espacio en múltiplos de 4 px. Radio de 4 px en insignias, 8 en campos y 12 en tarjetas; los botones son redondos en sus extremos.
- Todo control mide al menos 44 px de alto. Un enlace dentro de una frase es la excepción.
- Sombras solo en lo que se abre encima. Movimiento de 160 ms, solo en cambios que la persona provoca; con movimiento reducido, ninguno.

Falta [probar los tamaños con personas y en pantallas reales](verificacion-manual.md).

## Botones

| Forma | Cuándo |
|---|---|
| Lleno | Uno por vista como máximo: lo que toca hacer ahora. En un cuadro, confirmar, y solo cuando ya se puede |
| Con borde | Las demás acciones |
| Subrayado | La segunda acción de una fila |
| Apagado | Se ve y se alcanza con el teclado (`aria-disabled`): dice que existe, y por qué no se puede está al lado |

En la fila, el botón con borde es lo recomendado para esa persona. Pasar a alguien a un box siempre pregunta: un doble clic no puede mover a dos personas.

## Qué interrumpe

1. **Se nombra en la franja, siempre:** C1 esperando, por aclarar con triage C1 o C2, y C2 excedidas. Son contadores: siguen ahí mientras dure el hecho, también en pausa, sin conexión o con el turno terminado.
2. **Se nombra si cabe, y si no se cuenta:** paso por registrar, solicitud rechazada, pendiente de box.
3. **Se ve en su vista:** el resto. Un número en cada pestaña cuenta lo que hay que hacer en ella; Historial no cuenta nunca.

Un aviso nuevo lleva color un minuto; después queda la palabra. Sin sonido ni ventanas que bloqueen. `aria-live="polite"` anuncia solo lo nuevo.

**«Sin avisos urgentes», «Nadie excedida» y «Nadie en la cola» afirman algo sobre ahora.** Solo se escriben con el reloj en marcha y datos de menos de 20 segundos. Si no, en ese lugar dice «Datos de las 11:05» y la causa.

## Quietud

- La lista no cambia mientras alguien actúa en ella: con el puntero encima, hasta 10 segundos sin moverlo; tras tocar o desplazar, 3; con un cuadro abierto o el foco del teclado en una fila, sin límite.
- La cabecera, la franja y las pestañas sí siguen al turno. La lista dice cuántos cambios tiene sin mostrar y ofrece ponerse al día.
- La persona y el box de una confirmación quedan fijos. Si otra pantalla se adelantó, el cuadro lo dice y no deja confirmar.
- Mientras tanto la lista muestra datos viejos, y el servicio valida cada orden con la visita y la hora: un clic sobre algo que ya cambió no hace nada y responde qué pasó.

## Componentes

| Componente | Contenido |
|---|---|
| `Header`, `Tabs` | Nombre, vistas con su contador, hora y salud del reloj, «Más» |
| `Strip` | Personas, sistema de camas y acceso a los avisos |
| `NowCard` | «Qué hago ahora»: hasta dos personas, cada una con su acción |
| `WaitTimes`, `CategoryChips` | Excedidas por categoría de triage, la más excedida y la próxima. El número filtra la lista |
| `QueueTable` | Todas las personas, agrupadas por la categoría con que se atienden: lugar, código, triage, una marca, espera, exceso y dos acciones |
| `Unclear` | «Por aclarar»: qué falta y cómo resolverlo, donde sea que se muestre |
| `Dialog` | El `<dialog>` nativo. El foco entra, Escape cierra y el foco vuelve |
| `BoxPicker` | Los ocho boxes con quién figura en cada uno. Nunca dice «libre»: no lo sabemos |
| `ReceiptLine` | Qué se registró, en el pie de la lista, con «Corregir» si se puede |
| `DemoTools` | Reloj, caída simulada, eventos y archivos. Rotulado «Demostración» |
| `Icon` | Todos los SVG, con `currentColor` |

La categoría de la insignia es siempre la de triage, que fija el objetivo. La categoría con que se atiende la dice el título del grupo.

## Teclado y lectores de pantalla

- Primer elemento: enlace a la lista de la vista. Cambiar de vista lleva el foco a su título.
- La lista es una sola parada del tabulador. Arriba y abajo recorren filas; izquierda y derecha, las acciones de una fila; Inicio y Fin, los extremos.
- Si una actualización quita lo que tenía el foco, este pasa al código de quien tomó el lugar o al título. Nunca a un botón: un Enter que ya venía no hace nada a otra persona.
- El nombre de cada botón dice a quién afecta: «Pedir box, PAC-221».

## Textos

Frases cortas, de tú, con el dato antes que la explicación. Los de la web están en `web/src/lib/texts.ts` y `texts-views.ts`; los del servicio se muestran tal cual llegan.

| Situación | Texto |
|---|---|
| Siguiente | «Sigue», y su código, triage y espera |
| Excedida | «+31 min» |
| Con box | «BOX-3, falta pasar» |
| Su box tiene a otra persona | «su BOX-3: figura PAC-209» |
| Pendiente | «pendiente de box: camas no contestó» |
| Después de un paso | «PAC-221 pasó a BOX-3 a las 11:05. Está en Boxes.» |
| Sin conexión | «Sin conexión», y hace cuánto |
| Nadie en la cola | «Nadie en la cola.» |
