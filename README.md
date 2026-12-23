# Urgencia: quién sigue y a quién se le pasó el tiempo

Servicio y tablero web para la jefatura de turno de una urgencia. Recibe eventos de llegada, triage y atención, que pueden venir repetidos, atrasados o sin sentido. Con ellos:

- ordena la cola por categoría y espera, y explica por qué subió alguien;
- avisa a quién se le pasó su tiempo objetivo;
- pide box a un sistema de camas que demora y falla, sin duplicar boxes ni sacar a nadie de la cola.

Es un prototipo. Los datos son ficticios y los tiempos objetivo son los del desafío, no una indicación clínica.

## Ejecutar

Necesitas Docker con Compose. Desde la carpeta del repositorio:

```
docker compose up -d --build --wait
```

Abre <http://127.0.0.1:8080>. Parten dos contenedores: `tablero`, con la cola y la web, y `camas`, el sistema de camas simulado. Solo se hablan por HTTP y cada uno guarda sus propios datos. `docker compose down` detiene y quita los contenedores, pero no borra los datos: quedan en sus volúmenes.

Para correrlo sin Docker, respaldarlo o cambiar opciones, está [operación](docs/operacion.md).

## Recorrido de tres minutos

1. **La cola a las 11:05.** En el inicio, pulsa «Ver la jornada de ejemplo» y luego «Ir a las 11:05». La primera fila dice «Sigue». Al tocar una categoría de arriba, queda solo esa categoría. PAC-103, PAC-104, PAC-101 y PAC-102, las del primer ejemplo oficial, aparecen en ese orden. Si el navegador abre un turno anterior, sal con «Abrir un turno nuevo», que aparece en la tarjeta del turno terminado y en el formulario de llegadas cuando el turno ya no recibe llegadas. Si quedan personas en espera, el mismo botón abre antes un diálogo, y hay que confirmar ahí. En una ventana privada no hay turno anterior.
2. **Por qué alguien subió.** Abre PAC-104: es C4 y se atiende como C3, porque espera 245 min > 2 x 120 min.
3. **La cola a las 12:00 y una caída.** En «Demostración», «Ir a las 12:00»: quedan 25 personas, en el orden del ejemplo oficial. En «Historial», «Métricas», están los 161 eventos: 152 aceptados, 5 repetidos y 4 rechazados. Luego pulsa «Simular una caída» y pide box para la primera persona: cuando una ronda de tres intentos se agota, queda «pendiente de box» y conserva su lugar. «Elegir box» permite pasarla a mano. Al volver a pulsar «Simular una caída», el box llega solo cuando una ronda responde. En local, la caída también se hace de verdad con `docker compose stop camas` y `docker compose start camas`.

## Turno completo (opcional)

Desde el inicio, «Probar un turno simulado» deja decidir a la jefatura a quién pasa a un box. Un clic pide box, otro pasa a la persona y, en «En atención», otro registra su alta. «Deshacer» queda a mano unos segundos.

## Comprobar

Aquí sí hacen falta Node 24.14 y pnpm 11.7 (`corepack pnpm` si no lo tienes). Primero, `pnpm install --frozen-lockfile`.

| Comando | Qué revisa |
|---|---|
| `pnpm test` | 89 archivos y 3.292 pruebas |
| `pnpm check` | Estilo, tipos, pruebas con cobertura y construcción |
| `pnpm test:e2e` | 216 casos en escritorio y teléfono, con accesibilidad. Requiere `pnpm build` y Chrome |
| `node test/acceptance/measure.ts` | Tiempos y carga del servicio completo |

Los seis criterios del enunciado están uno por uno, por HTTP, en [criteria.test.ts](test/acceptance/criteria.test.ts). Qué cubre cada nivel y qué error detecta cada prueba está en la [estrategia de pruebas](docs/estrategia-de-pruebas.md).

## Estructura

- `src/domain`: reglas puras, sin entrada ni salida. Lectura de eventos, cola por hora clínica, escalamiento y saturación.
- `src/application`: casos de uso del turno: cola, asignación de box, alertas y límites.
- `src/persistence`: SQLite como diario de eventos y de solicitudes de box.
- `src/beds`: conector del sistema de camas: tiempos, reintentos y claves.
- `src/simulator`: sistema de camas simulado, en un proceso aparte y con sus datos.
- `src/http`: API HTTP, con las rutas y códigos de [src/contract.ts](src/contract.ts).
- `web`: tablero, que muestra el estado que recibe y no recalcula reglas.

El enunciado pedía API, CLI o pruebas. El tablero es un extra: la jefatura necesita ver la cola y las alertas mientras ocurren. Por eso no tiene reglas propias y todo lo que muestra sale del servicio ([ADR-0008](docs/decisiones/ADR-0008-tablero-web.md)).

## Modelo de estados

Persona: `llegada` la deja en «esperando triage»; `triage` la pasa a «en cola»; `inicio_atencion` la pasa a «en atención»; `alta` o `hospitalizacion` la cierran. Una llegada posterior a un alta u hospitalización abre un episodio nuevo. Cualquier otra combinación se rechaza con un código y no cambia la etapa.

