# ADR-0004. TypeScript ejecutado por Node, sin dependencias en el servidor

Estado: aceptada

## Contexto

El enunciado admite cualquier lenguaje. El trabajo es de esperas, reintentos, límites de tiempo y pantallas en vivo, casi sin cálculo pesado, y hay una interfaz web que consume los mismos datos que entrega el servicio.

## Decisión

El servidor es TypeScript que Node 24.14 ejecuta directamente, con `node:http`. No hay paso de compilación ni marco web. `tsc` solo revisa tipos, con `erasableSyntaxOnly` para impedir sintaxis que Node no pueda omitir.

## Alternativas

- **Python con FastAPI.** Igual de capaz para este problema. Serían dos lenguajes y un contrato que mantener sincronizado entre servicio e interfaz. Aquí `src/contract.ts` lo usan ambos y un cambio incompatible no pasa la revisión de tipos.
- **.NET.** Sólido y con mejor rendimiento, que aquí no hace falta. Tiene el mismo costo de separar servidor e interfaz.
- **Fastify o Express.** Resuelven rutas y validación, pero son 15 rutas y la validación de eventos es parte del dominio.
- **Compilar a JavaScript.** Agrega un paso y archivos intermedios sin beneficio para un servicio de este tamaño.

## Consecuencias

- El servidor es un solo hilo: un cálculo largo detiene a todos. Por eso hay topes por turno y los lotes ceden el control.
- Para ejecutar no hace falta `node_modules`: bastan `package.json`, `src`, la web construida en `dist` y la jornada de ejemplo.
- Hay que escribir enrutador, lectura de cuerpos con tope, archivos estáticos y stream, con sus pruebas.
- Los imports llevan la extensión `.ts`.
- TypeScript 7 ya no trae la API de JavaScript que Stryker usa para reescribir `tsconfig.json`. `stryker.config.json` apunta a un archivo que no existe para saltar ese paso.
