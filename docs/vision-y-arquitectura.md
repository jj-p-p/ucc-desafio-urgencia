# Visión y arquitectura

## Problema

En una urgencia hay que responder en todo momento dos preguntas: quién sigue y a quién se le pasó el tiempo. La información llega como eventos que pueden venir repetidos, atrasados o sin sentido. El box se pide a un sistema de camas que demora y falla.

**Quién lo usa**

| Quién | Qué necesita |
|---|---|
| Jefatura de turno | Ver quién sigue, por qué subió alguien de categoría y qué quedó sin box |
| Quien recibe el turno | Saber qué cambió desde una hora y qué queda abierto |
| Sistema de triage | Enviar eventos y saber si cada uno se aceptó |
| Sistema de camas | Recibir solicitudes que se puedan repetir sin duplicar un box |

## Qué hace

1. Recibe eventos y valida cada uno contra la etapa de la persona.
2. Ordena la cola por categoría y espera desde el triage.
3. Alerta cuando alguien supera su tiempo objetivo y sube una categoría, una sola vez, a quien en C3, C4 o C5 espera más del doble.
4. Pide box con límite de 3 segundos, hasta 2 reintentos y la misma clave.
5. Si no hay respuesta, deja a la persona «pendiente de box», alerta y sigue intentando sin sacarla de la cola.
6. Alerta saturación con 5 o más personas esperando en C3, como máximo una vez por hora.
7. Registra cada cambio de estado y publica métricas.
8. Separa en «Por aclarar» a quien puede estar esperando sin que la cola lo muestre bien, porque se rechazó su llegada o su triage.
9. Deja registrar en el tablero la llegada, el triage, el paso a un box y la salida, y corregir o anular el último paso sin borrar nada ([ADR-0010](decisiones/ADR-0010-ordenes-del-tablero.md)).
10. Resume qué cambió desde una hora, para quien recibe el turno.
11. Muestra todo en un tablero web. El reloj sigue la hora real, reproduce la jornada de ejemplo o corre un turno simulado ([ADR-0011](decisiones/ADR-0011-turno-simulado-y-fin-de-jornada.md)).

## Criterios de éxito

| Criterio | Cómo se comprueba |
|---|---|
| Resultado oficial exacto: colas de las 11:05 y las 12:00, 161 eventos, 5 duplicados, 4 rechazos y 11 alertas | Prueba del dominio y prueba por HTTP contra `ejemplos_aceptacion.json` |
| El orden de recepción no cambia el resultado | Propiedad con al menos 200 barajados de la jornada |
| Nadie desaparece: toda llegada aceptada está esperando triage, en la cola, en atención o cerrada; toda llegada rechazada posterior al último evento aceptado, y toda llegada con triage posterior a la última atención, está a la vista en una lista | Propiedad con secuencias al azar, incluso con el sistema de camas caído |
| Una clave recibe como máximo un box, y una ronda hace como máximo 3 intentos | Propiedad sobre conector y simulador con muchas semillas |
| Tras un reinicio se recuperan cola, bitácora y solicitudes a medias, con la misma clave | Prueba que cierra y vuelve a abrir sobre el mismo archivo |
| Dos horas sin sistema de camas no afectan la cola ni pierden solicitudes | Prueba con tiempo simulado de 7.200 s |
| Las pruebas detectan errores | Puntaje de mutación de 80 % o más en dominio y conector |
| Tablero accesible | Sin faltas de axe, uso completo con teclado y sin desborde a 360 px |
| Liviano | Servidor sin dependencias de ejecución y JavaScript del tablero bajo 120 kB comprimido: `pnpm build` informa 116 kB |
| Respuesta rápida | `GET /tablero` con la jornada completa en menos de 50 ms (p95) en un equipo local. `node test/acceptance/measure.ts` dio 0,8 ms en un i5-14600KF casi libre |

## Componentes

Son dos sistemas en dos contenedores. Solo se hablan por HTTP.

