import type { LocalDateTime } from '../../../src/contract.ts';
import { addMinutes, dayHourLabel, durationLabel } from './format.ts';
import { ET3, ET11, EXTENSION_MIN, many, TE9 } from './texts.ts';

/** Phrases of the dialogs and of the other views, loaded with them; the frame has `texts.ts`. */
export * from './texts.ts';

const inPlace = (place: number | null) => (place === null ? '' : ` Lugar ${place}.`);

// ---------------------------------------------------------------- Strip: people

/** In the panel, that may cover the strip. */
export const FR4_PANEL = 'Sin conexión. Los datos pueden haber cambiado.';

// ---------------------------------------------------------------- Queue

export const TE9_PANEL = (patient: string) => `${patient} ${TE9}.`;

// ---------------------------------------------------------------- Receipts

export const FACT = {
  llegada: 'la llegada',
  triage: (category: number) => `el triage C${category}`,
  atencion: (box: string) => `el paso a ${box}`,
  alta: 'el alta',
  hospitalizacion: 'la hospitalización',
};
export const RC1 = (patient: string, hour: string) =>
  `${patient} llegó a las ${hour}. Falta su triage.`;
export const RC2 = (patient: string, category: number, place: number | null) =>
  `${patient} quedó en C${category}${place === null ? '' : `, lugar ${place}`}.`;
export const RC3 = (patient: string, box: string, hour: string) =>
  `${patient} pasó a ${box} a las ${hour}. Está en Boxes.`;
export const RC3_SHORT = (patient: string, box: string) => `${patient} en ${box}`;
export const RC4 = (patient: string, type: 'alta' | 'hospitalizacion', hour: string) =>
  `${patient} salió ${type === 'alta' ? 'con alta' : 'a hospitalización'} a las ${hour}.`;
export const RC5 = (patient: string, box: string, hour: string) =>
  `${patient} ya estaba en ${box} desde las ${hour}. No se cambió nada.`;
export const RC6 = (patient: string, hour: string) =>
  `${patient} ya salió a las ${hour}. No se cambió nada.`;
export const RC9 = (fact: string, patient: string, hour: string) =>
  `Se registró ${fact} de ${patient}, a las ${hour}. Abre ${patient} para ver dónde está ahora.`;
export const RC10 = (fact: string, patient: string) =>
  `Ya estaba registrado: ${fact} de ${patient}. No se repitió.`;
export const RC11 = (reason: string) =>
  `Ya se había recibido y sigue sin registrarse. ${reason}`.trim();
export const RC12 = (patient: string, facts: readonly string[], ids: readonly string[]) => {
  if (facts.length === 0) return `También se registró ${ids.join(', ')}.`;
  return facts.length === 1
    ? `También se registró ${facts[0]} de ${patient}, que antes se había rechazado.`
    : `También se registraron ${facts.length} hechos de ${patient}, que antes se habían rechazado.`;
};
export const RC13 = (patient: string, fact: string | null, count: number) => {
  const what = count === 1 && fact ? `Dejó de contar ${fact}` : `Dejaron de contar ${count} hechos`;
  return `${what} de ${patient}. Abre ${patient} para ver dónde está ahora.`;
};
export const RC14 = (count: number) => many(count, '1 evento leído.', '{n} eventos leídos.');
export const RC14_RESULTS = (ok: number, repeated: number, reused: number, refused: number) =>
  `Aceptados: ${ok}. Repetidos: ${repeated}. Con código ya usado: ${reused}. Rechazados: ${refused}.`;
export const RC15 = (count: number, first: number, reason: string) =>
  count === 1
    ? `1 línea sin guardar, la ${first}: ${reason}`
    : `${count} líneas sin guardar; la primera es la ${first}: ${reason}`;
export const RC16 = (box: string, patient: string) =>
  `${box} quedó como revisado. En camas puede seguir a nombre de ${patient}.`;
export const RC17 = (patient: string, box: string, hour: string, before: string) =>
  `${patient} figura ahora en ${box}, desde las ${hour}. Antes figuraba en ${before}: revisa quién está ahí.`;
export const RC18 = (patient: string, from: number, to: number, place: number | null) =>
  `La categoría de ${patient} se corrigió de C${from} a C${to}.${inPlace(place)}`;
export const RC19 = (from: string, to: string) => `El turno avanzó de ${from} a ${to}.`;
export const RC20 = (patient: string, box: string, hour: string) =>
  `${patient} volvió a la cola con toda su espera. Falta registrar quién pasó a ${box} a las ${hour}.`;
