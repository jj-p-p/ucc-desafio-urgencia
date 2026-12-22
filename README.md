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

Abre <http://127.0.0.1:8080>. Parten dos contenedores: `tablero`, con la cola y la web, y `camas`, el sistema de camas simulado. Solo se hablan por HTTP y cada uno guarda sus propios datos. `docker compose down` los detiene sin borrar nada.

Para correrlo sin Docker, respaldarlo o cambiar opciones, está [operación](docs/operacion.md).

## Recorrido de tres minutos

1. **La cola a las 11:05.** Pulsa «Ver la jornada de ejemplo» y luego «Ir a las 11:05». La primera fila dice «Sigue». Arriba, cada categoría muestra cuántas personas están atrasadas; al tocarla queda solo esa categoría. PAC-103, PAC-104, PAC-101 y PAC-102, las del primer ejemplo oficial, aparecen en ese orden entre las 26 de la jornada completa.
2. **Por qué alguien subió.** Abre PAC-104: es C4 y se atiende como C3, porque espera 245 min > 2 x 120 min.
3. **La cola a las 12:00.** En «Demostración», «Ir a las 12:00». Quedan 25 personas, en el orden del ejemplo oficial. En «Historial», «Métricas», están los 161 eventos: 152 aceptados, 5 repetidos y 4 rechazados.
4. **Se cae el sistema de camas, de verdad.** Ejecuta `docker compose stop camas` y pide box para la primera persona. En unos 10 segundos se agotan los tres intentos: queda «pendiente de box», conserva su lugar, y el resto del tablero sigue funcionando. Con «Elegir box» puedes pasarla a mano.
5. **Vuelve.** Ejecuta `docker compose start camas`. El servicio insiste solo, con la misma clave, y el box aparece en la fila sin tocar nada.
6. **Un turno completo.** En el inicio, abre un turno simulado y decide tú: un clic pide box, otro pasa a la persona y, en «En atención», otro registra su alta. «Deshacer» queda a mano unos segundos.

## Comprobar

Aquí sí hacen falta Node 24.14 y pnpm 11.7 (`corepack pnpm` si no lo tienes). Primero, `pnpm install --frozen-lockfile`.

| Comando | Qué revisa |
|---|---|
| `pnpm test` | Unas 3.200 pruebas, en menos de un minuto |
| `pnpm check` | Estilo, tipos, pruebas con cobertura y construcción |
| `pnpm test:e2e` | Unos 200 casos en escritorio y teléfono, con accesibilidad. Requiere `pnpm build` y Chrome |
| `node test/acceptance/measure.ts` | Tiempos y carga del servicio completo |

Los seis criterios del enunciado están uno por uno, por HTTP, en [criteria.test.ts](test/acceptance/criteria.test.ts). Qué cubre cada nivel y qué error detecta cada prueba está en la [estrategia de pruebas](docs/estrategia-de-pruebas.md).

## Decisiones clave

- **El orden de llegada de los eventos no importa.** El estado se calcula desde el conjunto de eventos, por hora clínica. Lo que contradice al resto se rechaza con un código y, si puede ocultar a alguien, la persona pasa a «Por aclarar» ([ADR-0001](docs/decisiones/ADR-0001-proyeccion-por-hora-clinica.md)).
- **Escalar se deduce; la saturación se evalúa con cada evento.** Es lo que reproduce los ejemplos oficiales ([ADR-0002](docs/decisiones/ADR-0002-escalamiento-y-saturacion.md)).
- **Pedir box no toca la cola.** Hay una clave por espera, guardada antes de enviar. «Pendiente» significa resultado desconocido y se resuelve repitiendo esa clave ([ADR-0003](docs/decisiones/ADR-0003-asignacion-separada.md)).
- **Camas es otro sistema.** La cola pide y camas indica; ninguno lee los datos del otro ([ADR-0006](docs/decisiones/ADR-0006-reloj-y-simulador.md)).
- **Servidor sin dependencias.** Node ejecuta TypeScript sin compilar ([ADR-0004](docs/decisiones/ADR-0004-node-sin-compilar.md)) y guarda en SQLite antes de responder ([ADR-0005](docs/decisiones/ADR-0005-sqlite-como-diario.md)).
- **El tablero solo muestra.** Recibe el estado completo y no recalcula reglas ([ADR-0008](docs/decisiones/ADR-0008-tablero-web.md)).

## Límites conocidos

- No hay cuentas ni permisos: quien tiene el enlace de un turno puede operarlo.
- Es un solo proceso sobre un archivo. Qué faltaría para varias salas está en [visión y arquitectura](docs/vision-y-arquitectura.md#qué-haría-falta-para-varias-salas).
- Nadie puede registrar que alguien se fue sin ser atendido: no existe ese evento, y la persona sigue en la cola.
- La alerta de saturación espera al siguiente evento, como en los ejemplos. El conteo del tablero sí está al día.
- Una C2 atrasada genera alerta, pero no escala.
- En la jornada de ejemplo hay boxes con varias personas, porque a los datos les faltan salidas. Desde el tablero no se puede pasar a nadie a un box en uso, salvo que una C1 lo comparta.
- Solo se probó en Chrome. Falta revisar lector de pantalla, Firefox, Safari, un teléfono real y un corte de energía: los pasos están en [verificación manual](docs/verificacion-manual.md).

## Documentación

- [Visión y arquitectura](docs/vision-y-arquitectura.md), [supuestos y preguntas al equipo clínico](docs/supuestos.md) y [decisiones](docs/decisiones)
- [Contrato HTTP](src/contract.ts), con todas las rutas y códigos
- [Sistema de diseño](docs/sistema-de-diseno.md)
- [Plan](docs/plan.md) y [uso de IA](docs/uso-de-ia.md)

## Licencias de terceros

La web construida incluye React, React DOM y Scheduler, con licencia MIT, y la letra Montserrat, con licencia OFL; sus avisos se publican con ella. El servidor no incluye bibliotecas. Las herramientas de desarrollo, con su versión y licencia, están en [dependencias](docs/dependencias.md).
