import { factsAt } from './facts.ts';
import { annul, currentEpisode, empty, episodeOf, ingest, project } from './projection.ts';
import { queueAt } from './queue.ts';
import type { Engine } from './types.ts';
import { unresolved } from './unresolved.ts';
import { escalationOf } from './waiting.ts';

export const engine: Engine = {
  empty,
  project,
  annul,
  ingest,
  queueAt,
  factsAt,
  unresolved,
  currentEpisode,
  episodeOf,
  escalationOf,
};
