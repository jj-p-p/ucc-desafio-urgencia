import type { CategoryNumber, LocalDateTime } from '../../../src/contract.ts';
import { addMinutes, clockTime, dayHourLabel, durationLabel, hourLabel } from './format.ts';

/**
 * Phrases of the frame and the queue, the first thing loaded; the rest are in `texts-views.ts`.
 * Every phrase the web writes is once, under the code of the text catalogue. What the service stores
 * or answers has its own catalogue there: the web never trims or interprets those phrases.
 */

export const many = (count: number, one: string, more: string) =>
  (count === 1 ? one : more).replace('{n}', String(count));

/** The strip and the wall screens weigh the first part. */
export interface Emphasis {
  strong: string;
  rest: string;
}

const weigh = (strong: string, rest = ''): Emphasis => ({ strong, rest });

export const EXTENSION_MIN = 12 * 60;

// ---------------------------------------------------------------- Strip: people

export const FR1 = (hour: string, left: number) =>
  weigh(
    `El turno terminó a las ${hour}:`,
    ` la hora y las esperas no avanzan${left > 0 ? `. Esperando o por aclarar: ${left}` : ''}`,
  );
export const FR1_SHORT = 'El turno terminó: la hora no avanza';
export const FR1_LEFT = (left: number) => `${left} esperando o por aclarar`;
export const FR1_WITH_C1 = (hour: string) => `El turno terminó a las ${hour}`;
export const FR2 = (hour: string, left: number) =>
  weigh(
    `La jornada de ejemplo terminó a las ${hour}${left > 0 ? '.' : ''}`,
    left > 0
      ? ` ${many(left, '1 persona sigue en la cola', '{n} personas siguen en la cola')}`
      : '',
  );
export const FR2_SHORT = (hour: string) => `Fin de la jornada: ${hour}`;
export const FR3 = (hour: string) =>
  weigh(`En pausa desde las ${hour}.`, ' Las esperas y los avisos no avanzan');
export const FR3_SHORT = 'En pausa: las esperas no avanzan';
export const FR4 = (age: string) =>
  weigh('Sin conexión.', ` Datos de hace ${age}: pueden haber cambiado`);
export const FR4_SHORT = (age: string) => `Sin conexión hace ${age}`;
export const FR5 = (patient: string, wait: number, more: number) =>
  weigh(`C1 esperando: ${patient}`, `, ${durationLabel(wait)}${more > 0 ? `, y ${more} más` : ''}`);
export const FR5_SHORT = (patient: string, more: number) =>
  `C1: ${patient}${more > 0 ? ` +${more}` : ''}`;
export const FR6 = (patient: string, category: number, more: number) =>
  weigh(`Por aclarar: ${patient}`, `, triage C${category}${more > 0 ? `, y ${more} más` : ''}`);
export const FR6_WORSE = (patient: string, triage: number, now: number) =>
  weigh(`Por aclarar: ${patient}`, ` empeoró. Triage C${triage}, ahora sería C${now}`);
export const FR6_UNREGISTERED = (patient: string, category: number) =>
  weigh(`Por aclarar: ${patient}`, `, triage C${category} sin registrar`);
export const FR6_SHORT = (count: number) => `Por aclarar: ${count}`;
export const FR7 = (count: number) => `C2 atrasadas: ${count}`;
export const FR7_WORST = (patient: string, over: number) => `; ${patient}, +${durationLabel(over)}`;
export const FR7_SHORT = (count: number, over: number) =>
  `C2 atrasadas: ${count}, +${durationLabel(over)}`;
export const FR8 = (patient: string, minutes: number) =>
  weigh(patient, `, C2, espera más de ${minutes} min`);
export const FR8_SHORT = (patient: string, minutes: number) =>
  `${patient}, C2, superó ${minutes} min`;
export const FR9 = (patient: string, more: number) =>
  weigh(
    'Camas rechazó la solicitud:',
    ` ${patient}${more > 0 ? ` y ${more} más` : ''}. Elige el box a mano`,
  );