export const RC21 = (patient: string, place: number | null) =>
  `${patient} volvió a la cola con toda su espera.${inPlace(place)}`;
export const RC22 = (patient: string, hour: string, category: number) =>
  `Se registró que ${patient} empeoró a las ${hour}. Su lugar no cambió: sigue como C${category}. Falta elegir un box.`;
export const RC23 = (patient: string) =>
  `Se anuló la llegada de ${patient}. Ya no aparece en ninguna vista, salvo Historial.`;
export const RC24 = (patient: string) =>
  `Se anuló el triage de ${patient}. Está en Esperando triage: falta su triage.`;
export const RC25 = (patient: string, box: string) =>
  `Se anuló la salida de ${patient}. Figura otra vez en atención en ${box}.`;
export const RC26 = (patient: string, box: string) =>
  `${patient} sigue en atención en ${box}: lo informó otro sistema.`;
export const RC27 = (patient: string, hour: string) =>
  `La salida de ${patient} figura ahora a las ${hour}. Abre ${patient} para ver dónde está.`;
/** A row of «Por aclarar» closed by hand. */
export const CLARIFIED = (patient: string) => `Se aclaró el aviso de ${patient}.`;
export const NOBODY_ENTERED = (box: string) => `Se aclaró que nadie pasó a ${box}.`;
export const RC28 = 'Este turno es simulado: lo enviado queda junto a datos inventados.';

// ---------------------------------------------------------------- Confirmations

export const CF1 = (patient: string, box: string | null) =>
  box === null ? `¿A qué box pasa ${patient}?` : `¿${patient} pasa a ${box}?`;
/** After the badge, which already says the category. */
export const CF2 = (wait: number) => `Espera ${durationLabel(wait)}.`;
export const CF3 = {
  nobody: 'nadie figura',
  one: (patient: string) => `figura ${patient}`,
  some: (count: number) => `figuran ${count}`,
};
export const CF4 = 'Según los eventos recibidos. No indica disponibilidad.';
export const CF5 = {
  one: (box: string, patient: string, hour: string) =>
    `En ${box} figura ${patient} en atención desde las ${hour}. Revisa el box antes de continuar.`,
  some: (box: string, count: number) =>
    `En ${box} figuran ${count} personas en atención. Revisa el box antes de continuar.`,
  assigned: (box: string, patient: string) =>
    `${box} también está asignado a ${patient}, que no ha pasado. Revisa quién pasa antes de continuar.`,
};
export const CF6 = (box: string) =>
  `${box} no ha aparecido en este turno. Revisa que esté bien escrito.`;
export const CF7 = 'Sale de la cola y su espera termina a esta hora.';
/** The person is no longer where this dialog was opened, and the board does not say where. */
export const CF8_GONE = (patient: string) =>
  `No se registró nada: los datos de ${patient} cambiaron. Abre ${patient} para ver dónde está.`;
export const CF8 = (patient: string, box: string, hour: string) =>
  `${patient} ya pasó a ${box} a las ${hour}. No hay nada que confirmar.`;
export const CF9 = {
  title: (patient: string, box: string) => `¿${patient} ya salió de ${box}?`,
  discharged: 'Sí, con alta',
  admitted: 'Sí, a hospitalización',
  still: 'No, sigue ahí',
};
export const ANOTHER = {
  title: (patient: string) => `¿Con qué código se registra a quien llegó como ${patient}?`,
  text: (arrival: string, category: number, triage: string) =>
    `Queda con las mismas horas: llegada a las ${arrival} y triage C${category} a las ${triage}.`,
  code: 'Código nuevo',
  go: 'Registrar con ese código',
  used: (patient: string) => `${patient} ya figura en este turno. Usa un código que nadie tenga.`,
};
export const CF10 = (patient: string, box: string) =>
  `No se registró nada: ${patient} sigue en ${box}. Si quien llegó es otra persona, registra su llegada con otro código.`;
