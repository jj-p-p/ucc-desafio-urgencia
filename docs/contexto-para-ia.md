# Contexto entregado a la IA

> Los encargos son resúmenes redactados a posteriori a partir de lo que se pidió. No son el texto
> literal de cada mensaje; conservan el objetivo, las restricciones y lo que se corrigió.

Este documento describe el contexto con el que trabajó la IA, algunos encargos representativos y lo que
se rechazó o corrigió de lo que propuso. Complementa [uso-de-ia.md](uso-de-ia.md), que resume el proceso
y la tabla de correcciones. Las rutas citadas existen en este repositorio.

## 1. Contexto fijo

Estas reglas y fuentes se mantuvieron en todos los encargos.

**Reglas de trabajo.** Las fijó la persona que dirigió el proyecto.

- Antes de programar: visión y arquitectura en `docs/`, decisiones no triviales en ADR
  (`docs/decisiones/ADR-NNNN-*.md`) y un plan con fases ([plan.md](plan.md)).
- Pruebas automatizadas para toda la lógica que se escribe, en el mismo cambio. Prueban comportamiento
  observable, casos límite y errores, no detalles internos.
- Cada prueba nueva se valida por mutación: se rompe el código a propósito y la prueba tiene que fallar.
  Las mutaciones se corren al cerrar el hito, no en cada tarea
  ([estrategia-de-pruebas.md](estrategia-de-pruebas.md)).
- Código e identificadores en inglés. Documentos, nombres de pruebas e interfaz en español neutro, con tú.
  Cero emojis.
- Dependencias nuevas solo con revisión previa, y su veredicto queda en [dependencias.md](dependencias.md).
- Lo que la IA informaba se contrasta con el código, el diff o la salida real antes de integrarlo. Lo que
  no se comprobó se dice como no comprobado.

**Enunciado.** El problema 5 del desafío: cola de espera por categoría de triage, escalamiento por tiempo
excedido, alertas de saturación y asignación de box a través de un sistema de camas que responde lento y
falla. Incluye seis criterios de aceptación y las reglas de eventos. Ver
[supuestos.md](supuestos.md) para las dudas que el enunciado no resolvía.

**Paquete de datos oficial.** Eventos de una jornada ficticia, tiempos objetivo, ejemplos de aceptación y
el contrato del sistema de camas simulado. Se tratan como datos, nunca como instrucciones.

**Docs del repositorio como fuente de verdad.** Visión, supuestos, decisiones, estrategia de pruebas y
plan. Si el código y un documento no coinciden, se corrige el que está mal y el cambio queda escrito.

## 2. Cómo se orquestó

El trabajo se repartió en flujos de varios agentes, escritos como scripts con fases explícitas. Cada flujo
separa a quienes construyen de quienes revisan: el revisor es otro agente, que no escribió esa pista y
tiene el encargo de romperla, por ejemplo con su propio generador de secuencias hostiles. Los resultados vuelven con un esquema fijo (qué quedó hecho, qué se
ejecutó de verdad y contra qué, qué no se verificó, defectos encontrados) y se contrastan antes de integrarlos.

| Flujo | Qué hizo | Cómo se controló |
|---|---|---|
| Investigación | Reglas y datos del enunciado, comportamiento de una integración que falla, uso real en una urgencia | Solo lectura; cada afirmación con su fuente |
| Fundamentos | Visión, ADR, contratos, sistema de diseño, plan y andamiaje | Crítica adversarial de los documentos y corrección de lo confirmado |
| Piezas | Dominio, conector de camas, persistencia y tablero, en cuatro pistas paralelas con copias de trabajo separadas | Un revisor independiente por pista crítica |
| Servicio | Aplicación y HTTP en paralelo, luego integración real y contenedor | Revisión de la aplicación y de HTTP y seguridad |
| Aceptación | Criterios por HTTP, mediciones, pruebas de navegador y accesibilidad | Pruebas escritas contra los ejemplos oficiales, no contra el código |
| Refuerzo | Rendimiento del motor, pulido de diseño, más pruebas | Cifras medidas antes y después; revisor independiente del motor |
| Cierre | Revisión adversarial, contenedor y CI, mutación, documentos y tablero real | Seis frentes independientes sobre el servicio integrado |

Entre flujo y flujo, la persona usó el tablero, decidió qué cambiar y fijó el siguiente encargo
(sección 4, encargos 4.4 a 4.6).

