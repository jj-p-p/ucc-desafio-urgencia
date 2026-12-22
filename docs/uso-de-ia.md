# Uso de IA

El código, las pruebas y los documentos de este repositorio los escribió Claude Opus 5.6 desde
Claude Code. La persona que entrega eligió el problema, fijó las reglas de trabajo y las
prioridades, y responde por el resultado.

## Cómo se trabajó

1. **Primero los acuerdos.** Se escribieron la visión, los supuestos, las decisiones y los contratos
   entre partes antes del código. Las dudas del enunciado se resolvieron contra los ejemplos
   oficiales y quedaron en [supuestos.md](supuestos.md).
2. **Partes separadas.** Varios agentes construyeron a la vez el dominio, el conector de camas, la
   persistencia, la aplicación, el servicio HTTP y el tablero. Cada uno era dueño de sus archivos y
   trabajaba en su propia copia.
3. **Quien construye no se revisa solo.** Otro agente recibió cada parte con el encargo de romperla y
   de reproducir cada defecto antes de darlo por cierto.
4. **La persona usó el producto y lo devolvió varias veces.** De ahí salieron los cambios más grandes:
   camas como sistema aparte, un box por persona, un clic por paso y menos cosas en pantalla. Esa etapa
   la hizo un solo agente, porque repartirla había dejado partes que no calzaban entre sí.
5. **Nada se acepta por el informe.** Al integrar se volvieron a correr los controles completos, y el
   resultado se comparó con la cola, los rechazos y las alertas oficiales.

## Cómo se comprobó

- Las pruebas se validan rompiendo el código a propósito: si nada falla, la prueba no sirve.
- El cálculo de la cola se compara con secuencias de eventos generadas al azar.
- El servicio real se mató a la fuerza durante solicitudes de box y se volvió a abrir con los mismos
  datos.
- El tablero se recorrió en un navegador, además de sus pruebas automáticas.

Los comandos están en [estrategia-de-pruebas.md](estrategia-de-pruebas.md), y lo que falta comprobar
con personas o equipos reales, en [verificacion-manual.md](verificacion-manual.md).

## Qué propuso mal la IA y cómo se corrigió

| Qué pasó | Cómo se detectó | Corrección |
|---|---|---|
| Un solo evento podía detener el servicio unos 700 ms. El informe decía 17 ms en el peor caso | La medición no incluía muchas visitas en un mismo minuto; se agregó ese caso | Se cambió el cálculo. Después se rehízo también la cuenta de saturación, que crecía con la cola |
| Quien volvía durante su propia atención desaparecía de las listas si el alta llegaba tarde | Al revisar secuencias desordenadas. El código cumplía la definición escrita: la definición estaba mal | Se cambió la definición y la persona pasa a «Por aclarar» |
| El conector podía enviar dos solicitudes creyendo que era una | Un servidor de prueba contó los envíos para cada código de respuesta: `fetch` repite los 421 | Se reemplazó por `node:http` |
| El sistema de camas simulado corría dentro del mismo proceso, y la cola le decía qué box estaba ocupado | Lo vio la persona: un sistema aparte no comparte proceso | Dos contenedores que solo se hablan por HTTP. La cola pide y camas indica |
| El tablero dejaba pasar a dos personas al mismo box, y seguía mostrando a quien ya había pasado | Lo vio la persona al usarlo | Un box en uso no se puede elegir, y quien pasa se va solo de la lista |
| La interfaz creció con avisos y vistas que no respondían las dos preguntas del problema | Lo dijo la persona: «sobrecomplicaste la necesidad» | Se quitó la mitad de la pantalla, la sala de espera y los llamados |
| En teléfono, las tarjetas de «En atención» se encimaban y el menú aparecía dos veces | Al poner al día las pruebas de navegador, después de simplificar | Se corrigió y se agregó una prueba para tres anchos. La revisión final encontró que el título del box seguía encimado, y la prueba ahora también lo mide |
| No se podía teclear una hora en «Avanzar hasta»: el campo se corregía mientras se escribía | Al usar el tablero en un navegador | El campo respeta lo escrito y la hora se valida al enviar |
| Varias pruebas pasaban por la razón equivocada o fallaban solo con el equipo ocupado | Al romper el código a propósito y repetir la suite con carga | Se reescribieron para esperar el hecho y no un tiempo |

## Límites

- Un modelo que revisa a otro puede compartir sus puntos ciegos. Por eso las comprobaciones se apoyan
  en los ejemplos oficiales, en mediciones y en código roto a propósito, no solo en su lectura.
- Ninguna persona del área clínica validó los supuestos. Las preguntas abiertas están al final de
  [supuestos.md](supuestos.md).
- El servicio no usa IA al funcionar: la prioridad sale de reglas fijas y explicables. Solo se usaron
  los datos ficticios del desafío.