export const CF11 = {
  title: (patient: string, box: string) => `¿Cómo termina la atención de ${patient} en ${box}?`,
  hour: (hour: string) => `Se registra a esta hora, ${hour}.`,
};
export const CF12 = {
  title: (patient: string) => `Triage de ${patient}`,
  goal: (patient: string, category: number, goal: number) =>
    category === 1
      ? `${patient} queda en C1, de atención inmediata.`
      : `${patient} queda en C${category}, con objetivo de ${goal} min.`,
};
export const CF13 = {
  ask: (patient: string, hour: string) =>
    `${patient} ya figura desde las ${hour}. ¿Es la misma persona?`,
  same: 'Es la misma',
};
export const CF14 = (patient: string) => `No se registró otra llegada: ${patient} ya figura.`;
export const CF15 = (count: number) =>
  many(
    count,
    '1 persona sigue en este turno y no aparecerá en el nuevo. No hace falta registrarla otra vez: puedes seguir en este.',
    '{n} personas siguen en este turno y no aparecerán en el nuevo. No hace falta registrarlas otra vez: puedes seguir en este.',
  );
export const CF16 = {
  text: (now: string, sent: string, ahead: number) =>
    `Son las ${now}. Si registras ${sent}, el turno avanza ${durationLabel(ahead)} para todas las personas y no se puede volver.`,
  fix: 'Corregir la hora',
  go: 'Avanzar el turno',
};
export const CO1 = {
  title: (patient: string) => `¿Qué quieres corregir de ${patient}?`,
  box: 'Está en otro box',
  back: 'No debía pasar: devolver a la cola',
};
export const CO1_HELP = {
  text: (box: string, hour: string) => `Figura en atención en ${box} desde las ${hour}.`,
  box: 'Conserva la hora de su paso y no vuelve a la cola.',
  back: 'Vuelve con toda su espera.',
};
export const CO2 = {
  title: (patient: string, box: string) => `¿Anular el paso de ${patient} a ${box}?`,
  text: (hour: string, ago: number) =>
    `Pasó a las ${hour}, hace ${durationLabel(ago)}. Vuelve a la cola con toda su espera. Si ya recibió atención, registra su salida.`,
};
export const CO3 = {
  persona_equivocada: 'Era otra persona',
  no_entro: 'No llegó a entrar',
  error_de_registro: 'Error de registro',
} as const;
export const CO4 = {
  title: (patient: string) => `¿En qué box está ${patient}?`,
  text: (hour: string) => `Conserva la hora de su paso, ${hour}, y no vuelve a la cola.`,
};
export const CO5 = {
  title: (patient: string, category: number, hour: string) =>
    `${patient} está como C${category} desde las ${hour}. ¿Qué pasó?`,
  worse: 'Empeoró mientras esperaba',
  wrong: 'La categoría se anotó mal',
  notHere: 'Este triage lo informó otro sistema: no se puede corregir aquí.',
};
export const CO5_HELP = {
  worse: 'Queda registrado con la hora actual. Su lugar en la cola no cambia.',
  wrong: 'Se corrige y conserva la hora de su triage.',
};
export const CO6 = (patient: string, now: number, triage: number) =>
  `¿${patient} empeoró? Ahora sería C${now}. Su lugar en la cola no cambia: sigue como C${triage}. Avisa al equipo y elige un box.`;
export const CO7 = (patient: string, to: number, hour: string, from: number, over: number) =>
  `${patient} queda en C${to} desde las ${hour}, no en C${from}.${over > 0 ? ` Figurará como excedida por ${durationLabel(over)}.` : ''}`;
export const CO8 = (patient: string, to: number, hour: string, from: number) =>
  `${patient} queda en C${to} desde las ${hour}, no en C${from}, y se apagan sus avisos. Si mejoró mientras esperaba, no la corrijas.`;
export const CO9 = (patient: string) =>
  `¿Anular la llegada de ${patient}? Dejará de aparecer en todas las vistas. Confirma que no está en la sala.`;
export const CO10 = (patient: string) =>
  `¿Anular el triage de ${patient}? Volverá a Esperando triage y su espera empezará de nuevo con el próximo triage.`;
export const CO10_LINK = 'Este triage era de otra persona';
export const CO11 = (patient: string, box: string) =>
  `¿Anular la salida de ${patient}? Vuelve a figurar en atención en ${box}.`;

// ---------------------------------------------------------------- Buttons

/** «Registrar con hora». */
export const YO1 = 'Registrar algo que ya ocurrió';
export const YO2 = 'Queda con la hora en que ocurrió, no con la de ahora.';
export const YO3 = (hour: string) => `La hora no puede ser posterior a la del turno, ${hour}.`;
export const UI46 = {
  llegada: 'Llegada',
  triage: 'Triage',
  atencion: 'Paso a box',
  alta: 'Salida con alta',
  hospitalizacion: 'Salida a hospitalización',
} as const;
export const CHOOSE_FACT = 'Elige qué pasó';
export const FIELD = {
  patient: 'Paciente',
  what: 'Qué pasó',
  day: 'Día',
  hour: 'Hora',
  category: 'Categoría',
  box: 'Box',
};
export const AC11 = (box: string, hour: string, patient: string) =>
  `Falta registrar quién pasó a ${box} a las ${hour}. Se había registrado a ${patient} por error y ya volvió a la cola.`;