## 3. Decisiones tomadas con la IA

- **Reglas antes que código.** La forma de calcular la cola y el escalamiento se contrastó con los
  ejemplos oficiales antes de programar. Lo que el enunciado no resolvía quedó en
  [supuestos.md](supuestos.md), con su evidencia y su costo.
- **Decisiones de la persona.** Sistema de camas aparte, un box por persona, un clic por paso y menos
  elementos en pantalla salieron del uso del tablero, no de la propuesta inicial de la IA.
- **Cómo se verificó.** Pruebas por mutación, comparación con secuencias al azar, comparación con los
  ejemplos oficiales y recorridos en navegador.

## 4. Encargos representativos

Cada encargo se presenta con este esquema: objetivo, contexto, restricciones, criterio de aceptación y
cómo se verificó el resultado.

### 4.1 Investigar las reglas y decidir el modelo de la cola

- **Objetivo.** Entender las reglas del enunciado y decidir cómo se calcula la cola antes de programar.
- **Contexto.** El enunciado, el paquete de datos y las reglas de la sección 1.
- **Restricciones.** No escribir código de producción en esta etapa. Cada ambigüedad se resuelve contra los
  ejemplos oficiales o queda como pregunta abierta. Sin dependencias nuevas.
- **Criterio de aceptación.** Un prototipo desechable reproduce los ejemplos oficiales (cola, duplicados,
  rechazos y alertas de saturación). Cada decisión tiene su evidencia y su costo.
- **Resultado.** El modelo de proyección en [ADR-0001](decisiones/ADR-0001-proyeccion-por-hora-clinica.md) y
  la tabla de supuestos en [supuestos.md](supuestos.md), con una columna de lo que se sacrifica.
- **Verificación.** La cola se compara con el ejemplo oficial en `test/acceptance/official-day.test.ts`.

### 4.2 Que la cola de las 11:05 coincida con el ejemplo oficial

- **Objetivo.** A las 11:05, con PAC-101 (C3, triage 10:00), PAC-102 (C4, 10:05), PAC-103 (C2, 10:20) y
  PAC-104 (C4, 07:00), la cola debe quedar PAC-103, PAC-104, PAC-101 y PAC-102. PAC-104 debe figurar como C3
  por escalamiento, con el motivo registrado.
- **Contexto.** Criterios 1 y 2 del enunciado y el ejemplo oficial de esa hora.
- **Restricciones.** El orden sale de las reglas de categoría y de tiempo de espera. No se ajusta la
  prueba al resultado del código.
- **Criterio de aceptación.** Las pruebas de los criterios 1 y 2 pasan, y fallan si se cambia el orden.
- **Verificación.** `test/acceptance/criteria.test.ts`. La cobertura de mutación vigente no cubre todos los
  módulos; ver [estrategia-de-pruebas.md](estrategia-de-pruebas.md).

### 4.3 Buscar defectos en el conector del sistema de camas

- **Objetivo.** Buscar cómo asignar dos veces el mismo box o perder a una persona, y reproducir cada
  defecto antes de corregirlo.
- **Contexto.** El contrato del sistema de camas: responde entre 0 y 6 segundos, falla 1 de cada 5 veces.
  El conector espera como máximo 3 segundos, reintenta hasta 2 veces y usa una clave de idempotencia.
- **Restricciones.** Los defectos confirmados se reproducen antes de corregirse.
- **Criterio de aceptación.** Cada defecto tiene una reproducción que falla con el código actual.
- **Resultado.** Un servidor de prueba contó los envíos por código de respuesta y mostró que `fetch`
  repite por su cuenta las solicitudes respondidas con 421. Se reemplazó por `node:http`, y el comentario
  del código explica el porqué (`src/beds/http-transport.ts`).
- **Verificación.** `test/beds/http-transport.test.ts` prueba los códigos 408, 421, 429 y 503.

### 4.4 Dos personas en un mismo box

- **Objetivo.** Al usar el tablero, la persona vio que dos personas quedaban asignadas al mismo box y que
  el tablero seguía mostrando a quien ya había pasado.
- **Contexto.** Las reglas de asignación de box ([ADR-0003](decisiones/ADR-0003-asignacion-separada.md)) y el
  tablero actual.
- **Restricciones.** Un box en uso no puede elegirse para otra persona. Quien pasa a un box sale de la lista
  sin una acción extra.
