# Plan

Cómo se repartió el trabajo y qué cambió respecto de lo previsto.

## Reglas

- Los contratos se escriben primero: `src/contract.ts`, los `types.ts`, `ports.ts` y los límites. Con ellos fijos, cada pista avanza sin esperar a las demás.
- Cada archivo tiene **una sola pista dueña**. Quien necesita un cambio en otro archivo lo pide con su reproducción y sigue con lo que no depende de eso.
- Cada pista paralela usa su propio `git worktree` y su rama, porque los controles miran el repositorio completo y validar una prueba exige romper código a propósito.
- Las ramas se integran una por una, con los controles completos después de cada una.

## Fases

| Fase | Pista | Entregó | Archivos |
|---|---|---|---|
| 0. Fundamentos | | Datos, herramientas, contratos, reglas, tokens y documentos de diseño | Configuración de la raíz, contratos, `docs/` |
| 1. Piezas | A. Dominio | Eventos, cola, hechos, «Por aclarar» y máquina de asignación | `src/domain`, `test/domain` |
| | B. Camas | Conector, simulador y su unión por turno | `src/beds`, `src/simulator`, `src/bed-gateway.ts` y sus pruebas |
| | C. Persistencia | Diario en SQLite | `src/persistence`, `test/persistence` |
| | D. Tablero | Interfaz completa contra tableros de ejemplo | `web`, `test/web` |
| 2. Servicio | E. Aplicación | Turnos, reloj, bitácora, box, lotes y métricas | `src/application`, `test/application` |
| | F. HTTP | Rutas, stream, límites y archivos | `src/http`, `src/config.ts`, `test/http` |
| | J. Costo del dominio | Cuenta de saturación y reintentos sin recorrer todo | `src/domain`, `test/domain` |
| | L. Segunda vuelta | Pruebas para lo que las mutaciones dejaron vivo en las piezas, y los defectos que aparecieron | `src` y `test` de camas, persistencia y tablero |
| | Tablero | Lista de excedidos, tamaños según la distancia y filas más cortas en teléfono | `web` |
| 3. Integración | G. Aceptación | Seis criterios, jornada completa, reinicio, aislamiento y medición de carga | `test/acceptance` |
| | I. Navegador | Recorridos, teclado, foco, axe y anchos | `test/e2e` |
| | Unión | El servicio completo | `src/service.ts`, `src/main.ts` |
| 4. Cierre | En paralelo, un frente por grupo de archivos | Documentos contrastados con el código, operación y revisión de lo integrado | `README.md`, `docs/` y lo que cada frente corrige |
| 5. Uso real | Una sola pista | Órdenes desde el tablero, turno simulado, vistas por uso, camas como sistema aparte y una segunda pasada para simplificar | Todo |

Dentro de una fase, las pistas avanzan en paralelo; una fase parte de lo integrado en la anterior.

## Qué cambió en el camino

- **Aceptación y navegador** eran una sola pista. Se separaron porque una prueba por HTTP no necesita la interfaz terminada.
- **El costo del dominio** no estaba previsto. Al medir el turno lleno, recibir 2.000 eventos con 1.000 personas en la cola tomaba varios segundos ([ADR-0001](decisiones/ADR-0001-proyeccion-por-hora-clinica.md)).
- **La segunda vuelta** tampoco. Al ampliar las pruebas de mutación a todas las capas quedaron casos sin cubrir.
- **El tope de 100 turnos** se midió y se mantuvo ([ADR-0007](decisiones/ADR-0007-aislamiento-y-limites.md)).
- **Contenedor e integración continua** pasaron de la integración al cierre.
- **El uso real cambió más que el plan.** La primera interfaz mostraba todo y ayudaba poco a decidir. Se rehizo por vistas, se quitó lo que no respondía las dos preguntas del problema y cada paso quedó en un clic que se puede deshacer.
- **El sistema de camas partió dentro del mismo proceso.** Así no era un sistema aparte, y su caída era fingida. Ahora corre en su propio contenedor.

## Criterios de término

Para cada pista, en su copia: `pnpm typecheck`, `pnpm lint` y `pnpm test` pasan; cada prueba nueva se vio fallar con el código roto; no hay nombres, correos ni secretos; y están cubiertas las filas de la [estrategia de pruebas](estrategia-de-pruebas.md) que le tocan.

Para el conjunto, los [criterios de éxito](vision-y-arquitectura.md#criterios-de-éxito) y:

- toda cifra de los documentos tiene una prueba, un comando o un cálculo a la vista que la repite;
- la [verificación manual](verificacion-manual.md) dice qué se hizo y qué queda pendiente.

## Riesgos

| Riesgo | Respuesta |
|---|---|
| `node:sqlite` cambia | Versión de Node acotada y uso aislado en dos carpetas |
| Escrituras lentas en otro equipo | Una transacción por paso del reloj. Volver a medir con `node test/acceptance/measure.ts` y bajar el tope de turnos |
| Un navegador distinto de Chrome se comporta distinto | Verificación manual en Firefox y Safari |

## Pendiente de decidir

- Licencia del repositorio.
- Dónde se publicaría y con qué disco: sin disco persistente, un reinicio pierde los turnos.
