import type { CategoryNumber, LocalDateTime } from '../../../src/contract.ts';
import { addMinutes, clockTime, dayHourLabel, durationLabel, hourLabel } from './format.ts';

/**
 * Every phrase the web writes, once, under the code of the text catalogue. What the service stores
 * or answers has its own catalogue there: the web never trims or interprets those phrases.
 */

const many = (count: number, one: string, more: string) =>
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
/** In the panel, that may cover the strip. */
export const FR4_PANEL = 'Sin conexión. Los datos pueden haber cambiado.';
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
export const FR7 = (count: number) => `C2 de triage excedidas: ${count}`;
export const FR7_WORST = (patient: string, over: number) => `; ${patient}, +${durationLabel(over)}`;
export const FR7_SHORT = (count: number, over: number) =>
  `C2 excedidas: ${count}, +${durationLabel(over)}`;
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
  c2: (count: number) => `C2 excedidas: ${count}`,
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
  `Con box, falta pasar: ${waiting}.`,
  ...(taken > 0 ? [`Con otra persona en ese box: ${taken}.`] : []),
];
export const CA9 = 'Camas: esperando la primera respuesta';
export const TE13 = 'Camas: no se pide box, el turno terminó';
export const TE13_PENDING = (count: number) =>
  many(count, '1 pendiente de box: extiende el turno', '{n} pendientes de box: extiende el turno');

// ---------------------------------------------------------------- Queue

export const TX1 =
  'Primero la categoría, después la espera. De C3 a C5, quien espera más del doble de su objetivo sube una categoría, una sola vez.';
export const ET1 = (category: number, count: number) => `Se atienden como C${category} · ${count}`;
export const ET2 = (category: number, count: number) =>
  many(
    count,
    `1 es C${category} que subió por espera`,
    `{n} son C${category} que subieron por espera`,
  );
export const ET2_SHORT = (category: number, count: number) =>
  many(count, `1 subió desde C${category}`, `{n} subieron desde C${category}`);
export const ET3 = 'Sigue';
export const ET4 = 'subió por espera';
export const ET5 = 'pendiente de box: camas no contestó';
/** The same, as the title of a half of the card. */
export const ET5_TITLE = 'Pendiente de box: camas no contestó';
export const ET5_SHORT = 'pendiente: sin respuesta';
export const ET6 = 'camas rechazó la solicitud';
export const ET7 = (category: number, hour: string) => `empeoró: sería C${category}, ${hour}`;
export const ET8 = (category: number, hour: string) => `C${category} por aclarar, ${hour}`;
export const ET9 = (from: number, to: number) => `corregida de C${from} a C${to}`;
export const ET10 = (box: string, people: readonly string[]) =>
  people.length === 1
    ? `su ${box}: figura ${people[0]}`
    : `su ${box}: figuran ${people.length} personas`;
export const ET10_SHORT = (box: string, people: readonly string[]) =>
  people.length === 1 ? ET10(box, people) : `su ${box}: figuran ${people.length}`;
export const ET11 = 'Con box, falta pasar';
export const ET11_MORE = (count: number) => `y ${count} más`;
export const ET12 = {
  ask: 'Falta pedir box',
  c1: 'C1 sin box',
  unconfirmed: 'Sin box confirmado',
};
export const ET13 = 'Siguen en la cola hasta que pasen';
export const ET14 = {
  all: (count: number) => `Toda la cola (${count})`,
  boxed: (count: number) => `Con box (${count})`,
};
export const UI6 = {
  urgent: (count: number) => `C1 y C2 (${count})`,
  over: (count: number) => `Excedidas (${count})`,
};
export const ET15 = (box: string) => `se anuló su paso a ${box}`;
export const ET16 = 'elige el box a mano';
export const ET17 = (box: string, patient: string) => `${box} también es de ${patient}`;
export const ET17_SHORT = (patient: string) => `box también de ${patient}`;
export const ET18 = (box: string) => `${box}, falta pasar`;
export const ET19 = 'no se pidió: muchas a la vez';
export const ET23 = (goal: number) => `de ${goal} min`;
export const LEFT = (minutes: number) => many(minutes, 'queda 1 min', 'quedan {n} min');
export const TE9 = 'quedó sin box confirmado';
export const TE9_PANEL = (patient: string) => `${patient} ${TE9}.`;
export const TX2 = (shown: number, total: number, what: string) =>
  `Mostrando ${shown} de ${total}: ${what}.`;
