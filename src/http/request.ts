import type { IncomingMessage } from 'node:http';
import { isIPv6 } from 'node:net';
import { ApplicationError } from '../application/errors.ts';

export interface BodyFormat {
  readonly contentType: string;
  readonly maxBytes: number;
  /** Si falta, dice cuánto se admite. */
  readonly tooBigText?: string;
  parse(text: string): unknown;
}

/** Decodifica cada segmento una sola vez, después de separar: un `%2F` no crea otro segmento. */
export function splitUrl(url: string): { segments: string[]; query: URLSearchParams } {
  const [path = '', ...query] = url.split('?');
  try {
    return {
      segments: path
        .split('/')
        .slice(1)
        .map((segment) => decodeURIComponent(segment)),
      query: new URLSearchParams(query.join('?')),
    };
  } catch {
    throw new ApplicationError('solicitud_invalida', 'La dirección está mal codificada.');
  }
}

export function originOf(request: IncomingMessage, trustProxy: boolean): string {
  const forwarded = trustProxy ? String(request.headers['x-forwarded-for'] ?? '') : '';
  // El intermediario agrega su dato al final; lo anterior lo pudo escribir el cliente.
  const address = forwarded.split(',').at(-1)?.trim() || request.socket.remoteAddress || '';
  return isIPv6(address) ? networkOf(address) : address;
}

/**
 * Bloque /64 de una dirección IPv6. Es lo mínimo que recibe una conexión, y quien lo tiene puede
 * usar cualquiera de sus direcciones: por separado, cada una tendría sus propios topes.
 */
function networkOf(address: string): string {
  // `URL` escribe de una sola forma la misma dirección, pero no admite la interfaz: `fe80::1%eth0`.
  const { hostname } = new URL(`http://[${address.split('%')[0]}]`);
  const [start = [], end = []] = hostname
    .slice(1, -1)
    .split('::')
    .map((side) => (side === '' ? [] : side.split(':')));
  const omitted = Array<string>(8 - start.length - end.length).fill('0');
  const groups = [...start, ...omitted, ...end];
  // `::ffff:a.b.c.d` es una dirección IPv4 que llegó a un servicio abierto en `::`.
  if (groups.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
    return groups
      .slice(6)
      .flatMap((group) => [Number.parseInt(group, 16) >> 8, Number.parseInt(group, 16) & 255])
      .join('.');
  }
  return `${groups.slice(0, 4).join(':')}::/64`;
}

export async function readBody(request: IncomingMessage, format: BodyFormat): Promise<unknown> {
  const contentType = request.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
  if (contentType !== format.contentType) {
    throw new ApplicationError('tipo_de_contenido', `El cuerpo debe ser ${format.contentType}.`);
  }
  const bytes = await readBytes(request, format);
  // A diferencia de `toString`, quita la marca que algunos programas ponen al inicio del archivo.
  return format.parse(new TextDecoder().decode(bytes));
}

/** Si el cliente corta antes de terminar, nunca se resuelve: no hay a quién responder. */
function readBytes(
  request: IncomingMessage,
  { maxBytes, tooBigText }: BodyFormat,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    // Lo que pasa del tope se sigue leyendo sin guardarlo: cortar la conexión mientras el cliente
    // envía le impediría ver la respuesta. El plazo de la solicitud limita cuánto puede durar.
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size <= maxBytes) chunks.push(chunk);
      else {
        reject(
          new ApplicationError(
            'cuerpo_demasiado_grande',
            tooBigText ?? `El cuerpo puede tener hasta ${maxBytes / 1_024} KiB.`,
          ),
        );
      }
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
  });
}
