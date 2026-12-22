import type { BedTransport, TransportReply } from './types.ts';

async function read(response: Response): Promise<TransportReply> {
  // El cuerpo se lee aparte: si se corta a medias es una falla de red, no una respuesta inválida.
  const text = await response.text();
  try {
    return { status: response.status, body: JSON.parse(text) };
  } catch {
    return { status: response.status, body: null };
  }
}

/** `baseUrl` va sin barra final. */
export function createHttpTransport(baseUrl: string): BedTransport {
  return {
    async assign(request, signal) {
      const response = await fetch(`${baseUrl}/asignar`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ paciente_id: request.patientId, clave: request.key }),
        // Seguir una redirección podría repetir la solicitud en otro sistema.
        redirect: 'manual',
        signal,
      });
      return read(response);
    },
    async list(signal) {
      return read(await fetch(`${baseUrl}/estado`, { redirect: 'manual', signal }));
    },
  };
}
