import fc from 'fast-check';
import { expect, onTestFinished, test } from 'vitest';
import { createBedConnector } from '../../src/beds/connector.ts';
import type { BedTransport } from '../../src/beds/types.ts';
import { receiveAssign } from '../../src/simulator/server.ts';
import { openSimulatorStore, type SimulatorStore } from '../../src/simulator/store.ts';
import { FakeTimers } from '../support/fake-timers.ts';

/** Las decisiones del simulador real, con sus demoras en el reloj de la prueba y sin red. */
function directTransport(
  store: SimulatorStore,
  space: { id: string; seed: number; down: boolean },
  timers: FakeTimers,
) {
  const reservedBoxes = new Map<string, Set<string>>();
  const counts = { calls: 0 };
  const transport: BedTransport = {
    assign(request, signal) {
      counts.calls++;
      const { reply, latencyMs } = receiveAssign(store, space, request);
      if ('box' in reply.body) {
        const boxes = reservedBoxes.get(request.patientId) ?? new Set();
        reservedBoxes.set(request.patientId, boxes.add(reply.body.box));
      }
      return new Promise((resolve, reject) => {
        const cancel = timers.after(latencyMs, () => resolve(reply));
        signal.addEventListener('abort', () => {
          cancel();
          reject(signal.reason);
        });
      });
    },
    list: () => Promise.reject(new Error('No se usa.')),
  };
  return { transport, reservedBoxes, counts };
}

const observer = { attemptStarted: () => {}, attemptFinished: () => {} };

test('nadie recibe dos boxes, con cualquier semilla, respuestas perdidas, caídas y rondas a la vez', async () => {
  const store = openSimulatorStore(':memory:');
  onTestFinished(() => store.close());
  let runs = 0;
  const seen = { lost: 0, assigned: 0, exhausted: 0 };

  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 0 }),
      fc.array(
        fc.record({ down: fc.boolean(), patients: fc.array(fc.integer({ min: 1, max: 3 })) }),
        { maxLength: 6 },
      ),
      async (seed, phases) => {
        const space = { id: `caso-${runs++}`, seed, down: false };
        store.createSpace(space.id, seed);
        const timers = new FakeTimers();
        const { transport, reservedBoxes, counts } = directTransport(store, space, timers);
        const connector = createBedConnector({
          transport,
          timers,
          random: () => 0.5,
          timeScale: 1,
        });

        for (const { down, patients } of phases) {
          space.down = down;
          counts.calls = 0;
          const rounds = patients.map(async (number) => {
            const patientId = `PAC-${number}`;
            const request = { patientId, key: `2026-12-16:${patientId}:EV-1` };
            const outcome = await connector.requestBox(
              request,
              observer,
              new AbortController().signal,
            );
            return { patientId, outcome };
          });
          await timers.advance(11_000);

          for (const { patientId, outcome } of await Promise.all(rounds)) {
            const boxes = [...(reservedBoxes.get(patientId) ?? [])];
            if (outcome.kind === 'assigned') {
              seen.assigned++;
              expect(boxes).toEqual([outcome.box]);
            } else {
              expect(outcome).toEqual({ kind: 'exhausted' });
              seen.exhausted++;
              if (boxes.length > 0) seen.lost++;
            }
          }
          expect(counts.calls).toBeLessThanOrEqual(patients.length * 3);
        }

        const listed = store.assignments(space.id);
        expect(new Set(listed.map((row) => row.paciente_id)).size).toBe(listed.length);
        for (const row of listed) {
          expect([...(reservedBoxes.get(row.paciente_id) ?? [])]).toEqual([row.box]);
        }
      },
    ),
    { numRuns: 200 },
  );

  // Si el azar no provocara respuestas perdidas, la prueba no diría nada.
  expect(Math.min(seen.lost, seen.assigned, seen.exhausted)).toBeGreaterThan(20);
}, 30_000);
