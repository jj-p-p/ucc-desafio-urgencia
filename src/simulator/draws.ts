import { createHash } from 'node:crypto';
import type { Draw } from './types.ts';

const MAX_LATENCY_MS = 6_000;
const FAILURE_RATE = 1 / 5;
const UINT32_RANGE = 2 ** 32;

/**
 * Un resumen criptográfico en vez de un generador con estado: así la suerte de una clave no cambia
 * según qué otras solicitudes lleguen antes o en paralelo.
 */
export function drawAttempt(seed: number, key: string, attempt: number): Draw {
  const digest = createHash('sha256')
    .update(JSON.stringify([seed, key, attempt]))
    .digest();
  return {
    latencyMs: (digest.readUInt32BE(0) / UINT32_RANGE) * MAX_LATENCY_MS,
    fails: digest.readUInt32BE(4) / UINT32_RANGE < FAILURE_RATE,
  };
}