// ---------------------------------------------------------------- Triage and Boxes

export const WAITING_TRIAGE = { title: 'Esperando triage', order: 'Primero quien más lleva' };
export const UNCLEAR_FOOT = 'Lo que se rechazó y puede cambiar dónde está alguien';
export const NEW = 'Nuevo';
export const NOBODY_TO_RECEIVE = 'Nadie por recibir';
export const NOBODY_IN = (boxes: readonly string[]) => `Nadie figura en ${boxes.join(', ')}.`;

// ---------------------------------------------------------------- Empty

export const VA5 = 'Nadie espera triage.';
export const VA6 = 'Nada por aclarar.';
export const VA7_BOX = 'Nadie figura aquí.';
export const VA10 = 'No hay avisos vigentes.';
export const VA12 = 'Todavía no llegan eventos.';
export const OVER_BY = 'Excedida por';
export const TO_MOVE = 'falta pasar';

// ---------------------------------------------------------------- Wall screens

export const PP1 = 'Solo para zona de personal';
export const PP2 = { next: ET3, boxed: ET11, after: 'Después' };
export const PP3 = (people: readonly string[]) =>
  people.length === 1 ? `ahí figura ${people[0]}` : `ahí figuran ${people.length}`;
export const PP4 = {
  more: (count: number) => many(count, '1 más en la cola', '{n} más en la cola'),
  saturation: (count: number, threshold: number) =>
    `Saturación: ${count} como C3. El umbral es ${threshold}`,
  untriaged: (count: number) => `Sin triage: ${count}`,
};
export const PP5 = {
  paused: (hour: string) => `En pausa desde las ${hour}`,
  stale: (hour: string) => `Sin datos desde las ${hour}`,
  frozen: (hour: string) => `La hora no avanza desde las ${hour}`,
  ended: 'El turno terminó: la hora no avanza',
  day: (hour: string) => `La jornada terminó a las ${hour}`,
};
export const PS1 = (box: string) => `Acércate a ${box}`;
export const PS2 = 'Acércate al mesón';
export const PS3 = [
  'Se atiende por gravedad, no por llegada.',
  'Si te sientes peor, avisa ahora al personal.',
] as const;
export const PS4 = 'No hay llamados en este momento.';
export const PS5 = 'Pantalla sin conexión. Pregunta en el mesón.';
export const PS6 = 'Mira la pantalla de la sala.';
export const PS7 = 'Esta pantalla ya no recibe llamados. Pregunta en el mesón.';
export const LL2 = (patient: string) => `Se anuló el llamado de ${patient}. Sigue en su lugar.`;
export const LL4 = (patient: string, box: string) => `Llamado de ${patient} a ${box}`;

// ---------------------------------------------------------------- History

export const HI3 = {
  open: 'Queda abierto',
  since: (hour: string) => `Desde las ${hour}`,
  known: 'Con lo que se sabe ahora',
};
export const OPEN_FOOT = 'Con el caso más antiguo o más grave';
export const CHANGE_HOUR = 'Cambiar hora';
export const CHOOSE_HOUR = 'Elige una hora.';
export const FUTURE_CUT = (now: string) =>
  `Esa hora todavía no llega. Elige una anterior a las ${now}.`;
export const OLDER = 'Ver anteriores';
export const DISMISS = 'Descartar';
export const FR13_LINE = '¿Pasó algo mientras no había conexión? Regístralo con su hora.';
export const HI4 = (from: string, to: string | null) =>
  to === null ? `Camas no responde desde las ${from}` : `Camas no respondió de ${from} a ${to}`;