export const FR10 = (patient: string, more: number) =>
  weigh('Pendiente de box, camas no contestó:', ` ${patient}${more > 0 ? ` y ${more} más` : ''}`);
export const FR11 = (count: number) => (count === 0 ? 'Ver avisos' : `+${count}`);
export const FR11_NAME = (count: number) =>
  count === 0 ? 'Ver avisos' : many(count, 'Ver 1 aviso más', 'Ver {n} avisos más');
export const FR12 = 'Sin avisos urgentes';
export const FR13 = '¿Pasó algo mientras no había conexión? Regístralo con su hora';
export const FR13_SHORT = '¿Pasó algo sin conexión?';
export const FR14 = (box: string, more: number) =>
  `Falta registrar quién pasó a ${box}${
    more > 0 ? ` y a ${many(more, '1 box más', '{n} boxes más')}` : ''
  }`;
export const FR15 = (hour: string) =>
  weigh(`La hora no avanza desde las ${hour}:`, ' las esperas y los avisos no están al día');
export const FR15_SHORT = (hour: string) => `La hora no avanza: ${hour}`;
/** Without dates when both hours are of the same day. */
export const FR16 = (from: LocalDateTime, to: LocalDateTime) => {
  const [a, b] =
    from.slice(0, 10) === to.slice(0, 10)
      ? [clockTime(from), clockTime(to)]
      : [dayHourLabel(from), dayHourLabel(to)];
  return `La hora saltó de ${a} a ${b}; las esperas también. ¿Falta registrar algo?`;
};
export const FR16_SHORT = (to: LocalDateTime) => `La hora saltó a las ${clockTime(to)}`;
export const COUNTERS = {
  c1: (count: number) => `C1: ${count}`,
  unclear: (count: number) => `Por aclarar: ${count}`,
  c2: (count: number) => `C2 atrasadas: ${count}`,
};

/** Under the clock. */
export const CLOCK_MARK = {
  paused: 'En pausa',
  stale: 'Sin datos',
  frozen: 'No avanza',
  ended: 'Terminó',
  real: 'Hora real',
  speed: (minutes: number) => `${minutes} min/s`,
};

// ---------------------------------------------------------------- Bed system

export const CA1 = (hour: string) => `Último box confirmado ${hour}`;
export const CA2 = 'Camas no responde';
export const CA2_BY_HAND = 'Elige el box a mano';
export const CA2_SHORT = (count: number) =>
  weigh(count > 0 ? `Camas no responde: ${count}.` : 'Camas no responde.', ' Elige el box a mano');
export const CA3 = 'Camas falla al responder';
export const CA3_SHORT = (count: number) => `${CA3}: ${count}`;
export const PENDING_BY_HAND = (count: number) =>
  many(count, '1 pendiente de box: elige a mano', '{n} pendientes de box: elige a mano');
export const CA4 = 'Camas: nadie ha pedido box todavía';
export const CA5 = 'Sistema de camas simulado';
export const CA8 = (hour: string, waiting: number, taken: number) => [
  `Camas volvió a responder a las ${hour}.`,
  `Con box, por pasar: ${waiting}.`,
  ...(taken > 0 ? [`Con otra persona en ese box: ${taken}.`] : []),
];
export const CA9 = 'Camas: esperando la primera respuesta';
export const TE13 = 'Camas: no se pide box, el turno terminó';
export const TE13_PENDING = (count: number) =>
  many(count, '1 pendiente de box: extiende el turno', '{n} pendientes de box: extiende el turno');

// ---------------------------------------------------------------- Queue

export const TX1 =
  'Primero la categoría, después la espera. De C3 a C5, quien espera más del doble de su objetivo sube una categoría, una sola vez.';
export const ET1_AS = 'Se atienden como';
export const ET1 = (category: number, count: number) =>
  `C${category}: ${many(count, '1 persona', '{n} personas')}`;
export const ET2 = (category: number, count: number) =>
  many(count, `1 sube desde C${category}`, `{n} suben desde C${category}`);
