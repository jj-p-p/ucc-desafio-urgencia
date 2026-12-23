# ADR-0008. Tablero con React, CSS plano y stream de tableros

Estado: aceptada

## Decisión

- React 19 y Vite, sin biblioteca de componentes, de estado ni de rutas. CSS plano sobre `tokens.css`.
- Cada vista tiene su dirección: `/cola`, `/triage`, `/boxes`. Todo botón y diálogo sale de un solo componente, y Biome rechaza los demás.
- Un solo archivo de JavaScript, sin partes diferidas.
- `GET /stream` usa eventos enviados por el servidor. Cada mensaje trae el **tablero completo** con el identificador del arranque del servicio y un número de versión, como máximo uno cada 250 ms.
- La interfaz muestra lo que recibe. No ordena, no calcula escalamientos y no adelanta resultados.
- Colores con `light-dark()`: un solo lugar para ambos temas.
- Montserrat, servida por el propio servicio en un archivo de 38 kB: nada se pide a otro sitio y la política de contenido sigue cerrada.

## Alternativas

- **WebSocket.** Las órdenes ya van por HTTP; solo hace falta un sentido.
- **Enviar solo cambios.** Menos datos, pero obliga a reconstruir el estado en el navegador. Con la jornada completa y 46 personas en la cola, un tablero pesa 49 kB y viaja sin comprimir.
- **Sin React.** Ahorraría la mayor parte del JavaScript, a cambio de escribir a mano actualizaciones, foco y panel lateral.
- **Letra del sistema.** Sin peso ni licencia, pero cambia de ancho en cada equipo, y aquí los altos y columnas son fijos.

## Consecuencias

- El JavaScript construido pesa 116 kB comprimido. Se probó cargar por partes: ahorraba unos 20 kB en la primera visita, pero una pestaña abierta durante una actualización pedía archivos que ya no existían y quedaba en blanco.
- La licencia de la letra acompaña al archivo y se publica con la web construida.
- Tras un corte, la página se reconecta y el primer mensaje ya trae todo.
- El cliente descarta versiones menores a la que muestra solo si son del mismo arranque. Tras un reinicio la cuenta parte de nuevo y el tablero siempre se acepta; si no, la pantalla quedaría congelada con datos viejos.
- Sin conexión, los datos siguen visibles con su antigüedad.
