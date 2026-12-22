import {
  API_PREFIX,
  type Board,
  STREAM_BOARD_EVENT,
  STREAM_END_EVENT,
} from '../../src/contract.ts';

/**
 * Una pantalla conectada al stream. Como el tablero web, ante cualquier corte vuelve a conectarse
 * a la misma dirección, hasta que el servicio le diga que el turno terminó.
 */
export function openScreen(url: string, turnId: string) {
  const address = `${url}${API_PREFIX}/turnos/${turnId}/stream`;
  const closing = new AbortController();
  let board: Board | undefined;
  let state: 'conectada' | 'sin_conexion' | 'terminada' = 'sin_conexion';

  function deliver(frame: string): void {
    const event = /^event: (.*)$/m.exec(frame)?.[1];
    if (event === STREAM_END_EVENT) state = 'terminada';
    if (event !== STREAM_BOARD_EVENT) return;
    board = JSON.parse(/^data: (.*)$/m.exec(frame)?.[1] ?? '') as Board;
    state = 'conectada';
  }

  async function read(): Promise<void> {
    const response = await fetch(address, { signal: closing.signal });
    if (!response.ok || !response.body) return;
    let pending = '';
    for await (const text of response.body.pipeThrough(new TextDecoderStream())) {
      const frames = (pending + text).split('\n\n');
      pending = frames.pop() ?? '';
      frames.forEach(deliver);
    }
  }

  async function stayConnected(): Promise<void> {
    while (state !== 'terminada' && !closing.signal.aborted) {
      // Un corte llega como error o como fin; en ambos casos se vuelve a intentar.
      await read().catch(() => {});
      if (state === 'conectada') state = 'sin_conexion';
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  void stayConnected();

  return {
    /** Lo que muestra, aunque ya no esté conectada. */
    board: () => board,
    state: () => state,
    close: () => closing.abort(),
  };
}