export const NEXT = 'Sigue';
export const ET3 = 'Sigue';
export const ET4 = (category: number) => `sube a C${category} por espera`;
/** The state of the challenge, with its own words. */
export const ET5 = 'pendiente de box';
export const ET6 = 'pendiente de box';
export const ET7 = (category: number, hour: string) => `empeoró: sería C${category}, ${hour}`;
export const ET8 = (category: number, hour: string) => `C${category} por aclarar, ${hour}`;
export const ET9 = (from: number, to: number) => `corregida de C${from} a C${to}`;
export const ET10 = (box: string, people: readonly string[]) =>
  people.length === 1 ? `${box} lo usa ${people[0]}` : `en ${box} hay ${people.length} personas`;
export const ET11 = 'Con box, por pasar';
export const C1_WITHOUT_BOX = 'C1 sin box';
export const ET14 = {
  all: (count: number) => `Toda la cola (${count})`,
  boxed: (count: number) => `Con box (${count})`,
};
export const UI6 = {
  urgent: (count: number) => `C1 y C2 (${count})`,
  over: (count: number) => `Atrasadas (${count})`,
};
export const ET15 = (box: string) => `se anuló su paso a ${box}`;
export const ET16 = 'elige el box a mano';
export const ET17 = (box: string, patient: string) => `${box} también espera a ${patient}`;
export const ET18 = (box: string) => `${box}, por pasar`;
export const ET19 = 'no se pidió: muchas a la vez';
export const LEFT = (minutes: number) => many(minutes, 'queda 1 min', 'quedan {n} min');
export const LATE = 'atrasada';
export const HEAD_LATE = 'Atraso';
export const TE9 = 'quedó sin box';
export const TX2 = (shown: number, total: number, what: string) =>
  `Mostrando ${shown} de ${total}: ${what}.`;
export const TX2_TRIAGE = (category: number) => `C${category} de triage`;
export const TX2_CLEAR = 'Quitar filtro';
export const TX3 = 'C1 y C2 más abajo:';
export const BEDS_DOWN_SHORT = 'Camas no responde';
export const BEDS_DOWN = 'El sistema de camas no responde. Elige el box tú.';
export const TX3_GO = 'Ir a la primera';
export const TX4 = (count: number) =>
  many(count, '1 cambio sin mostrar.', '{n} cambios sin mostrar.');
export const TX4_DO = 'Actualizar';
export const TX4_SHORT = (count: number) => `Actualizar (${count})`;
export const TX5 = (count: number, threshold: number) =>
  `Saturación: ${count} personas en C3. El límite es ${threshold}.`;
export const TX6 = 'Sin saturación en C3.';

/** Column titles, for the screen reader. */
export const UI7 = {
  place: 'Lugar',
  person: 'Persona',
  triage: 'Triage',
  state: 'Estado',
  wait: 'Espera',
  box: 'Box',
};

export const MINI = {
  empty: 'Vacío',
  several: (count: number) => `${count} personas`,
  waits: (patient: string) => `Espera a ${patient}`,
  who: '¿Quién entró?',
  check: 'Revisar',
};
export const LATE_TITLE = 'Atrasadas';
export const CROWDED = 'saturación';
/** Leaving a box, in one click. */
export const OUT = { alta: 'Alta', hospitalizacion: 'Hospitalizar' } as const;
export const MORE_OF = (patient: string) => `Más opciones de ${patient}`;
export const ORDER_HELP = 'Cómo se ordena';
export const ET20 = (over: number, total: number) => `${over} de ${total} atrasadas`;
export const ET21_NONE = 'nadie atrasada';
export const ET22 = 'La próxima:';
export const ET22_ONE = (patient: string, minutes: number) =>
  `${patient}, ${minutes === 0 ? 'en este minuto' : LEFT(minutes)}`;
export const ET22_NONE = 'nadie a tiempo';
export const GOAL = (category: number, minutes: number) =>
  category === 1 ? 'Atención inmediata.' : `Objetivo: ${minutes} min.`;
export const SEE = (category: number) => `Ver solo C${category}`;

// ---------------------------------------------------------------- Receipts