Asignación de box, una máquina aparte: `solicitando`, `pendiente_de_box`, `asignado`, `requiere_revision`, `reemplazada` y `cerrada`. Conseguir box no saca a nadie de la cola; solo lo hace `inicio_atencion`. Las tablas completas están en [visión y arquitectura](docs/vision-y-arquitectura.md#modelo-de-estados).

## Decisiones clave

- **El orden de llegada de los eventos no importa.** El estado se calcula desde el conjunto de eventos, por hora clínica. Lo que contradice al resto se rechaza con un código y, si puede ocultar a alguien, la persona pasa a «Por aclarar» ([ADR-0001](docs/decisiones/ADR-0001-proyeccion-por-hora-clinica.md)).
- **Escalar se deduce; la saturación se evalúa con cada evento.** Es lo que reproduce los ejemplos oficiales ([ADR-0002](docs/decisiones/ADR-0002-escalamiento-y-saturacion.md)).
- **Pedir box no toca la cola.** Hay una clave por espera, guardada antes de enviar. «Pendiente» significa resultado desconocido y se resuelve repitiendo esa clave ([ADR-0003](docs/decisiones/ADR-0003-asignacion-separada.md)).
- **Camas es otro sistema.** La cola pide y camas indica; ninguno lee los datos del otro ([ADR-0006](docs/decisiones/ADR-0006-reloj-y-simulador.md)).
- **Servidor sin dependencias.** Node ejecuta TypeScript sin compilar ([ADR-0004](docs/decisiones/ADR-0004-node-sin-compilar.md)) y guarda en SQLite antes de responder ([ADR-0005](docs/decisiones/ADR-0005-sqlite-como-diario.md)).
- **El tablero solo muestra.** Recibe el estado completo y no recalcula reglas ([ADR-0008](docs/decisiones/ADR-0008-tablero-web.md)).

## Datos

Los datos de [test/fixtures](test/fixtures) son el paquete de datos ficticio del desafío. Se usan solo para evaluar el servicio y no corresponden a personas reales. Los tiempos objetivo son los del desafío.

## Límites conocidos

- No hay cuentas ni permisos: quien tiene el enlace de un turno puede operarlo.
- Es un solo proceso sobre un archivo. Qué faltaría para varias salas está en [visión y arquitectura](docs/vision-y-arquitectura.md#qué-haría-falta-para-varias-salas).
- Nadie puede registrar que alguien se fue sin ser atendido: no existe ese evento, y la persona sigue en la cola.
- La alerta de saturación se evalúa al procesar cada evento, también si se rechaza. Si una persona pasa a C3 sin que llegue ningún evento, la alerta sale con el siguiente evento o no sale. El conteo del tablero sí está al día.
- Una C2 atrasada genera alerta, pero no escala.
- En la jornada de ejemplo hay boxes con varias personas, porque a los datos les faltan salidas. Desde el tablero no se puede pasar a nadie a un box en uso, salvo que una C1 lo comparta.
- Solo se probó en Chrome. Falta revisar lector de pantalla, Firefox, Safari, un teléfono real y un corte de energía: los pasos están en [verificación manual](docs/verificacion-manual.md).

## Documentación

- [Defensa: qué pasa si el sistema de camas cae dos horas de noche, y otras preguntas de diseño](docs/defensa.md)
- [Contexto entregado a la IA y encargos representativos](docs/contexto-para-ia.md)
- [Visión y arquitectura](docs/vision-y-arquitectura.md), [supuestos y preguntas al equipo clínico](docs/supuestos.md) y [decisiones](docs/decisiones)
- [Contrato HTTP](src/contract.ts), con todas las rutas y códigos
- [Sistema de diseño](docs/sistema-de-diseno.md)
- [Plan](docs/plan.md), [uso de IA](docs/uso-de-ia.md) y [estrategia de pruebas](docs/estrategia-de-pruebas.md)

## Cómo se probó

- 89 archivos y 3.292 pruebas automáticas, y 216 casos en navegador, en escritorio y teléfono, con revisión de accesibilidad.
- Mutación: 96,58 % de puntaje en la última corrida registrada, sobre 322 mutantes de dos módulos del dominio (`src/domain/parse.ts` y `src/domain/unresolved.ts`). La corrida no cubre el resto del proyecto, y su informe de `unresolved.ts` mide una versión anterior del archivo. Detalle en [estrategia de pruebas](docs/estrategia-de-pruebas.md#mutación-cifra-vigente).
- Un segundo cálculo independiente de la cola coincide con el motor en cada minuto de la jornada.
- Se mató el servicio durante solicitudes de box y se volvió a abrir con los mismos datos.

## Uso de IA

El código, las pruebas y los documentos se escribieron con Claude Code, usando un modelo de IA de Anthropic. La persona que entrega eligió el problema, fijó las reglas de trabajo, decidió las prioridades y usó el tablero para encontrar lo que había que cambiar. Lo que la IA propuso y se corrigió, y cómo se comprobó, está en [uso de IA](docs/uso-de-ia.md). Los encargos representativos y su contexto están en [contexto entregado a la IA](docs/contexto-para-ia.md).

## Licencias de terceros

La web construida incluye React, React DOM y Scheduler, con licencia MIT, y la letra Montserrat, con licencia OFL; sus avisos se publican con ella. El servidor no incluye bibliotecas. Las herramientas de desarrollo, con su versión y licencia, están en [dependencias](docs/dependencias.md).