export const TX2_TRIAGE = (category: number) => `C${category} de triage`;
export const TX2_CLEAR = 'Quitar filtro';
export const TX3 = { out: 'Fuera de la vista:', urgent: 'C1 y C2 de triage:' };
export const TX3_GO = 'Ir a la primera';
export const TX4 = (count: number) =>
  many(count, '1 cambio sin mostrar.', '{n} cambios sin mostrar.');
export const TX4_DO = 'Actualizar';
export const TX4_SHORT = (count: number) => `Actualizar (${count})`;
export const TX5 = (count: number, threshold: number) =>
  `Saturación: ${count} personas se atienden como C3. El umbral es ${threshold}.`;
export const TX6 = 'C3 bajo el umbral de saturación.';

/** Column titles, for the screen reader. */
export const UI7 = {
  place: 'Lugar',
  person: 'Persona',
  triage: 'Triage',
  as: 'Se atiende como',
  state: 'Estado',
  wait: 'Espera',
  box: 'Box',
};

export const WAIT_TIMES_TITLE = 'Tiempo excedido, por categoría de triage';
export const ET20 = (over: number, total: number) => `${over} de ${total} excedidas`;
export const ET21 = 'La más excedida';
export const ET21_NONE = 'Nadie excedida';
export const ET22 = 'Próxima en excederse';
export const ET22_ONE = (patient: string, minutes: number) =>
  `${patient}, ${minutes === 0 ? 'en este minuto' : LEFT(minutes)}`;
export const ET22_NONE = 'Nadie en plazo';

// ---------------------------------------------------------------- Receipts

export const FACT = {
  llegada: 'la llegada',
  triage: (category: number) => `el triage C${category}`,
  atencion: (box: string) => `el paso a ${box}`,
  alta: 'el alta',
  hospitalizacion: 'la hospitalización',
};
const inPlace = (place: number | null) => (place === null ? '' : ` Lugar ${place}.`);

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
export const RC7 = (patient: string) => `Se pidió box para ${patient}. Sigue en la cola.`;
export const RC8 = (fact: string, patient: string) =>
  `No sabemos si se registró ${fact} de ${patient}. Pulsa otra vez: si ya estaba, no se repite.`;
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
export const CF2 = (category: number, wait: number) =>
  `C${category} de triage. Espera ${durationLabel(wait)}.`;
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
  moveSomewhere: 'Pasar a un box…',
  ask: 'Pedir box',
};
export const BS = {
  retry: 'Reintentar',
  attempt: (number: number) => `Intento ${number} de 3`,
  call: 'Llamar',
  called: (times: number, minutes: number) =>
    times > 1
      ? `${times} llamados, ${durationLabel(minutes)}`
      : `Llamado, ${durationLabel(minutes)}`,
};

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

export const VA1 = 'Nadie en la cola.';
export const VA2 = {
  unclear: (count: number) => `Por aclarar: ${count}`,
  untriaged: (count: number) => `Sin triage: ${count}`,
};
export const VA3 = (hour: string) => `La jornada parte a las ${hour}, sin nadie.`;
export const VA4 = (category: number, unclear: number) =>
  `Nadie en C${category} en la cola.${unclear > 0 ? ` Por aclarar con triage C${category}: ${unclear}.` : ''}`;