export const HI5 = {
  arrivals: (list: readonly string[]) => `Llegadas anuladas: ${list.length}. ${list.join('; ')}`,
  categories: (total: number, lowered: number) =>
    `Categorías corregidas: ${total}${lowered > 0 ? `; ${many(lowered, '1 bajó', '{n} bajaron')}` : ''}`,
  steps: (count: number) => `Pasos anulados: ${count}`,
};
export const SECTIONS = {
  relevo: 'Relevo',
  avisos: 'Avisos',
  recibido: 'Lo que se recibió',
  cambios: 'Lo que cambió',
  metricas: 'Métricas',
  corte: 'Cómo estaba la cola',
} as const;
export const HI7 = {
  caption: 'Espera desde el triage hasta pasar a un box, por categoría de triage',
  passed: 'Ya pasaron',
  over: 'Superaron el objetivo',
  median: 'Mediana',
  p90: '9 de cada 10, hasta',
  waiting: 'Siguen esperando',
  waitingOver: 'De ellas, excedidas',
};
export const UI10 = {
  urgent: 'C1 y C2 de triage esperando',
  over: 'Excedidas',
  boxed: ET11,
  pending: 'Pendientes de box o con solicitud rechazada',
  triage: 'Sin triage o por aclarar',
  care: 'En atención',
  unused: 'Box asignado sin uso',
};
export const UI12 = 'Últimos 50 eventos';
export const UI13_LATE = 'se recibió con atraso';
export const UI14 = 'Después se aceptó.';
export const UI15 = (reason: string | null) => `Después dejó de contar. ${reason ?? ''}`.trim();
export const UI16 = 'Se anuló en pantalla.';
export const UI17 = 'Ya existía con otros datos. Se conserva lo primero.';
export const HI1 = (hour: string) => `Aviso de las ${hour}:`;
export const UI44 = (count: number) => many(count, '1 vigente', '{n} vigentes');
export const SI10 = {
  simulacion: 'Simulación',
  tablero: 'En pantalla',
  sistema: 'Otro sistema',
} as const;
export const ME = {
  received: 'Eventos recibidos',
  byResult: 'Aceptados, repetidos, rechazados',
  annulled: 'Registros anulados',
  raised: 'Subieron por espera',
  saturation: 'Avisos de saturación',
  requests: 'Solicitudes de box',
  attempts: 'Intentos, de ellos reintentos',
  failed: (result: string) => `Intentos sin box: ${result}`,
  rounds: 'Rondas sin resultado',
  roundsOf: (failed: number, total: number) => `${failed} de ${total}`,
  oldest: 'Pendiente de box más antigua',
  untilBox: 'Hasta confirmar box: mediana, y 95 de cada 100 hasta',
  help: [
    'Mediana: la mitad de quienes ya pasaron esperó esto o menos.',
    '9 de cada 10, hasta: de cada diez personas que ya pasaron, nueve esperaron esto o menos.',
    'Una ronda son hasta tres intentos seguidos por la misma persona.',
  ],
  none: 'Sin datos',
  loading: 'Cargando métricas',
} as const;

// ---------------------------------------------------------------- Person panel

export const UI19 = (place: number) => `Lugar ${place} de la cola`;
export const UI20 = (number: number, stage: string) => `Visita ${number}: ${stage.toLowerCase()}`;
export const UI21 = {
  arrival: 'Llegada',
  triage: 'Triage',
  raised: 'Subió por espera',
  care: 'Paso a box',
  out: 'Salida',
  box: 'Box de atención',
};
export const UI22 = {
  title: 'Solicitud de box',
  asked: 'Pedida',
  attempts: 'Intentos',
  last: 'Último resultado',
};
export const UI23 = (attempts: number, rounds: number) =>
  `${attempts} en ${many(rounds, '1 ronda', '{n} rondas')}`;
export const UI25 = (hour: string) => `Registrado a las ${hour}`;
export const UI26 = 'Sin efecto: se corrigió después';
export const UI27 = 'Cargando';
export const UI42 = {
  wait: 'Espera',
  goal: 'Objetivo',
  now: 'atención inmediata',
  over: 'Excedida por',
  left: 'Le quedan',
  as: 'Se atiende como',
};
export const PANEL = { unclear: 'Por aclarar', history: 'Historial' };

// ---------------------------------------------------------------- Start

export const UI28 = 'Quién sigue y a quién se le pasó el tiempo';
export const UI29 =
  'La cola de una urgencia, por categoría de triage y tiempo de espera. Elige cómo empezar: cada turno es independiente.';
export const UI30 = 'Volver al turno abierto';
export const IN1 = {
  day: 'Ver la jornada de ejemplo',
  simulated: 'Probar un turno simulado',
  live: 'Abrir un turno sin datos',
};
export const IN3 =
  'No encontramos el turno que estabas viendo. Puede haberse eliminado por falta de uso, o se perdieron sus datos. Si había personas esperando, aquí ya no figuran: ve a verlas y regístralas en un turno nuevo.';