export const RC7 = (patient: string) => `Se pidió box para ${patient}.`;
export const RC3 = (patient: string, box: string, hour: string) =>
  `${patient} pasó a ${box} a las ${hour}.`;
export const RC3_SHORT = (patient: string, box: string) => `${patient} en ${box}`;
export const RC21 = (patient: string, place: number | null) =>
  `${patient} volvió a la cola con toda su espera.${place === null ? '' : ` Lugar ${place}.`}`;
export const RC25 = (patient: string, box: string) =>
  `Se anuló la salida de ${patient}. Está otra vez en ${box}.`;
export const RC26 = (patient: string, box: string) =>
  `${patient} sigue en atención en ${box}: lo informó otro sistema.`;
export const RC8 = (fact: string, patient: string) =>
  `No sabemos si se registró ${fact} de ${patient}. Pulsa otra vez: si ya estaba, no se repite.`;

// ---------------------------------------------------------------- Buttons

export const BD = {
  newTurn: 'Abrir un turno nuevo',
  resume: 'Reanudar',
  moveTo: (box: string) => `Pasar a ${box}`,
  chooseBox: 'Elige un box',
  cancel: 'Cancelar',
  close: 'Cerrar',
  confirm: (category: CategoryNumber) => `Confirmar C${category}`,
  chooseCategory: 'Elige una categoría',
  discharged: 'Alta',
  admitted: 'Hospitalización',
  discharge: 'Registrar salida',
  reviewed: (box: string) => `Marcar ${box} como revisado`,
  arrival: 'Registrar llegada',
  triage: 'Registrar triage',
  earlierDischarge: 'Registrar salida anterior',
  arrivalAt: (hour: string) => `Registrar su llegada de las ${hour}`,
  another: 'Es otra: usa otro código',
  copyLink: 'Copiar enlace del turno',
  giveCode: 'Entregar código',
  annulStep: 'Anular el paso',
  dischargeInstead: 'Registrar su salida',
  correctTo: (category: CategoryNumber) => `Corregir a C${category}`,
  annulArrival: 'Anular la llegada',
  annulTriage: 'Anular el triage',
  annulDischarge: 'Anular la salida',
  worseAndBox: 'Registrar y elegir box',
  worseOnly: 'Solo registrar',
  atThatTime: 'Registrar con esa hora',
  whoEntered: 'Registrar quién pasó',
  nobodyEntered: 'No pasó nadie',
  withItsTime: 'Registrarlo con su hora',
  extend: 'Extender 12 horas',
  stay: 'Seguir en este turno',
  pastFact: 'Registrar con hora',
  pastFactShort: 'Anotar con hora',
  correct: 'Corregir',
  changeCategory: 'Cambiar categoría',
  clarified: 'Ya está aclarado',
  treated: 'Sí, recibió atención',
  stillWaiting: 'No, sigue esperando',
  otherBox: 'Otro box',
  otherCode: 'Otro código',
};
/** On a row: a box whose name is not `BOX-` and up to two digits does not fit. */
export const BF = {
  moveTo: (box: string) => (/^BOX-\d{1,2}$/i.test(box) ? `Pasar a ${box}` : 'Pasar a su box'),
  check: (box: string) => (/^BOX-\d{1,2}$/i.test(box) ? `Revisar ${box}` : 'Revisar su box'),
  choose: 'Elegir box',
  ask: 'Pedir box',
  searching: 'Buscando box…',
};
export const UNDO = 'Deshacer';
export const WENT = (box: string) => `Pasó a ${box}`;
/** For «No sabemos si se registró …». */
export const STEP_TO = (box: string) => `el paso a ${box}`;
export const EXIT = 'la salida';
export const WENT_OUT = (patient: string) => `${patient} salió`;
export const BS = {
  retry: 'Reintentar',
  call: 'Llamar',
  called: (times: number, minutes: number) =>
    times > 1
      ? `${times} llamados, ${durationLabel(minutes)}`
      : `Llamado, ${durationLabel(minutes)}`,
};

// ---------------------------------------------------------------- Empty