```
 sistema de triage      navegador (web/)
        |  POST /eventos       |  HTTP + stream de tableros
        v                      v
 +--- contenedor «tablero» --------------------+         +--- contenedor «camas» ---+
 | src/http         rutas, límites, archivos   |         |                          |
 | src/application  turnos, reloj, bitácora    |         | src/simulator            |
 | src/domain       reglas, sin red ni disco   |  HTTP   | sistema de camas         |
 | src/beds         conector ------------------+-------->| simulado                 |
 | src/persistence  SQLite                     |         | SQLite propio            |
 +---------------------------------------------+         +--------------------------+
```

### Quién le dice qué a quién

```
              eventos de pacientes (llegó, pasó a un box, salió)
                 |                                  |
                 v                                  v
  +-----------------------------+    +------------------------------+
  | cola y tablero              |    | sistema de camas             |
  | quién sigue, a quién se le  |    | quién está en cada box, qué  |
  | pasó el tiempo              |    | reservas siguen vigentes     |
  +-----------------------------+    +------------------------------+
         |  pide un box para una persona (POST /asignar)  |
         +----------------------------------------------->|
         |<-----------------------------------------------+
         |                  indica cuál                   |
```

La cola pide y el sistema de camas indica. La cola nunca le informa qué box está ocupado: los eventos les llegan a los dos por separado, y cada uno lleva su cuenta en su propio archivo. Con el tablero apagado, el sistema de camas sigue respondiendo y sabe quién está en cada box (`test/acceptance/bed-autonomy.test.ts`). En la demostración, `src/patient-movements.ts` le reparte los movimientos a partir de la bitácora; en un hospital vendrían del sistema de admisión ([ADR-0006](decisiones/ADR-0006-reloj-y-simulador.md)).

| Parte | Responsabilidad | No hace |
|---|---|---|
| `src/contract.ts` | Tipos del API HTTP | Lógica |
| `src/domain` | Etapas, cola, tiempos excedidos, escalamiento, «Por aclarar», saturación y máquina de asignación | Leer relojes, red o disco |
| `src/beds` | Una ronda de intentos contra el sistema de camas | Decidir a quién se le pide box |
| `src/simulator` | Cumplir el contrato del sistema de camas, con semilla. Llevar quién está en cada box y sus reservas | Conocer la cola |
| `src/application` | Coordinar, guardar y publicar | Conocer HTTP o SQL |
| `src/persistence` | Diario y bitácora en SQLite | Reglas clínicas |
| `src/http` | Traducir HTTP, aplicar límites, servir la web | Reglas clínicas |
| `web` | Mostrar y enviar órdenes | Recalcular reglas u ordenar la cola |

Las fronteras están en `src/application/ports.ts` y en los `types.ts` del dominio, el conector y el simulador. Biome rechaza los imports que las cruzan en todas las carpetas de la tabla. Solo los archivos sueltos de `src/` conocen varias partes, porque las unen: `bed-gateway.ts` (mantiene al día a camas y crea los conectores), `bed-system-control.ts` (lo que se le dice fuera del contrato), `patient-movements.ts` (lee los movimientos del diario), `service.ts` (arma el tablero) y `main.ts` (lo arranca).

## Modelo de estados

### Persona

| Desde | Evento | Hacia |
|---|---|---|
| (sin episodio) | `llegada` | esperando triage |
| esperando triage | `triage` | en cola |
| en cola | `inicio_atencion` | en atención |
| en atención | `alta` | alta |
| en atención | `hospitalizacion` | hospitalización |
| alta u hospitalización | `llegada` | esperando triage, en un episodio nuevo |

Cualquier otra combinación se rechaza con un código, no cambia la etapa y queda registrada. Si después llega lo que faltaba, el evento rechazado se acepta sin que haya que reenviarlo. Escalar no es una etapa: es una condición de quien está en la cola ([ADR-0002](decisiones/ADR-0002-escalamiento-y-saturacion.md)).

### Asignación de box

Es una máquina aparte ([ADR-0003](decisiones/ADR-0003-asignacion-separada.md)). Conseguir box no saca a nadie de la cola: solo lo hace `inicio_atencion`.