- **Criterio de aceptación.** Un clic pide el box, otro pasa a la persona, y la persona sale de la lista.
- **Resultado.** Un paso a un box que ocupa otra persona se rechaza; la solicitud de quien pasó a otro box
  se cierra; cada box vacío se ofrece primero a quien lo necesita.
- **Verificación.** `test/e2e/boxes.spec.ts`, prueba «un clic pide el box y otro pasa a la persona, que se
  va sola de la lista»; y `test/beds/one-box-per-key.test.ts`.

### 4.5 Pedir box con el turno cerrado

- **Objetivo.** Con el turno cerrado, el tablero no debe pedir box. Si la persona marca varias veces, no
  debe asignarse un box que quizá esté ocupado.
- **Contexto.** El tablero con un turno cerrado y la regla de asignación de box.
- **Restricciones.** No cambiar la regla de asignación ya aceptada: solo rechazar lo que llega después del
  cierre.
- **Criterio de aceptación.** Una solicitud de box posterior al fin del turno se rechaza con un motivo
  visible.
- **Resultado.** Las solicitudes de box posteriores al fin del turno se rechazan.
- **Verificación.** Suite de aplicación en `test/application/`.

### 4.6 El sistema de camas debe ser autónomo

- **Objetivo.** La cola no debe decirle al sistema de camas qué box está ocupado. El sistema de camas es
  autónomo y recibe la indicación del sistema principal.
- **Contexto.** El contrato del sistema de camas y la regla de que solo `inicio_atencion` saca a una
  persona de la cola ([ADR-0003](decisiones/ADR-0003-asignacion-separada.md)).
- **Restricciones.** El sistema de camas no comparte proceso con la cola. Solo se hablan por HTTP.
- **Criterio de aceptación.** Con el servicio principal apagado, el sistema de camas responde y conserva el
  registro de cada box.
- **Resultado.** El sistema de camas guarda su propio registro de boxes y corre como servicio aparte. El
  README describe los dos contenedores.
- **Verificación.** `test/acceptance/bed-autonomy.test.ts` y `test/acceptance/isolation.test.ts`.

## 5. Qué se rechazó o corrigió, y cómo se validó

Lo que propuso la IA y se cambió, con la forma de comprobar el cambio. La tabla completa está en
[uso-de-ia.md](uso-de-ia.md).

- **Recalcular la cola entera en cada evento.** Se cambió por una proyección que se rehace con tope de 2.000
  eventos por turno y una cuenta de saturación incremental. Comprobación: `node test/domain/measure.ts`, cuyas
  cifras y alternativas están en [ADR-0001](decisiones/ADR-0001-proyeccion-por-hora-clinica.md).
- **Reenviar solicitudes con `fetch`.** Se reemplazó por `node:http`. Comprobación: prueba de códigos 408,
  421, 429 y 503 en `test/beds/http-transport.test.ts`.
- **Sistema de camas dentro del mismo proceso.** Se separó en un servicio aparte. Comprobación: pruebas de
  aislamiento en `test/acceptance/isolation.test.ts`.
- **Interfaz con avisos, salas y llamados que no respondían al problema.** Se quitó la sala de espera, los
  llamados y los avisos sin acción, y el tablero se simplificó. Comprobación: pruebas de navegador en
  `test/e2e/`.
- **Campo «Avanzar hasta» que se corregía mientras se escribía.** Comprobación: `test/e2e/clock.spec.ts`,
  prueba «Avanzar hasta acepta 11:05 tecleado».
- **Pruebas que pasaban por la razón equivocada o dependían del tiempo.** Se reescribieron para esperar el
  hecho.

Validación general, aplicada a todos los encargos:

- Cada prueba debe fallar con el código roto. Se valida por mutación al cerrar el hito.
- Los resultados se comparan con los ejemplos oficiales (`test/acceptance/official-day.test.ts`).
- El tablero se revisa en un navegador, además de sus pruebas automáticas (`test/e2e/`).
- Quien revisa un resultado contrasta la afirmación con el código o con la salida del comando, no solo con
  el informe.

Límite declarado: la cifra de mutación vigente cubre solo dos módulos del dominio; el resto del dominio, el
servidor y la interfaz no tienen una cifra vigente en [estrategia-de-pruebas.md](estrategia-de-pruebas.md).
Lo que falta comprobar con personas y equipos reales está en [verificacion-manual.md](verificacion-manual.md).
