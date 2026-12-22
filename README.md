# Urgencia: quién sigue y a quién se le pasó el tiempo

Servicio y tablero web para la jefatura de turno de una urgencia. Recibe eventos de llegada, triage y atención, que pueden venir repetidos, atrasados o sin sentido. Con ellos:

- ordena la cola por categoría y espera, y explica por qué subió alguien;
- avisa a quién se le pasó su tiempo objetivo;
- pide box a un sistema de camas que demora y falla, sin duplicar boxes ni sacar a nadie de la cola.

Es un prototipo. Los datos son ficticios y los tiempos objetivo son los del desafío, no una indicación clínica.

## Ejecutar

Necesitas Node 24.14 o una versión 24 posterior, pnpm 11.7.0 y un navegador actual. Desde la carpeta del repositorio:

```
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Abre <http://127.0.0.1:8080>. El sistema de camas simulado parte junto con el servicio.

- Sin pnpm instalado, escribe `corepack pnpm` en vez de `pnpm`: Corepack viene con Node 24 y descarga la versión indicada.
- Al partir, Node avisa que SQLite es experimental. Es lo esperado.
- El puerto y las demás opciones están en [.env.example](.env.example).
- Los turnos se guardan en `data/`, así que siguen ahí al reiniciar.

## Recorrido de tres minutos

1. **La cola a las 11:05.** Pulsa «Abrir la jornada» y, en «Demostración», «Ir a las 11:05». Arriba están las dos respuestas: quién sigue y quiénes están excedidos. Las cuatro personas del primer ejemplo oficial aparecen en su orden: PAC-103, PAC-104, PAC-101 y PAC-102, en los lugares 6, 9, 11 y 18, porque aquí está la jornada completa. PAC-104 dice «Escalada de C4 a C3» y el motivo: espera 245 min > 2 x 120 min.
2. **La cola a las 12:00.** Pulsa «Ir a las 12:00». Quedan 25 personas, en el orden del ejemplo oficial. En «Métricas» se ven los 161 eventos: 152 aceptados, 5 repetidos y 4 rechazados.
3. **Se cae el sistema de camas.** Activa «Simular una caída» y pide box para PAC-204. En unos 10 segundos se agotan los tres intentos: queda «Pendiente de box», con aviso arriba, y sigue primera en la cola.
4. **Recarga y reinicio.** Recarga la página: vuelve el mismo turno. Detén el servicio con Ctrl+C: el tablero conserva la cola y dice de cuándo son los datos. Ejecuta otra vez `pnpm start`: se pone al día solo, con las mismas personas y la solicitud pendiente.
5. **Vuelve el sistema de camas.** Desactiva la caída. El servicio insiste cada 15 segundos con la misma clave, o puedes pulsar «Reintentar». Al hacer clic en PAC-204 se ve cada intento y toda su historia.

## Comprobar

| Comando | Qué revisa |
|---|---|
| `pnpm test` | Unas 1.200 pruebas, en menos de un minuto |
| `pnpm test:e2e` | 98 casos en escritorio y móvil, con accesibilidad. Requiere `pnpm build` y Chrome |
| `pnpm check` | Estilo, tipos, pruebas con cobertura y construcción |
| `node test/acceptance/measure.ts` | Tiempos y carga del servicio completo |

Los seis criterios del enunciado están uno por uno, por HTTP, en [criteria.test.ts](test/acceptance/criteria.test.ts). Qué cubre cada nivel y qué mutaciones detecta está en la [estrategia de pruebas](docs/estrategia-de-pruebas.md).

## Decisiones clave

- **El orden de llegada de los eventos no importa.** El estado se calcula desde el conjunto de eventos, por hora clínica. Lo que contradice al resto se rechaza con un código y, si puede ocultar a alguien, la persona pasa a «Por aclarar» ([ADR-0001](docs/decisiones/ADR-0001-proyeccion-por-hora-clinica.md)).
- **Escalar se deduce; la saturación se evalúa con cada evento.** Es lo que reproduce los ejemplos oficiales ([ADR-0002](docs/decisiones/ADR-0002-escalamiento-y-saturacion.md)).
- **Pedir box no toca la cola.** Hay una clave por espera, guardada antes de enviar. «Pendiente» significa resultado desconocido y se resuelve repitiendo esa clave ([ADR-0003](docs/decisiones/ADR-0003-asignacion-separada.md)).
- **Servidor sin dependencias.** Node ejecuta TypeScript sin compilar ([ADR-0004](docs/decisiones/ADR-0004-node-sin-compilar.md)) y guarda en SQLite antes de responder ([ADR-0005](docs/decisiones/ADR-0005-sqlite-como-diario.md)).
- **La demostración usa el mismo camino que un turno real**: reloj por turno y sistema de camas por HTTP ([ADR-0006](docs/decisiones/ADR-0006-reloj-y-simulador.md)), con turnos aislados y topes ([ADR-0007](docs/decisiones/ADR-0007-aislamiento-y-limites.md)).
- **El tablero solo muestra.** Recibe el estado completo y no recalcula reglas ([ADR-0008](docs/decisiones/ADR-0008-tablero-web.md)).

## Límites conocidos

- No hay cuentas ni permisos: quien tiene el enlace de un turno puede operarlo.
- Es un solo proceso sobre un archivo. No admite varias instancias.
- Nadie puede registrar que alguien se fue sin ser atendido: no existe ese evento, y la persona sigue en la cola.
- La alerta de saturación espera al siguiente evento, como en los ejemplos. El conteo del tablero sí está al día.
- C2 excedido alerta, pero no escala.
- El sistema de camas simulado no tiene capacidad ni libera boxes: su contrato no lo incluye.
- Solo se probó en Chrome. Falta revisar lector de pantalla, Firefox, Safari, teléfono y pantalla de sala reales, y un corte de energía: los pasos están en [verificación manual](docs/verificacion-manual.md).

## Documentación

- [Visión y arquitectura](docs/vision-y-arquitectura.md), [supuestos y preguntas al equipo clínico](docs/supuestos.md) y [decisiones](docs/decisiones)
- [Contrato HTTP](src/contract.ts), con todas las rutas y códigos
- [Operación](docs/operacion.md)
- [Sistema de diseño](docs/sistema-de-diseno.md)
- [Plan](docs/plan.md) y [uso de IA](docs/uso-de-ia.md)

## Licencias de terceros

La web construida incluye React, React DOM y Scheduler, con licencia MIT. El servidor no incluye bibliotecas. Las herramientas de desarrollo, con su versión y licencia, están en [dependencias](docs/dependencias.md).
