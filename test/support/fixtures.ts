import { readFileSync } from 'node:fs';
import type { IncomingEvent, LocalDateTime, QueueRow } from '../../src/contract.ts';

const directory = new URL('../fixtures/', import.meta.url);

export function readFixture(name: string): string {
  return readFileSync(new URL(name, directory), 'utf8');
}

/** Líneas de la jornada oficial en el orden del archivo, con sus repetidos. */
export function officialEvents(): IncomingEvent[] {
  return readFixture('eventos.jsonl')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as IncomingEvent);
}

type ExpectedRow = Pick<QueueRow, 'paciente_id' | 'categoria_efectiva' | 'escalada'>;

export interface AcceptanceExamples {
  criterios_1_y_2: {
    corte: LocalDateTime;
    cola_esperada: Array<ExpectedRow & Pick<QueueRow, 'motivo'>>;
  };
  dia_completo: {
    corte: LocalDateTime;
    eventos_hasta_el_corte: number;
    duplicados_ignorados: number;
    rechazados: string[];
    cola_esperada: ExpectedRow[];
    alertas_saturacion_a_lo_largo_del_dia: LocalDateTime[];
  };
}

export function acceptanceExamples(): AcceptanceExamples {
  return JSON.parse(readFixture('ejemplos_aceptacion.json')) as AcceptanceExamples;
}

export function officialTargets(): Record<string, number> {
  const file = JSON.parse(readFixture('tiempos_objetivo.json')) as {
    objetivo: Record<string, number>;
  };
  return file.objetivo;
}
