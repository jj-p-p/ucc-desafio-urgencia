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
8. Es un prototipo con datos ficticios, y lo dice en todas sus pantallas.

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
- C1 y el atraso comparten rojo. No se confunden porque la categoría es un cuadrado sólido con «C1», y el atraso es un texto con los minutos de más.
- C1 y C2 van sólidas; C4 y C5, en tono claro: lo urgente pesa más. C3, C4 y C5 llevan siempre borde: su fondo solo no contrasta con el de la tarjeta.
- `border` no puede ser lo único que delimite un control.

Una prueba revisa 78 pares de color en ambos temas: 4,5 para texto y 3 para formas. Otra impide usar un nombre sin definir o un color escrito fuera de `tokens.css`.

## Vistas

Una vista por trabajo, con el mismo encabezado. Cada una es una ruta ([ADR-0009](decisiones/ADR-0009-vistas.md)).

| Vista | Pregunta que responde |
|---|---|
| Cola, `/cola` | Quién sigue, a quién se le pasó el tiempo y qué hacer con cada persona |
| Triage, `/triage` | A quién falta clasificar y qué datos faltan por aclarar |
| En atención, `/boxes` | Quién está en cada box, hace cuánto, y a quién dar el alta |
| Historial, `/historial` | Qué cambió desde el relevo, qué queda abierto, qué se recibió y las métricas |
| Pantalla del personal, `/personal` | Lo mismo que la Cola, para leer a tres metros. Sin un solo control |

## Marco

| Zona | Desde 1280 px | Hasta 1279 px |
|---|---|---|
| Encabezado | 56, con las pestañas, lo urgente y la hora | 56, con lo urgente y la hora |
| Atrasadas por categoría | Una fila de cinco botones sobre la lista | Igual |
| Fila y título de grupo | 48 y 32 | 70 y 28 |
| Columna derecha de la Cola | Los ocho boxes: 448, o 400 bajo 1440 | No hay: están en «En atención» |
| Pestañas | En el encabezado | 56, abajo |
| Demostración | 48, abajo | En «Más» |

- **Los altos y las columnas son fijos.** Lo que se dice cambia dentro de su lugar. Si hay más de un aviso urgente, el resto se cuenta en «+N».
- La página no se desplaza; se desplazan las listas. Con texto al 200 % en un teléfono, sí, y todo puede ocupar más líneas.
- Los altos están en `rem`: si la persona agranda la letra, crecen juntos.
- La pantalla del personal es una composición de 1920 x 1080 que escala entera. Ahí nadie puede desplazar: si algo no cabe, se dice con número.

## Tema

Por defecto sigue al sistema. `data-theme="light"` o `"dark"` en `<html>` lo fija; se elige en «Más».

## Letra, espacio y forma

- Montserrat, en un solo archivo variable de 38 kB que entrega el propio servicio ([dependencias](dependencias.md)). Mientras carga, una letra del equipo ajustada al mismo ancho evita que el texto cambie de línea. Horas, esperas y códigos usan `font-variant-numeric: tabular-nums`.
- Texto de 16 px y secundario de 14; en teléfono, 12 solo en pestañas y fichas. La hora del turno, 28. En la pantalla del personal a 1920, entre 30 y 84 px.
- Espacio en múltiplos de 4 px. Radio de 4 px en insignias, 8 en campos y 12 en tarjetas; los botones son redondos en sus extremos.
- En pantallas angostas los controles miden al menos 42 px de alto; en escritorio, 36. Las excepciones son los enlaces dentro de una frase, el aviso de salidas que faltan en la tarjeta de un box (24 px) y el código de cada persona, que abre su ficha (22 px).
- Sombras solo en lo que se abre encima. Movimiento de 160 ms, solo en cambios que la persona provoca; con movimiento reducido, ninguno.

Falta [probar los tamaños con personas y en pantallas reales](verificacion-manual.md).

## Botones

El color dice qué hace.

