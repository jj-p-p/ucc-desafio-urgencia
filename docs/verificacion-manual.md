# Verificación manual

Lo que las pruebas automáticas no cubren. **Nada de esta lista se ha hecho todavía.** Al hacer una, anota debajo la fecha, el equipo, las versiones y lo que pasó, también si falló.

Las pruebas de navegador ya revisan en Chrome el recorrido con teclado, axe, los temas, el ancho desde 360 px y la recuperación tras un corte de red. No prueban lo que oye una persona, lo que alcanza a leer ni otros motores.

## Preparación

1. Ejecuta `pnpm install --frozen-lockfile`, `pnpm build` y `pnpm start`.
2. Abre <http://127.0.0.1:8080>, pulsa «Abrir la jornada» y luego «Ir a las 12:00».

Resultado de partida: sigue PAC-204, hay 25 personas en la cola y 14 excedidas.

Para usar otro equipo, parte el servicio con `URGENCIA_HOST=0.0.0.0` ([.env.example](../.env.example)) y abre la dirección del equipo en la red local. Queda abierto a esa red: hazlo solo en una de confianza y detenlo al terminar.

## 1. Lector de pantalla

Con NVDA y Chrome o Firefox en Windows, y con VoiceOver y Safari en macOS.

| Paso | Resultado esperado |
|---|---|
| Recarga la página y pulsa Tab | Lee «Ir a la cola». Con Enter, el foco llega al título «Cola» |
| Recorre los encabezados | «Sigue PAC-204 C2», «Excedidos 14» y «Cola» aparecen en ese orden |
| Recorre la tabla por celdas | Dice la columna y el paciente de cada celda; la espera incluye el objetivo |
| Llega al botón de una fila | Dice «Pedir box para» y el código |
| Activa «Simular una caída» y pide box para PAC-204 | Anuncia una vez el aviso de pendiente, sin interrumpir ni repetirlo |
| Reproduce a 5 minutos por segundo durante 30 segundos | Anuncia solo alertas nuevas, no cada tablero. Anota si son demasiadas para trabajar |
| Abre PAC-204 y cierra con Escape | Anuncia el panel; al cerrar, el foco vuelve a donde estaba |

## 2. Lectura a un metro

En un monitor de 24 pulgadas a 1920 x 1080, escala de Windows y zoom del navegador al 100 %, con el navegador a pantalla completa. Hazlo con dos personas que no conozcan el tablero, con su corrección visual habitual.

| Paso | Resultado esperado |
|---|---|
| Desde un metro medido, pregunta quién sigue | Responde PAC-204 en menos de 5 segundos |
| Pregunta a quién se le pasó el tiempo | Nombra a personas de «Excedidos» sin acercarse |
| Pide leer código, categoría y espera de las filas visibles | Las lee sin errores |
| Pide leer el estado de una fila escalada | Distingue «Excedido» de «Escalada» |
| Repite con el tema oscuro | Mismo resultado |

## 3. Pantalla de sala a tres metros

En una pantalla de 50 pulgadas o más a 1920 x 1080. Pulsa «Vista de sala».

| Paso | Resultado esperado |
|---|---|
| Desde tres metros medidos, pregunta quién sigue | Responde sin acercarse |
| Pide leer los códigos y esperas de la cola | Los lee sin errores |
| Pide leer los excedidos y los avisos de arriba | Los lee. Es el texto más chico de la vista: anota si no alcanza |
| Mira la pantalla sin tocarla mientras se reproduce la jornada desde otra («Este turno», «Abrir en otra pantalla») | Se actualiza sola. Quién sigue, los excedidos y los avisos se ven sin desplazar |
| Mírala con la luz normal del lugar | Ningún reflejo ni ángulo impide distinguir C2 de C3 y C4 |

## 4. Firefox y Safari

Con la versión estable actual de cada uno. En ambos:

| Paso | Resultado esperado |
|---|---|
| Haz el recorrido de tres minutos del [README](../README.md) | Mismo resultado que en Chrome |
| Cambia entre los tres temas | Los colores cambian y se recuerdan al recargar |
| Escribe 13:00 en «Avanzar hasta» y pulsa «Avanzar» | El reloj llega a las 13:00 |
| Abre el panel de una persona y ciérralo con Escape y con un clic fuera | Se cierra y el foco vuelve a la fila |
| Recorre la página con el teclado | Todo se alcanza y el foco siempre se ve. En Safari, activa antes el uso de Tab para todos los elementos |
| Deja la página en segundo plano 5 minutos con la jornada en marcha y vuelve | Muestra la hora actual del turno o avisa que está reconectando |

## 5. Teléfono real

En un Android con Chrome y en un iPhone con Safari, en vertical, por la red local.

| Paso | Resultado esperado |
|---|---|
| Abre el tablero | Se ve quién sigue sin desplazar ni ampliar; nada se sale hacia el lado |
| Pide box con el pulgar para la tercera persona | El toque acierta a la primera y el estado aparece en su tarjeta |
| Abre el panel de una persona y desplázalo | Se mueve el panel, no la página de atrás |
| Sube al máximo el tamaño de letra del sistema y recarga | Nada se corta ni se superpone |
| Bloquea el teléfono un minuto y desbloquéalo | Se pone al día solo |
| Activa el modo avión 30 segundos y desactívalo | Aparece «Datos de hace…», la cola sigue a la vista y luego se actualiza |

## 6. Corte de energía

Las pruebas terminan el proceso a la fuerza, pero el sistema operativo sigue vivo y alcanza a escribir en el disco. Esto comprueba lo que ellas no pueden: que lo confirmado ya estaba en el disco. Usa un equipo o una máquina virtual sin otros datos: cortar la energía puede dañar archivos ajenos.

1. Con `data/` en un disco local, parte el servicio con `URGENCIA_HOST=0.0.0.0` y abre desde otro equipo un turno vacío con inicio `2026-12-16T06:00`.
2. Desde ese otro equipo, envía llegadas de a una por `POST /api/turnos/{turno}/eventos`, con `event_id` correlativo, y anota en un archivo cada una que responda 201.
3. Pide box para una persona con triage y corta la energía mientras dice «Pidiendo box», con los envíos en marcha. En una máquina virtual usa el apagado forzado, que no avisa al sistema invitado.
4. Enciende, parte el servicio y vuelve a abrir el turno.

| Qué mirar | Resultado esperado |
|---|---|
| Arranque | Parte sin reparar nada a mano |
| Eventos anotados con 201 | Están todos. Puede haber además uno cuya respuesta no alcanzó a salir |
| Solicitud de box | Aparece «Pendiente de box», se retoma sola y termina con un solo box para su clave |
| Reloj del turno | Recupera los minutos que pasaron apagado |

Repítelo al menos tres veces: una sola puede salir bien por suerte. Si falta un evento confirmado, revisa si el disco o la máquina virtual ignoran las órdenes de escritura inmediata.
