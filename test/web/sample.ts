import type {
  AlertView,
  AssignmentView,
  Board,
  BoxView,
  CareRow,
  EventReceipt,
  MetricsResponse,
  PatientResponse,
  QueueRow,
  RecentEvent,
  UnresolvedRow,
  UntriagedRow,
} from '../../src/contract.ts';

/** Piezas válidas del contrato para armar tableros; cada prueba cambia solo lo que le importa. */

export function assignment(part: Partial<AssignmentView> = {}): AssignmentView {
  return {
    clave: '2026-12-16:PAC-204:EV-0004',
    paciente_id: 'PAC-204',
    estado: 'solicitando',
    box: null,
    rondas: 1,
    intento_actual: null,
    intentos_totales: 1,
    ultimo_resultado: null,
    solicitada_en: '2026-12-16T07:00',
    pendiente_desde: null,
    ...part,
  };
}

export function queueRow(part: Partial<QueueRow> = {}): QueueRow {
  return {
    paciente_id: 'PAC-204',
    categoria_efectiva: 2,
    escalada: false,
    motivo: null,
    posicion: 1,
    categoria_triage: 2,
    hora_triage: '2026-12-16T06:24',
    espera_min: 41,
    objetivo_min: 10,
    excedido_min: 31,
    asignacion: null,
    visita: 'EV-0004:0',
    evento_anulable: null,
    llamado: null,
    triage_corregido: null,
    paso_por_registrar: null,
    ...part,
  };
}

export function untriagedRow(part: Partial<UntriagedRow> = {}): UntriagedRow {
  return {
    paciente_id: 'PAC-300',
    hora_llegada: '2026-12-16T06:58',
    espera_min: 7,
    visita: 'EV-0300:0',
    evento_anulable: null,
    ...part,
  };
}

export function unresolvedRow(part: Partial<UnresolvedRow> = {}): UnresolvedRow {
  return {
    paciente_id: 'PAC-301',
    causa: 'falta_llegada',
    categoria: 2,
    desde: '2026-12-16T06:40',
    eventos: ['EV-0301'],
    mensaje: 'PAC-301 tiene un triage C2 sin su llegada.',
    visita: null,
    hora_categoria: '2026-12-16T06:40',
    origen: 'sistema',
    ...part,
  };
}

export function careRow(part: Partial<CareRow> = {}): CareRow {
  return {
    paciente_id: 'PAC-203',
    visita: 'EV-0203:1',
    evento_anulable: null,
    box: 'BOX-1',
    categoria_triage: 3,
    desde: '2026-12-16T06:30',
    minutos: 35,
    salida: 'en_plazo',
    confirmada_a_las: null,
    ...part,
  };
}

/** BOX-1 a BOX-8, con lo que se indique en algunos. */
export function boxes(parts: Record<string, Partial<BoxView>> = {}): BoxView[] {
  return [1, 2, 3, 4, 5, 6, 7, 8].map((number) => ({
    box: `BOX-${number}`,
    en_atencion: [],
    asignado_a: [],
    sin_uso: [],
    paso_por_registrar: null,
    ...parts[`BOX-${number}`],
  }));
}

export function alert(part: Partial<AlertView> = {}): AlertView {
  return {
    alerta_id: 'a1',
    tipo: 'tiempo_excedido',
    nivel: 2,
    hora: '2026-12-16T07:00',
    paciente_id: 'PAC-204',
    mensaje: 'PAC-204 superó su objetivo.',
    vigente: true,
    ...part,
  };
}

export function receipt(part: Partial<EventReceipt> = {}): EventReceipt {
  return {
    event_id: 'EV-1',
    resultado: 'aceptado',
    atrasado: false,
    conflicto: false,
    codigo_rechazo: null,
    motivo: null,
    reconsiderados: [],
    invalidados: [],
    ...part,
  };
}

export function recentEvent(part: Partial<RecentEvent> = {}): RecentEvent {
  return {
    ...receipt(),
    evento: {
      event_id: 'EV-1',
      paciente_id: 'PAC-204',
      tipo: 'llegada',
      fecha_hora: '2026-12-16T06:11',
    },
    vigente: { aceptado: true, codigo_rechazo: null, motivo: null, anulado: false },
    origen: 'sistema',
    ...part,
  };
}