| Botón | Cuándo |
|---|---|
| Azul | Pedir box, y la acción principal de un cuadro. Lleno en quien sigue y en tono claro en los demás |
| Verde | Pasar a alguien a un box |
| Rojo | Dar el alta |
| Con borde | Las demás acciones |
| Subrayado | Lo que se usa poco |
| Apagado | Se ve y se alcanza con el teclado (`aria-disabled`). Dice qué se espera: «Buscando box…», «Espera BOX-3» |

Pasar a alguien y darle el alta son un clic, sin pregunta. Durante 6 segundos la fila dice qué pasó y ofrece «Deshacer»; después se puede corregir desde la ficha. El mismo botón no puede mover a dos personas: tras el clic la fila queda en su lugar hasta que se va.

## Campos

Son los del navegador, con el estilo del tablero en `base.css`: así el teclado, el lector de pantalla y el teclado del teléfono funcionan sin código propio.

- **Listas:** la que se abre también lleva los colores, la letra y las esquinas del tablero, con una marca en lo elegido (`appearance: base-select`). Un navegador que no lo admite muestra la suya y funciona igual.
- **Fecha y hora:** el calendario que se abre es el del navegador, que no deja cambiarlo; sigue el tema claro u oscuro.

## Qué interrumpe

1. **En el encabezado, en todas las vistas:** C1 esperando, alguien por aclarar con triage C1 o C2, una C2 que acaba de pasar su plazo, camas que no responde, alguien pendiente de box y cuántas C2 van atrasadas, en ese orden. Sin conexión, eso va primero. Se ve el primero; los demás se cuentan.
2. **En su fila o su tarjeta:** el resto. «En atención» marca en amarillo a quien lleva más de 90 minutos y pregunta si ya salió.
3. **En las pestañas:** un número con lo que hay que hacer en ella. Historial no cuenta nunca.

Sin sonido ni ventanas que bloqueen. `aria-live="polite"` anuncia solo lo nuevo.

**«Nadie en la cola» afirma algo sobre ahora.** Solo se escribe con el reloj en marcha y datos de menos de 20 segundos. Si no, dice de qué hora son los datos y la causa.

## Quietud

- La lista sigue siempre al turno. Quien pasa a un box o sale se queda 6 segundos en su lugar, con «Deshacer», y después se va.
- Si otra pantalla se adelantó, el cuadro lo dice y no deja confirmar. El servicio valida cada orden con la visita: un clic sobre algo que ya cambió no hace nada y responde qué pasó.

## Componentes

| Componente | Contenido |
|---|---|
| `Button` | Todos los botones de la aplicación. Biome rechaza un `<button>` suelto |
| `Dialog` | Todos los cuadros, sobre el `<dialog>` nativo. El foco entra, Escape cierra y el foco vuelve |
| `Icon` | Todos los SVG, con `currentColor` |
| `Header`, `Tabs`, `ViewLink` | Nombre, vistas con su contador, hora y «Más». Las vistas son enlaces de verdad |
| `Urgent` | Lo que no puede esperar, en el encabezado |
| `WaitTimes` | Atrasadas por categoría de triage. Cada una filtra la lista |
| `QueueTable` | Todas las personas, agrupadas por la categoría con que se atienden: código, triage, espera, atraso y su botón |
| `BoxTiles` | Los ocho boxes al lado de la cola |
| `Unclear` | «Por aclarar»: qué falta y cómo resolverlo, donde sea que se muestre |
| `BoxPicker` | Los ocho boxes con quién está en cada uno, para elegir a mano |
| `ReceiptLine` | Qué se registró, en el pie de la lista, con «Corregir» si se puede |
| `DemoTools` | Reloj, caída simulada, eventos y archivos. Rotulado «Demostración» |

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
| Atrasada | «+31 min» |
| Con box | «Pasar a BOX-3», en el botón |
| Su box tiene a otra persona | «Espera BOX-3», y «BOX-3 lo usa PAC-209» |
| Pendiente | «pendiente de box» |
| Después de un paso | «Pasó a BOX-3», con «Deshacer» |
| Sin conexión | «Sin conexión», y hace cuánto |
| Nadie en la cola | «Nadie en la cola.» |
