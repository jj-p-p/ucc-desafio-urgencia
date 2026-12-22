import { request } from 'node:http';
import { text } from 'node:stream/consumers';
import type { BedTransport, TransportReply } from './types.ts';

function parse(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

/**
 * Con `node:http` y no con `fetch`, que repite por su cuenta una solicitud respondida con 421 y
 * deja conexiones abiertas: los intentos los cuenta solo el conector. Tampoco sigue redirecciones.
 */
export function requestJson(
  method: string,
  url: string,
  signal: AbortSignal,
  body?: string,
): Promise<TransportReply> {
  return new Promise((resolve, reject) => {
    const headers = body === undefined ? {} : { 'content-type': 'application/json' };
    const outgoing = request(url, { method, headers, signal, agent: false }, (response) => {
      // Si el cuerpo se corta a medias es una falla de red, no una respuesta inválida.
      text(response).then(
        (received) => resolve({ status: response.statusCode ?? 0, body: parse(received) }),
        reject,
      );
    });
    outgoing.on('error', reject);
    // Node no avisa de otra forma que la respuesta fue un 101: la promesa quedaría sin terminar.
    outgoing.on('upgrade', (_response, socket) => {
      socket.destroy();
      reject(new Error('El servidor cambió de protocolo.'));
    });
    outgoing.end(body);
  });
}

/** `baseUrl` va sin barra final. */
export function createHttpTransport(baseUrl: string): BedTransport {
  return {
    assign: ({ patientId, key }, signal) =>
      requestJson(
        'POST',
        `${baseUrl}/asignar`,
        signal,
        JSON.stringify({ paciente_id: patientId, clave: key }),
      ),
    list: (signal) => requestJson('GET', `${baseUrl}/estado`, signal),
  };
}