| Estado | Significado | Sale hacia |
|---|---|---|
| `solicitando` | Ronda en curso | `asignado`, `pendiente_de_box`, `requiere_revision`, `reemplazada` |
| `pendiente_de_box` | No hubo respuesta útil; no se sabe si hay box | `solicitando`, `reemplazada` |
| `asignado` | Box confirmado | `cerrada` |
| `requiere_revision` | El sistema de camas rechazó la solicitud o insiste en respuestas inválidas | `solicitando` (a mano), `reemplazada` |
| `reemplazada` | Empezó la atención sin box confirmado | `cerrada`, `solicitando` (*) |
| `cerrada` | La persona pasó, al box que le dieron o a otro | `solicitando` (*) |

(*) Solo al pedir box a mano, cuando un evento atrasado deshizo la atención que la cerró. Si alguien anula ese paso en el tablero, vuelve sola a `asignado` o `pendiente_de_box`.

## Recorrido de un evento

1. HTTP valida tamaño, tipo de contenido y límites.
2. El dominio lee el evento. Si no tiene la forma correcta, responde 400 y no entra al diario.
3. El dominio devuelve la proyección nueva y el resultado: aceptado, duplicado o rechazado. Un duplicado se guarda como recepción, con aviso si trae otro contenido, y termina aquí.
4. Si el evento se aceptó y es posterior al reloj, la aplicación adelanta el reloj y antes ocurre lo pendiente hasta esa hora, de la jornada o de la simulación. Un duplicado o un rechazado nunca mueven el reloj ([ADR-0006](decisiones/ADR-0006-reloj-y-simulador.md)).
5. La aplicación compara los hechos nuevos con los ya registrados.
6. En **una** transacción guarda recepción, bitácora, asignaciones afectadas y hora del reloj.
7. Recién entonces reemplaza el estado en memoria, publica el tablero y responde.

Si falla el paso 6, no cambia nada y quien envió recibe un error: puede repetir el evento sin riesgo.

La respuesta también dice qué otros eventos cambiaron de situación: `reconsiderados` si ahora se aceptan, `invalidados` si dejaron de valer.

## Nadie se pierde

- La cola se calcula siempre desde el diario; no es una lista de la que se quite gente.
- Un box asignado, pendiente o rechazado no cambia el orden.
- Quien llegó sin triage aparece en una lista propia.
- Un evento atrasado nunca devuelve a alguien a una etapa anterior, pero sí puede sacarlo de la cola o bajar su categoría. Ese caso, y el de una llegada o un triage rechazados, quedan en «Por aclarar» con aviso: de nivel 1 si hay un triage C1 o C2, de nivel 2 si no ([ADR-0001](decisiones/ADR-0001-proyeccion-por-hora-clinica.md)).
- Quien ya esperaba al empezar el turno también cabe: se aceptan eventos desde 24 horas antes del inicio.

## Registro

La bitácora es de solo agregar; la base de datos rechaza modificarla. Cada entrada tiene la hora clínica, la hora del turno en que se registró y el instante real. Si un evento atrasado deja sin efecto un hecho, se agrega una corrección que apunta a la entrada original.

## Relojes

| Reloj | Para qué | Quién lo mueve |
|---|---|---|
| Hora clínica del turno | Esperas, cola, escalamiento, alertas | Los eventos aceptados y el avance: a ritmo `real` o a 0,5, 1, 5 o 15 minutos por segundo |
| Tiempo del proceso | Límites y pausas del conector | El sistema operativo; en pruebas, un reloj manual |

No se mezclan. Al reproducir rápido, una ronda sin respuesta, de hasta unos 10 segundos reales, equivale a muchos minutos clínicos; el tablero lo advierte.

## Recuperación tras un reinicio

1. Se leen los turnos y se rehace cada proyección desde las recepciones.
2. Un intento que estaba en vuelo queda `interrumpido` y su asignación pasa a `pendiente_de_box`.
3. El segundo plano repite la solicitud con la misma clave.
4. Las asignaciones `reemplazada` vuelven a consultarse.
5. Un reloj a ritmo `real` sigue en marcha y recupera los minutos que pasaron. Los demás parten en pausa, en la última hora guardada.
6. El tablero lleva un `arranque` nuevo, para que las pantallas abiertas no lo descarten por tener una versión menor.

