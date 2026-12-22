import type { BoxView } from '../contract.ts';
import type { AssignmentState } from '../domain/types.ts';
import { missingStepsByBox } from './missing-steps.ts';
import type { BoxUse } from './ports.ts';
import type { TurnState } from './turn-state.ts';
import { currentlyIn } from './visits.ts';

/** Los que se muestran siempre. Es una lista de nombres, no de cupos: nadie sabe si están libres. */
export const LISTED_BOXES: readonly string[] = Array.from(
  { length: 8 },
  (_, index) => `BOX-${index + 1}`,
);

const byName = new Intl.Collator('es', { numeric: true });

/** Lo que el sistema de camas tiene que saber para no dar un box en uso habiendo otro. */
export function boxUseOf(state: TurnState): BoxUse {
  const requests = [...state.assignments.values()];
  return {
    occupied: currentlyIn(state, 'in_care').flatMap(({ careStart }) => careStart?.box ?? []),
    // La persona pasó, a ese box o a otro, o alguien informó que quedó libre. Si se anula su paso, la
    // solicitud vuelve a estar abierta y su box cuenta otra vez.
    released: requests
      .filter(({ state: { status } }) => RELEASED.has(status))
      .map(({ key }) => key),
  };
}

const RELEASED: ReadonlySet<string> = new Set([
  'superseded',
  'orphaned',
  'closed',
] satisfies AssignmentState['status'][]);

/** Qué figura en cada box, según los eventos y las respuestas del sistema de camas. */
export function boxViews(state: TurnState): BoxView[] {
  const views = new Map<string, BoxView>();
  /** El mismo box, aunque cambien las mayúsculas. Conserva el primer nombre visto. */
  const viewOf = (box: string): BoxView => {
    const key = box.toUpperCase();
    const known = views.get(key);
    if (known) return known;
    const view = { box, en_atencion: [], asignado_a: [], sin_uso: [], paso_por_registrar: null };
    views.set(key, view);
    return view;
  };

  LISTED_BOXES.forEach(viewOf);
  for (const { patientId, careStart } of currentlyIn(state, 'in_care')) {
    if (careStart) viewOf(careStart.box).en_atencion.push(patientId);
  }
  for (const { key, patientId, state: request } of state.assignments.values()) {
    if (request.status === 'assigned') viewOf(request.box).asignado_a.push(patientId);
    if (request.status === 'orphaned') {
      viewOf(request.box).sin_uso.push({ paciente_id: patientId, clave: key });
    }
  }
  for (const { box, paso } of missingStepsByBox(state).values()) {
    viewOf(box).paso_por_registrar = paso;
  }
  return [...views.values()].sort((a, b) => byName.compare(a.box, b.box));
}
