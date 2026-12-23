# Uso de IA

El código, las pruebas y los documentos de este repositorio los escribió un modelo de IA de Anthropic
desde Claude Code. La persona que entrega eligió el problema, fijó las reglas de trabajo y las
prioridades, decidió qué cambiar y responde por el resultado.

El contexto que recibió la IA, los encargos más relevantes y lo que se rechazó o corrigió de cada uno
están en [contexto-para-ia.md](contexto-para-ia.md).

## Cómo se usó la IA

1. **Primero los acuerdos.** Se escribieron la visión, los supuestos, las decisiones y los contratos
   entre partes antes del código. Las dudas del enunciado se resolvieron contra los ejemplos
   oficiales y quedaron en [supuestos.md](supuestos.md).
2. **Partes acotadas.** Cada parte del código (dominio, conector de camas, persistencia, aplicación,
   servicio HTTP y tablero) se construyó y probó por separado, con sus propias pruebas.
3. **Nada se da por bueno sin comprobarlo.** Lo que la IA informaba se contrastó con el código, con la
   salida real de los comandos y con los ejemplos oficiales. Cuando algo no se pudo comprobar, se dice
   como no comprobado.
4. **La persona usó el producto y lo devolvió varias veces.** De ahí salieron los cambios más grandes:
   camas como sistema aparte, un box por persona, un clic por paso y menos cosas en pantalla. Cada
   devolución se trató como un encargo concreto: se reprodujo, se corrigió y se verificó.
5. **Lo integrado se vuelve a comprobar completo.** Al integrar se corrieron de nuevo todos los
   controles, y el resultado se comparó con la cola, los rechazos y las alertas oficiales.

## Cómo se comprobó

- Las pruebas se validan rompiendo el código a propósito: si nada falla, la prueba no sirve.
- El cálculo de la cola se compara con secuencias de eventos generadas al azar.
- El servicio real se mató a la fuerza durante solicitudes de box y se volvió a abrir con los mismos
  datos.
- El tablero se recorrió en un navegador, además de sus pruebas automáticas.

Los comandos están en [estrategia-de-pruebas.md](estrategia-de-pruebas.md), y lo que falta comprobar
con personas o equipos reales, en [verificacion-manual.md](verificacion-manual.md).

## Qué propuso mal la IA y cómo se corrigió

| Qué pasó | Cómo se detectó | Corrección y comprobación |
|---|---|---|
| Procesar un evento atrasado recalculaba la cola entera, y el costo crecía con las personas en espera | Medición del motor con `node test/domain/measure.ts`. En la corrida de medición, con 1.000 personas esperando o 300 visitas en un minuto, recibir un evento atrasado tomó entre 0,5 y 0,8 ms de mediana, y recibir 2.000 eventos de a uno entre 0,4 y 1,0 s. Las cifras varían entre corridas; alternativas y cifras de referencia en [ADR-0001](decisiones/ADR-0001-proyeccion-por-hora-clinica.md) | Se cambió el cálculo: la proyección se rehace al recibir eventos, con un tope de 2.000 por turno. La cuenta de saturación es incremental (`src/domain/saturation.ts`) y no recorre la cola |
| Quien volvía durante su propia atención desaparecía de las listas si el alta llegaba tarde | Al revisar secuencias desordenadas. El código cumplía la definición escrita: la definición estaba mal | Se cambió la definición y la persona pasa a «Por aclarar» (`docs/supuestos.md`, «Evento atrasado que saca a alguien de la cola o baja su categoría») |
| El conector podía enviar dos solicitudes creyendo que era una | Un servidor de prueba contó los envíos para cada código de respuesta: `fetch` repite los 421 | Se reemplazó por `node:http` (`src/beds/http-transport.ts`); prueba de los códigos 408, 421, 429 y 503 en `test/beds/http-transport.test.ts` |
| El sistema de camas simulado corría dentro del mismo proceso, y la cola le decía qué box estaba ocupado | Lo vio la persona: un sistema aparte no comparte proceso | Dos contenedores que solo se hablan por HTTP. La cola pide y camas indica (`test/acceptance/isolation.test.ts`) |
| El tablero dejaba pasar a dos personas al mismo box, y seguía mostrando a quien ya había pasado | Lo vio la persona al usarlo | Un box en uso no se puede elegir desde el tablero, y quien pasa se va sola de la lista (`test/e2e/boxes.spec.ts`) |
| La interfaz creció con avisos y vistas que no respondían las dos preguntas del problema | Lo señaló quien usó el producto: la interfaz tenía más de lo que pedía el problema | Se quitó la mitad de la pantalla, la sala de espera y los llamados. Comprobación con pruebas de navegador en `test/e2e/` |
| En teléfono, las tarjetas de «En atención» se encimaban y el menú aparecía dos veces | Al poner al día las pruebas de navegador, después de simplificar | Se corrigió y se agregó una prueba para tres anchos en `test/e2e/`. La revisión final encontró que el título del box seguía encimado, y la prueba ahora también lo mide |
| No se podía teclear una hora en «Avanzar hasta»: el campo se corregía mientras se escribía | Al usar el tablero en un navegador | El campo respeta lo escrito y la hora se valida al enviar. Prueba: `test/e2e/clock.spec.ts`, «Avanzar hasta» acepta 11:05 tecleado |
| Varias pruebas pasaban por la razón equivocada o fallaban solo con el equipo ocupado | Al romper el código a propósito y repetir la suite con carga | Se reescribieron para esperar el hecho y no un tiempo fijo |

## Límites

- Un modelo que revisa a otro puede compartir sus puntos ciegos. Por eso las comprobaciones se apoyan
  en los ejemplos oficiales, en mediciones y en código roto a propósito, no solo en la lectura del código.
- Ninguna persona del área clínica validó los supuestos. Las preguntas abiertas están al final de
  [supuestos.md](supuestos.md).
- El servicio no usa IA al funcionar: la prioridad sale de reglas fijas y explicables. Solo se usaron
  los datos ficticios del desafío.