export const IN4 = (minutes: number) =>
  `Tu red abrió demasiados turnos. Intenta en ${many(minutes, '1 minuto', '{n} minutos')}.`;
export const START_TITLE = {
  day: 'Jornada de ejemplo',
  simulated: 'Turno simulado',
  live: 'Turno sin datos',
};
export const UI31 =
  'Un día ya escrito, con datos ficticios, desde las 06:00. Sirve para comprobar el orden de la cola: reprodúcelo, o ve directo a las 11:05 o a las 12:00, las horas del ejemplo oficial.';
export const UI32 =
  'Parte sin nadie, a la hora de este equipo, y avanza a hora real. Registra a cada persona en pantalla o recibe eventos de otro sistema.';
export const UI33 = {
  title: 'Cargar tus propios eventos',
  text: 'Abre un turno sin datos a la hora que elijas. Después carga el archivo en Demostración.',
};
export const UI34 = { start: 'Inicio del turno', open: 'Abrir para cargar' };
export const UI35 = {
  title: 'Repetir las mismas fallas del sistema de camas',
  seed: 'Semilla, opcional',
};
export const UI36 = 'Abriendo';
export const UI37 = 'Qué vas a ver';
export const UI38 =
  'La primera persona de la cola. Manda la categoría, de C1 a C5, y luego la espera desde el triage.';
export const UI39 = {
  sample: 'Excedida, +31 min',
  text: 'Superó el tiempo objetivo de su categoría de triage.',
};
export const UI40 =
  'Esperó más del doble de su objetivo y subió una categoría, una sola vez. Solo de C3 a C5.';
export const UI41 =
  'El sistema de camas no respondió. Mantiene su lugar, la solicitud se repite sola y puedes elegir el box a mano.';
export const UI45 = 'Llegan personas, con datos inventados. Elige quién las pasa a un box.';
export const SI4 =
  'Llegadas y triages son los de la jornada de ejemplo; las salidas y los tiempos son supuestos. No incluye a quien se va sin atención: no hay un evento para registrarlo.';
export const SI5 = {
  persona: 'La simulación trae llegadas y salidas; tú pides box y pasas a cada persona.',
  simulacion:
    'La simulación también pasa a cada persona, sin pedir box: tú miras. Para ver cómo responde el sistema de camas, pide un box.',
} as const;

// ---------------------------------------------------------------- Demonstration

export const SHOW_BAR = 'Mostrar la barra';
/** The same address, for whoever cannot copy it with the button. */
export const COPY_BY_HAND = 'Copia este enlace';
export const DE5 = { until: 'Avanzar hasta', go: 'Avanzar' };
export const DE7 = (count: number) =>
  many(count, '1 evento de la jornada por llegar.', '{n} eventos de la jornada por llegar.');
export const DE9 = 'Camas deja de responder hasta que lo apagues.';
export const DE10 = { title: 'Enviar un evento', send: 'Enviar evento' };
export const DE11 = {
  title: 'Cargar un archivo de eventos',
  file: 'Archivo JSON Lines, un evento por línea',
  send: 'Enviar archivo',
};
export const DE12 = 'Enviando';
export const DE13 = (seed: number) =>
  `Semilla ${seed}. Al reproducir rápido, los segundos que tarda camas equivalen a varios minutos del turno.`;
export const DE15 =
  'Lo que registres aquí cambia los resultados de la jornada. Para verlos sin cambios, abre un turno nuevo.';

// ---------------------------------------------------------------- Ended turn and record limit

export const TE8 = (hour: string) =>
  `La hora debe ser anterior a las ${hour}, cuando terminó el turno. Para registrar algo posterior, extiéndelo.`;
export const TE19 = (end: LocalDateTime) =>
  `Hasta las ${dayHourLabel(addMinutes(end, EXTENSION_MIN))}. No cambia la cola, las esperas, los avisos ni las solicitudes de box.`;
export const TE29 = (left: number) =>
  many(
    left,
    'Sigue registrando aquí a quien llegue: este turno puede guardar 1 llegada más. Después, regístralas en un turno nuevo; quienes ya están siguen en este.',
    'Sigue registrando aquí a quienes lleguen: este turno puede guardar unas {n} llegadas más. Después, regístralas en un turno nuevo; quienes ya están siguen en este.',
  );

// ---------------------------------------------------------------- Frame

export const UI2 = {
  sistema: 'Tema: sistema',
  claro: 'Tema: claro',
  oscuro: 'Tema: oscuro',
} as const;