El reloj se guarda en la misma transacción que cualquier registro. Así, al volver, ningún hecho registrado queda en el futuro del turno.

## Caída larga del sistema de camas

La cola, los escalamientos y las alertas siguen, porque no dependen de él. Cada solicitud queda «pendiente de box». Un proceso por turno prueba con la primera persona pendiente según la cola actual y, si falla, espera 15 segundos y prueba con la siguiente, para que una solicitud mala no bloquee a las demás. Tras 15 fallas seguidas hay una alerta general. Con el primer éxito vuelve al inicio de la cola y desde ahí resuelve por prioridad, de a una y sin pausa mientras haya éxito.

La prueba de la caída simula 7.200 segundos con seis personas pendientes. Al volver el sistema, respondiendo de inmediato, las seis tienen box tras una pausa de 15 segundos y una ronda. Con demoras reales tarda más, en proporción a cuántas queden pendientes; ese tiempo no se midió.

## Seguridad

- Sin cuentas ni contraseñas: el identificador del turno es aleatorio, de 128 bits o más, y da acceso completo a ese turno. No se escribe en los registros del servicio.
- Entrada validada por tipo, largo y formato; cuerpos con tope de tamaño.
- Consultas SQL siempre con parámetros. La interfaz no inserta HTML.
- Cabeceras: política de contenido estricta sin orígenes externos, `nosniff`, sin permiso para incrustarse y sin enviar la dirección de origen.
- Los errores internos no muestran detalles.
- Límites por turno y por origen ([ADR-0007](decisiones/ADR-0007-aislamiento-y-limites.md)).

## Qué haría falta para varias salas

Hoy cada turno ya está separado: tiene su cola, su reloj, su bitácora y su sistema de camas simulado, y lo que pasa en uno no cambia otro (`test/acceptance/isolation.test.ts`). Un servicio puede atender varias salas de demostración a la vez, hasta 100 turnos. Para usarlo de verdad en varias salas faltaría:

| Falta | Por qué |
|---|---|
| Que el turno diga su sala y su establecimiento | Hoy solo tiene un identificador al azar: no se puede listar ni comparar por sala |
| Cuentas y permisos | Hoy quien tiene el enlace puede todo, y no queda escrito quién lo hizo |
| Un conector por sistema de camas | La dirección es una sola para el servicio, y los boxes de demostración son los mismos ocho |
| PostgreSQL y un bloqueo por turno | El archivo SQLite admite un solo proceso ([ADR-0005](decisiones/ADR-0005-sqlite-como-diario.md)). Cambia el adaptador `Store`; el dominio y las reglas quedan igual |

No está construido ni medido.

## Siguiente paso posible: preparar el triage con un asistente

Un asistente conversacional podría recibir a la persona en la sala, preguntarle el motivo y los síntomas de alarma, y dejarle a quien hace el triage un resumen y una categoría sugerida. La categoría la seguiría poniendo una persona: entraría como el mismo evento `triage` de hoy, así que ni el dominio ni la cola cambian.

No está construido. Antes haría falta un protocolo clínico aprobado, medirlo contra triages reales y definir qué pasa si alguien no puede o no quiere usarlo.

## Fuera de alcance

- Autenticación, roles y datos personales reales.
- Integración con ficha clínica o con un sistema de camas real.
- Varias instancias del servicio sobre los mismos datos.
- Traspaso automático entre turnos. Un turno dura 24 horas y se puede extender de a 12; quien sigue esperando se carga en el siguiente reenviando su llegada y su triage. La clave del box no cambia, pero en la demostración cada turno tiene su propio sistema de camas y el nuevo no conoce el box anterior.
- Ajustar el reloj del turno a la hora del hospital: a ritmo `real` avanza un minuto por minuto desde el inicio indicado.
- Capacidad y liberación de boxes: el contrato del sistema de camas no las tiene.
- Registrar que alguien se fue sin ser atendido: no hay un evento para eso.
- Publicar el servicio. Cómo operarlo está en [operacion.md](operacion.md).
