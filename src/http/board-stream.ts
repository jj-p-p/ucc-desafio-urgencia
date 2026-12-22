import type { ServerResponse } from 'node:http';
import { ApplicationError, TOO_MANY_SCREENS_TEXT } from '../application/errors.ts';
import { LIMITS } from '../application/limits.ts';
import type { Application, ApplicationDependencies } from '../application/ports.ts';
import { type Board, STREAM_BOARD_EVENT, STREAM_END_EVENT } from '../contract.ts';

export type BoardStreams = ReturnType<typeof createBoardStreams>;

function frame(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export function createBoardStreams(
  application: Application,
  timers: ApplicationDependencies['timers'],
) {
  const streams = new Set<ServerResponse>();

  /**
   * Envía el tablero del turno en `response` hasta que alguno de los dos termine. Guarda solo el
   * último: si llegan varios mientras no se puede enviar, los intermedios se saltan.
   */
  function open(turnId: string, response: ServerResponse): void {
    if (streams.size >= LIMITS.maxStreams) {
      throw new ApplicationError('sin_capacidad', TOO_MANY_SCREENS_TEXT);
    }

    let started = false;
    let latest: Board | null = null;
    let unsent = false;
    /** Pasó poco tiempo desde el envío anterior. */
    let resting = false;
    /** El cliente todavía no recibe todo lo enviado. */
    let blocked = false;
    let cancelRest = () => {};
    let cancelHeartbeat = () => {};

    function sendIfReady(): void {
      if (started && unsent && !resting && !blocked) sendLatest();
    }

    function sendLatest(): void {
      unsent = false;
      resting = true;
      blocked = !response.write(frame(STREAM_BOARD_EVENT, latest));
      cancelRest = timers.after(LIMITS.boardIntervalMs, () => {
        resting = false;
        sendIfReady();
      });
      cancelHeartbeat();
      cancelHeartbeat = timers.after(LIMITS.streamHeartbeatMs, heartbeat);
    }

    /**
     * Sin cambios, repite el tablero. Un comentario mantendría la conexión, pero el navegador no lo
     * muestra a la página, que daría el stream por perdido.
     */
    function heartbeat(): void {
      // No leyó nada en todo este tiempo: ocupa un cupo sin mostrar datos.
      if (blocked || response.writableEnded) response.destroy();
      else sendLatest();
    }

    // Lanza si el turno no existe o no admite otra pantalla; por eso va antes que las cabeceras.
    const leave = application.subscribe(turnId, {
      board(board) {
        latest = board;
        unsent = true;
        sendIfReady();
      },
      ended() {
        unsent = false;
        response.end(frame(STREAM_END_EVENT, {}));
      },
    });

    streams.add(response);
    response.on('close', () => {
      streams.delete(response);
      cancelRest();
      cancelHeartbeat();
      leave();
    });
    response.on('drain', () => {
      blocked = false;
      sendIfReady();
    });
    response.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      // Un intermediario que junte la respuesta antes de pasarla atrasaría cada tablero.
      'x-accel-buffering': 'no',
    });
    started = true;
    sendIfReady();
  }

  return {
    open,
    /** Corta sin avisar el fin del turno: la pantalla debe reconectarse cuando vuelva el servicio. */
    closeAll(): void {
      for (const response of streams) response.destroy();
    },
  };
}
