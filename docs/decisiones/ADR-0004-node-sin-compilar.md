# ADR-0004. TypeScript ejecutado por Node, sin dependencias en el servidor

Estado: aceptada

## Decisión

El servidor es TypeScript que Node 24.14 ejecuta directamente, con `node:http`. No hay paso de compilación ni marco web. `tsc` solo revisa tipos, con `erasableSyntaxOnly` para impedir sintaxis que Node no pueda omitir.

## Alternativas

- **Fastify o Express.** Resuelven rutas y validación, pero son unas 15 rutas y la validación de eventos es parte del dominio.
- **Compilar a JavaScript.** Agrega un paso y archivos intermedios sin beneficio para un servicio de este tamaño.

## Consecuencias

- El contenedor no necesita `node_modules`: lleva `src`, la web construida y la jornada de ejemplo.
- Hay que escribir enrutador, lectura de cuerpos con tope, archivos estáticos y stream, con sus pruebas.
- Los imports llevan la extensión `.ts`.
- TypeScript 7 ya no trae la API de JavaScript que Stryker usa para reescribir `tsconfig.json`. `stryker.config.json` apunta a un archivo que no existe para saltar ese paso. La primera corrida de mutación de la fase 1 confirma que funciona aquí.