export const VA5 = 'Nadie espera triage.';
export const VA6 = 'Nada por aclarar.';
export const VA7 = 'Nadie figura en atención.';
export const VA7_BOX = 'Nadie figura aquí.';
export const VA8 = 'Nadie tiene box asignado.';
export const VA9 = 'Todos tienen box pedido.';
export const VA10 = 'No hay avisos vigentes.';
export const VA11 = 'Nada pendiente.';
export const VA12 = 'Todavía no llegan eventos.';
export const DATA_OF = (hour: string) => `Datos de las ${hour}.`;
export const OVER_BY = 'Excedida por';
export const TO_MOVE = 'falta pasar';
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

export const LL1 = (patient: string, box: string) => `Se llamó a ${patient} a ${box}.`;
export const LL2 = (patient: string) => `Se anuló el llamado de ${patient}. Sigue en su lugar.`;
export const LL3 = (box: string, patient: string) =>
  `En ${box} figura ${patient} en atención. Revisa el box antes de llamar.`;
export const LL4 = (patient: string, box: string) => `Llamado de ${patient} a ${box}`;
export const LL5 = (patient: string) => `Llamar a ${patient}`;
export const LL = { again: 'Llamar otra vez', annul: 'Anular llamado' };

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
export const UI43 = {
  worse: 'Empeoró',
  worseAt: (hour: string, category: number) => `a las ${hour}, sería C${category}`,
  corrected: 'Categoría corregida',
  correctedFrom: (from: number, to: number) => `de C${from} a C${to}`,
  annulled: 'Paso anulado',
  box: 'Box',
};
export const PANEL = { unclear: 'Por aclarar', history: 'Historial' };