export const VA1 = 'Nadie en la cola.';
export const VA2 = {
  unclear: (count: number) => `Por aclarar: ${count}`,
  untriaged: (count: number) => `Sin triage: ${count}`,
};
export const VA3 = (hour: string) => `La jornada parte a las ${hour}, sin nadie.`;
export const VA4 = (category: number, unclear: number) =>
  `Nadie en C${category} en la cola.${unclear > 0 ? ` Por aclarar con triage C${category}: ${unclear}.` : ''}`;
export const VA8 = 'Nadie por pasar.';
export const VA11 = 'Nada pendiente.';
export const DATA_OF = (hour: string) => `Datos de las ${hour}.`;
/** Why the screen is not up to date, after the hour of its data. */
export const CAUSE = {
  al_dia: '',
  sin_datos: ' Sin conexión.',
  terminado: ' El turno terminó.',
  fin_de_jornada: ' La jornada terminó.',
  en_pausa: ' En pausa.',
  no_avanza: ' La hora no avanza.',
};

// ---------------------------------------------------------------- Wall screens

export const LL1 = (patient: string, box: string) => `Se llamó a ${patient} a ${box}.`;
export const LL3 = (box: string, patient: string) =>
  `En ${box} todavía está ${patient}. ¿Llamar igual?`;
export const LL = { again: 'Llamar otra vez', annul: 'Anular llamado' };

// ---------------------------------------------------------------- Person panel

/** State of a request, for the panel. */
export const SB = {
  asking: (patient: string) => `Se pidió box para ${patient}.`,
  pending: (patient: string) =>
    `Camas no contestó. ${patient} queda pendiente de box, mantiene su lugar y la solicitud se repite sola. Puedes elegir el box a mano sin esperar.`,
  assigned: (patient: string, box: string) => `Camas asignó ${box} a ${patient}.`,
  stillToMove: 'Por pasar.',
  refused: (patient: string) =>
    `Camas rechazó la solicitud de ${patient}. Sigue en la cola: elige el box a mano.`,
  replaced: (patient: string, box: string) =>
    `${patient} pasó a ${box} sin box confirmado. Si camas asignó otro a su nombre, aparecerá un aviso.`,
  unused: (patient: string, box: string, went: string) =>
    `${box} sigue a nombre de ${patient} en camas, pero ${patient} pasó a ${went}.`,
  unusedNobody: (patient: string, box: string) => `${box} sigue a nombre de ${patient} en camas.`,
  used: (patient: string, box: string) => `Solicitud de ${patient} cerrada: pasó a ${box}.`,
  reviewed: (patient: string, went: string, box: string) =>
    `Solicitud de ${patient} cerrada: pasó a ${went}. ${box} se marcó como revisado.`,
  none: (patient: string) => `Solicitud de ${patient} cerrada: no quedó un box a su nombre.`,
  reviewedWaiting: (patient: string, box: string) =>
    `Camas dio ${box} a ${patient} y ya se marcó como revisado. No se puede pedir otro para esta espera: elige el box a mano.`,
};

// ---------------------------------------------------------------- Start

export const IN5 = 'Cargando el turno';
export const UI5 = 'No se pudo abrir el turno. Se sigue intentando.';

export const SI1 = 'Simulación · datos inventados';
export const SI2 = { persona: 'Tú decides', simulacion: 'La simulación decide' } as const;
export const SI3 = 'Prototipo con datos ficticios';
export const SI7 = (waiting: number, empty: number) =>
  `En pausa: hace 1 h que nadie pasa a un box. En la cola: ${waiting}. Boxes vacíos: ${empty}. Pasa a alguien y reanuda.`;
export const SI8 = (hour: string) =>
  `Nadie pasó a un box desde las ${hour}. Por eso crecen las esperas.`;
export const SI9 = (hour: string) =>
  `La jornada no tiene eventos desde las ${hour}. Las esperas crecen porque nadie más pasó.`;
export const KEEP_GOING = (hour: string) => `Seguir después de las ${hour}`;

// ---------------------------------------------------------------- Errors

