export interface ServiceConfig {
  readonly host: string;
  /** 0 elige un puerto libre. */
  readonly port: number;
  /** Archivo del diario, o `:memory:`. */
  readonly database: string;
  /** Dónde responde el sistema de camas, sin barra final. Es otro proceso. */
  readonly bedSystemUrl: string;
  /** Multiplica demoras, límites y pausas del sistema de camas: 0.1 es diez veces más rápido. */
  readonly bedTimeScale: number;
  readonly trustProxy: boolean;
  /** Jornada de ejemplo, en JSON Lines. */
  readonly eventsFile: string;
}

/** Lanza con un mensaje para quien opera si algún valor no sirve. */
export function readConfig(
  environment: Readonly<Record<string, string | undefined>>,
): ServiceConfig {
  // Una variable vacía vale como no definida: así quedan las que se dejan en blanco en un `.env`.
  const text = (name: string, fallback: string) => environment[name]?.trim() || fallback;

  function number(
    name: string,
    fallback: string,
    isValid: (value: number) => boolean,
    rule: string,
  ) {
    const value = Number(text(name, fallback));
    if (!isValid(value)) throw new Error(`${name} debe ser ${rule}.`);
    return value;
  }

  const bedSystemUrl = text('URGENCIA_BED_URL', 'http://127.0.0.1:8090').replace(/\/+$/, '');
  if (!/^https?:$/.test(URL.parse(bedSystemUrl)?.protocol ?? '')) {
    throw new Error('URGENCIA_BED_URL debe ser una dirección http, como http://127.0.0.1:8090.');
  }
  return {
    host: text('URGENCIA_HOST', '127.0.0.1'),
    port: number(
      'URGENCIA_PORT',
      '8080',
      (value) => Number.isInteger(value) && value >= 0 && value <= 65_535,
      'un puerto entre 0 y 65535',
    ),
    database: text('URGENCIA_DB', 'data/urgencia.sqlite'),
    bedSystemUrl,
    bedTimeScale: number(
      'URGENCIA_BED_TIME_SCALE',
      '1',
      // Con 0 ninguna solicitud alcanzaría a responder dentro de su límite.
      (value) => value > 0 && value <= 10,
      'un número mayor que 0 y hasta 10',
    ),
    trustProxy:
      number('URGENCIA_TRUST_PROXY', '0', (value) => value === 0 || value === 1, '0 o 1') === 1,
    eventsFile: text('URGENCIA_EVENTS_FILE', 'test/fixtures/eventos.jsonl'),
  };
}