export function board(part: Partial<Board> = {}): Board {
  return {
    arranque: 'arranque-1',
    version: 1,
    turno: {
      turno_id: 'turno-1',
      datos: 'oficial',
      creado_en: '2026-12-22T14:00:00.000Z',
      expira_en: null,
      decide: null,
      codigo_llamados: 'llamados-1',
      registros: { estado: 'con_lugar', quedan: 200 },
    },
    reloj: {
      hora: '2026-12-16T07:05',
      estado: 'en_pausa',
      velocidad: 5,
      inicio: '2026-12-16T06:00',
      fin: '2026-12-17T06:00',
      eventos_por_reproducir: 300,
      ultimo_evento_guion: '2026-12-16T18:37',
      aviso: null,
      salto: null,
    },
    resumen: {
      esperando: 0,
      sin_triage: 0,
      por_aclarar: 0,
      en_atencion: 0,
      salidas_por_confirmar: { total: 0, atrasadas: 0 },
      excedidos: 0,
      pendientes_de_box: 0,
      por_categoria: ([1, 2, 3, 4, 5] as const).map((categoria) => ({
        categoria,
        esperando: 0,
        excedidos: 0,
      })),
      por_triage: ([1, 2, 3, 4, 5] as const).map((categoria) => ({
        categoria,
        objetivo_min: { 1: 0, 2: 10, 3: 60, 4: 120, 5: 240 }[categoria],
        esperando: 0,
        excedidos: 0,
        mas_excedida: null,
        proxima_a_exceder: null,
      })),
      saturacion: { esperando_c3: 0, umbral: 5, sobre_umbral: false },
    },
    siguiente_sin_box: null,
    cola: [],
    esperando_triage: [],
    por_aclarar: [],
    en_atencion: [],
    boxes: boxes(),
    alertas: [],
    sistema_camas: {
      estado: 'disponible',
      fallas_seguidas: 0,
      ultimo_exito_en: null,
      ultimo_box_a_las: null,
      desde: null,
    },
    simulador: { semilla: 7, caido: false, escala_de_tiempo: 1 },
    eventos_recientes: [],
    ...part,
  };
}

export function patient(part: Partial<PatientResponse> = {}): PatientResponse {
  return {
    paciente_id: 'PAC-204',
    episodios: [
      {
        episodio: 1,
        etapa: 'en_cola',
        hora_llegada: '2026-12-16T06:11',
        hora_triage: '2026-12-16T06:24',
        categoria_triage: 2,
        categoria_efectiva: 2,
        hora_escalamiento: null,
        hora_atencion: null,
        box: null,
        hora_cierre: null,
        visita: 'EV-0004:0',
      },
    ],
    asignaciones: [],
    historial: [],
    evento_anulable: null,
    ...part,
  };
}

export function metrics(): MetricsResponse {
  return {
    hora: '2026-12-16T12:00',
    eventos: {
      recibidos: 166,
      aceptados: 157,
      duplicados: 5,
      rechazados: 4,
      atrasados: 0,
      en_conflicto: 0,
      anulados: 0,
    },
    esperas: ([1, 2, 3, 4, 5] as const).map((categoria) => ({
      categoria,
      esperando: 0,
      excedidos_esperando: 0,
      atendidos: categoria === 1 ? 0 : 8,
      atendidos_fuera_de_objetivo: categoria === 1 ? 0 : 3,
      espera_mediana_min: categoria === 1 ? null : 42,
      espera_p90_min: categoria === 1 ? null : 97,
    })),
    escalamientos: 9,
    alertas_saturacion: 4,
    camas: {
      solicitudes: 6,
      intentos: 15,
      reintentos: 8,
      intentos_por_resultado: {
        asignado: 5,
        no_disponible: 4,
        tiempo_agotado: 6,
        error_de_red: 0,
        respuesta_invalida: 0,
        rechazado: 0,
        interrumpido: 0,
      },
      rondas: 7,
      rondas_agotadas: 2,
      pendientes: 1,
      pendiente_mas_antiguo_min: 13,
      boxes_sin_uso: 0,
      hasta_box_ms: { mediana: 2_350, p95: null },
    },
  };
}
