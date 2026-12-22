import { factsAt } from './facts.ts';
import {
  annul,
  currentEpisode,
  empty,
  episodeOf,
  extendTo,
  ingest,
  project,
} from './projection.ts';
import { queueAt } from './queue.ts';
import type { Engine } from './types.ts';
import { unresolved } from './unresolved.ts';
import { escalationOf } from './waiting.ts';

export const engine: Engine = {
  empty,
  project,
  annul,
  extendTo,
  ingest,
  queueAt,
  factsAt,
  unresolved,
  currentEpisode,
  episodeOf,
  escalationOf,
};
