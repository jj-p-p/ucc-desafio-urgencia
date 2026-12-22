import type { Timers } from '../../src/beds/types.ts';

interface Task {
  readonly at: number;
  readonly order: number;
  readonly run: () => void;
}

/** Deja correr las promesas ya resueltas, incluidas las encadenadas. */
function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** Reloj de proceso manual: el tiempo solo pasa con `advance`. */
export class FakeTimers implements Timers {
  #now = 0;
  #order = 0;
  #tasks = new Set<Task>();

  now(): number {
    return this.#now;
  }

  after(ms: number, run: () => void): () => void {
    const task: Task = { at: this.#now + Math.max(0, ms), order: this.#order++, run };
    this.#tasks.add(task);
    return () => {
      this.#tasks.delete(task);
    };
  }

  get pending(): number {
    return this.#tasks.size;
  }

  /** Avanza ejecutando en orden lo que venza, también lo que se programe en el camino. */
  async advance(ms: number): Promise<void> {
    const target = this.#now + ms;
    await settle();
    for (let task = this.#next(target); task; task = this.#next(target)) {
      this.#tasks.delete(task);
      this.#now = task.at;
      task.run();
      await settle();
    }
    this.#now = target;
  }

  #next(limit: number): Task | undefined {
    let first: Task | undefined;
    for (const task of this.#tasks) {
      if (task.at > limit) continue;
      if (!first || task.at < first.at || (task.at === first.at && task.order < first.order)) {
        first = task;
      }
    }
    return first;
  }
}