export const ER1 = 'No hay conexión. No se envió nada: regístralo cuando vuelva.';
export const ER3 =
  'No se guardó: hubo un error en esta pantalla. Actualiza la página y regístralo otra vez.';
export const RZ14 = (patient: string) =>
  `No se pidió box para ${patient}: hay demasiadas solicitudes a la vez. Elige el box a mano o pídelo otra vez en unos segundos.`;
export const RZ15 =
  'Este turno llegó a su tope de registros: aquí ya no se guarda nada más. La cola sigue a la vista. Registra en un turno nuevo lo que ocurra desde ahora.';

// ---------------------------------------------------------------- Demonstration

export const DE1 = 'Demostración';
export const DE2 = {
  running: 'En marcha',
  paused: (hour: string) => `En pausa desde las ${hour}`,
  ended: (hour: string) => `Terminó a las ${hour}`,
};
export const DE3 = { play: 'Reproducir', pause: 'Pausar' };
export const DE4 = 'Ritmo';
export const DE6 = (time: string) => `Ir a las ${time}`;
export const DE8 = 'Simular una caída';
export const DE14 = {
  title: 'Este turno',
  text: (from: LocalDateTime, to: LocalDateTime, live: boolean) =>
    live
      ? `Empezó a las ${dayHourLabel(from)}. Se extiende solo; por ahora llega hasta las ${dayHourLabel(to)}. Quien tenga su enlace puede operarlo.`
      : `Empezó a las ${dayHourLabel(from)} y termina a las ${dayHourLabel(to)}. Quien tenga su enlace puede operarlo.`,
  open: 'Abrir en otra pantalla',
  copied: 'Enlace copiado.',
};

// ---------------------------------------------------------------- Ended turn and record limit

export const TE1 = (ended: LocalDateTime) =>
  weigh(
    `El turno terminó a las ${clockTime(ended)}.`,
    ` Extiéndelo hasta las ${dayHourLabel(addMinutes(ended, EXTENSION_MIN))} para pedir box, llamar y registrar lo que pasa ahora: nadie pierde su lugar, su espera ni su box. Si ocurrió antes, usa Registrar con hora.`,
  );
export const TE17 = (end: LocalDateTime) => `Termina ${clockTime(end)}`;
export const TE17_SHORT = (end: LocalDateTime) => `Fin ${clockTime(end)}`;
export const TE17_NAME = (end: LocalDateTime) =>
  `El turno termina a las ${clockTime(end)}. Abrir Este turno`;
export const TE18 = (end: LocalDateTime, now: LocalDateTime) =>
  `El turno termina a las ${hourLabel(end, now)}. Extiéndelo antes para que la hora, las esperas y los avisos no se detengan.`;
export const TE20 = (end: LocalDateTime, wasEnded: boolean, button: string) =>
  wasEnded
    ? `El turno se extendió hasta las ${dayHourLabel(end)} y quedó en pausa. Pulsa ${button} para que avance la hora.`
    : `El turno se extendió hasta las ${dayHourLabel(end)}.`;
export const TE21 = (end: LocalDateTime) =>
  `El turno ya se había extendido: termina a las ${dayHourLabel(end)}.`;
export const TE23 = 'No sabemos si el turno se extendió. Pulsa otra vez: no se extiende dos veces.';
export const TE26 =
  'Este turno ya no puede guardar más llegadas. Registra en un turno nuevo a quien llegue desde ahora. Quienes ya están siguen en este.';
export const TE27 = 'Este turno ya no guarda más llegadas';
export const TE28 = 'Este turno ya no guarda nada más';
export const EXTEND_NAME = (end: LocalDateTime) =>
  `${BD.extend}, hasta las ${dayHourLabel(addMinutes(end, EXTENSION_MIN))}`;

// ---------------------------------------------------------------- Frame

export const UI1 = {
  more: 'Más',
  staff: 'Abrir pantalla del personal',
  waiting: 'Abrir pantalla de la sala de espera',
};
export const UI3 = { queue: 'Ir a la cola', other: 'Ir al contenido' };
export const UI4 = { retry: 'Reintentar', name: 'Reintentar la conexión' };
