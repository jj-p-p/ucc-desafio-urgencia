# ADR-0008. Tablero con React, CSS plano y stream de tableros

Estado: aceptada

## Decisión

- React 19 y Vite, sin biblioteca de componentes, de estado ni de rutas. CSS plano sobre `tokens.css`.
- `GET /stream` usa eventos enviados por el servidor. Cada mensaje trae el **tablero completo** con el identificador del arranque del servicio y un número de versión, como máximo uno cada 250 ms.
- La interfaz muestra lo que recibe. No ordena, no calcula escalamientos y no adelanta resultados.
- Colores con `light-dark()`: un solo lugar para ambos temas.
- Letra del sistema, sin archivos que descargar.

## Alternativas

- **WebSocket.** Las órdenes ya van por HTTP; solo hace falta un sentido.
- **Enviar solo cambios.** Menos datos, pero obliga a reconstruir el estado en el navegador. Con la jornada completa y 46 personas en la cola, un tablero pesa 49 kB y viaja sin comprimir.
- **Sin React.** Ahorraría la mayor parte del JavaScript, a cambio de escribir a mano actualizaciones, foco y panel lateral.
- **Letra descargada.** Más identidad, más peso y otra licencia.

## Consecuencias

- El JavaScript construido pesa 83 kB comprimido.
- Tras un corte, la página se reconecta y el primer mensaje ya trae todo.
- El cliente descarta versiones menores a la que muestra solo si son del mismo arranque. Tras un reinicio la cuenta parte de nuevo y el tablero siempre se acepta; si no, la pantalla quedaría congelada con datos viejos.
- Sin conexión, los datos siguen visibles con su antigüedad.