/** State of a request, for the panel. */
export const SB = {
  asking: (patient: string) => `Se pidió box para ${patient}.`,
  pending: (patient: string) =>
    `Camas no contestó. ${patient} queda pendiente de box, mantiene su lugar y la solicitud se repite sola. Puedes elegir el box a mano sin esperar.`,
  assigned: (patient: string, box: string) => `Camas asignó ${box} a ${patient}.`,
  stillToMove: 'Falta pasar.',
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

export const UI28 = 'Quién sigue y a quién se le pasó el tiempo';
export const UI29 =
  'La cola de una urgencia, por categoría de triage y tiempo de espera. Elige cómo empezar: cada turno es independiente.';
export const UI30 = 'Volver al turno abierto';
export const IN1 = {
  day: 'Ver la jornada de ejemplo',
  simulated: 'Probar un turno simulado',
  live: 'Abrir un turno sin datos',
};
export const IN2 = 'Volver al último turno';
export const IN3 =
  'No encontramos el turno que estabas viendo. Puede haberse eliminado por falta de uso, o se perdieron sus datos. Si había personas esperando, aquí ya no figuran: ve a verlas y regístralas en un turno nuevo.';
export const IN4 = (minutes: number) =>
  `Tu red abrió demasiados turnos. Intenta en ${many(minutes, '1 minuto', '{n} minutos')}.`;
export const IN5 = 'Cargando el turno';
export const UI5 = 'No se pudo abrir el turno. Se sigue intentando.';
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

export const SI1 = 'Simulación · datos inventados';
export const SI2 = { persona: 'Tú decides', simulacion: 'La simulación decide' } as const;
export const SI3 = 'Prototipo con datos ficticios';
export const SI4 =
  'Llegadas y triages son los de la jornada de ejemplo; las salidas y los tiempos son supuestos. No incluye a quien se va sin atención: no hay un evento para registrarlo.';
export const SI5 = {
  persona: 'La simulación trae llegadas y salidas; tú pides box y pasas a cada persona.',
  simulacion:
    'La simulación también pasa a cada persona, sin pedir box: tú miras. Para ver cómo responde el sistema de camas, pide un box.',
} as const;
export const SI6 = 'Ya no llegan más personas en esta simulación.';
export const SI7 = (waiting: number, empty: number) =>
  `En pausa: hace 1 h que nadie pasa a un box. En la cola: ${waiting}. Boxes donde no figura nadie: ${empty}. Pasa a alguien y reanuda.`;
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
export const SHOW_BAR = 'Mostrar la barra';
/** The same address, for whoever cannot copy it with the button. */
export const COPY_BY_HAND = 'Copia este enlace';
export const DE2 = {
  running: 'En marcha',
  paused: (hour: string) => `En pausa desde las ${hour}`,
  ended: (hour: string) => `Terminó a las ${hour}`,
};
export const DE3 = { play: 'Reproducir', pause: 'Pausar' };
export const DE4 = 'Ritmo';
export const DE5 = { until: 'Avanzar hasta', go: 'Avanzar' };
export const DE6 = (time: string) => `Ir a las ${time}`;
export const DE7 = (count: number) =>
  many(count, '1 evento de la jornada por llegar.', '{n} eventos de la jornada por llegar.');
export const DE8 = 'Simular una caída';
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
export const DE14 = {
  title: 'Este turno',
  text: (from: LocalDateTime, to: LocalDateTime, live: boolean) =>
    live
      ? `Empezó a las ${dayHourLabel(from)}. Se extiende solo; por ahora llega hasta las ${dayHourLabel(to)}. Quien tenga su enlace puede operarlo.`
      : `Empezó a las ${dayHourLabel(from)} y termina a las ${dayHourLabel(to)}. Quien tenga su enlace puede operarlo.`,
  open: 'Abrir en otra pantalla',
  copied: 'Enlace copiado.',
};
export const DE15 =
  'Lo que registres aquí cambia los resultados de la jornada. Para verlos sin cambios, abre un turno nuevo.';

// ---------------------------------------------------------------- Ended turn and record limit

export const TE1 = (ended: LocalDateTime) =>
  weigh(
    `El turno terminó a las ${clockTime(ended)}.`,
    ` Extiéndelo hasta las ${dayHourLabel(addMinutes(ended, EXTENSION_MIN))} para pedir box, llamar y registrar lo que pasa ahora: nadie pierde su lugar, su espera ni su box. Si ocurrió antes, usa Registrar con hora.`,
  );
export const TE8 = (hour: string) =>
  `La hora debe ser anterior a las ${hour}, cuando terminó el turno. Para registrar algo posterior, extiéndelo.`;
export const TE17 = (end: LocalDateTime) => `Termina ${clockTime(end)}`;
export const TE17_SHORT = (end: LocalDateTime) => `Fin ${clockTime(end)}`;
export const TE17_NAME = (end: LocalDateTime) =>
  `El turno termina a las ${clockTime(end)}. Abrir Este turno`;
export const TE18 = (end: LocalDateTime, now: LocalDateTime) =>
  `El turno termina a las ${hourLabel(end, now)}. Extiéndelo antes para que la hora, las esperas y los avisos no se detengan.`;
export const TE19 = (end: LocalDateTime) =>
  `Hasta las ${dayHourLabel(addMinutes(end, EXTENSION_MIN))}. No cambia la cola, las esperas, los avisos ni las solicitudes de box.`;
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
export const TE29 = (left: number) =>
  many(
    left,
    'Sigue registrando aquí a quien llegue: este turno puede guardar 1 llegada más. Después, regístralas en un turno nuevo; quienes ya están siguen en este.',
    'Sigue registrando aquí a quienes lleguen: este turno puede guardar unas {n} llegadas más. Después, regístralas en un turno nuevo; quienes ya están siguen en este.',
  );
export const EXTEND_NAME = (end: LocalDateTime) =>
  `${BD.extend}, hasta las ${dayHourLabel(addMinutes(end, EXTENSION_MIN))}`;

// ---------------------------------------------------------------- Frame

export const UI1 = {
  more: 'Más',
  staff: 'Abrir pantalla del personal',
  waiting: 'Abrir pantalla de la sala de espera',
};
export const UI2 = {
  sistema: 'Tema: sistema',
  claro: 'Tema: claro',
  oscuro: 'Tema: oscuro',
} as const;
export const UI3 = { queue: 'Ir a la cola', other: 'Ir al contenido' };
export const UI4 = { retry: 'Reintentar', name: 'Reintentar la conexión' };
