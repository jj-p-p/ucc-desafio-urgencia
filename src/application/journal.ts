import type { PatientStage } from '../contract.ts';
import { engine } from '../domain/engine.ts';
import { RULES } from '../domain/rules.ts';
import type { Fact, Stage } from '../domain/types.ts';
import type { NewEntry, TurnDraft } from './draft.ts';
import { overdueText, rejectionText, transitionText } from './texts.ts';

export const STAGE_NAME: Readonly<Record<Stage, PatientStage>> = {
  arrived: 'esperando_triage',
  waiting: 'en_cola',
  in_care: 'en_atencion',
  discharged: 'alta',
  hospitalized: 'hospitalizacion',
};

/**
 * Compara los hechos de la proyección con los ya registrados: agrega los nuevos y corrige los que
 * dejaron de valer.
 */
export function recordFacts(draft: TurnDraft): void {
  const { projection, activeFacts } = draft.state;
  const facts = engine.factsAt(projection, draft.clock);
  const current = new Set(facts.map(({ key }) => key));
  const expired = [...activeFacts].filter(([key]) => !current.has(key));
  const added = facts.filter(({ key }) => !activeFacts.has(key));
  if (expired.length === 0 && added.length === 0) return;

  const next = new Map(activeFacts);
  for (const [key, sequence] of expired) {
    const { patientId, detail } = draft.entry(sequence);
    draft.log({
      type: 'correccion',
      patientId,
      detail: `Queda sin efecto: ${detail}`,
      factKey: key,
      corrects: sequence,
    });
    next.delete(key);
  }
  for (const fact of added) {
    next.set(fact.key, draft.log({ at: fact.at, factKey: fact.key, ...describe(draft, fact) }));
  }
  draft.update({ activeFacts: next });
}

function describe(draft: TurnDraft, fact: Fact): NewEntry {
  switch (fact.type) {
    case 'transition': {
      const event = draft.state.projection.events.find(({ id }) => id === fact.eventId);
      return {
        type: 'cambio_de_estado',
        patientId: fact.patientId,
        from: fact.from && STAGE_NAME[fact.from],
        to: STAGE_NAME[fact.to],
        detail: event ? transitionText(event) : fact.eventId,
      };
    }
    case 'rejection':
      return {
        type: 'evento_rechazado',
        patientId: fact.patientId,
        detail: `${fact.eventId}: ${rejectionText(fact.reason, fact.patientId)}`,
      };
    case 'overdue':
      return {
        type: 'tiempo_excedido',
        patientId: fact.patientId,
        detail: overdueText(fact.patientId, fact.category, fact.target),
      };
    case 'escalation':
      return {
        type: 'escalamiento',
        patientId: fact.patientId,
        from: `C${fact.from}`,
        to: `C${fact.to}`,
        detail: `${fact.patientId} ${fact.reason}`,
      };
    case 'saturation': {
      const { category, threshold } = RULES.saturation;
      return {
        type: noticedRecently(draft) ? 'saturacion_sin_aviso' : 'saturacion',
        detail: `${fact.waiting} personas en C${category} esperando. El umbral es ${threshold}.`,
      };
    }
  }
}

/** Un evento atrasado puede cambiar la hora calculada, pero quien ya recibió el aviso no lo olvida. */
function noticedRecently({ state, clock }: TurnDraft): boolean {
  const last = state.notices.findLast(({ type }) => type === 'saturacion');
  return last !== undefined && clock - last.turnClock < RULES.saturation.cooldown;
}
