import { houses, type HouseId } from '../plan.ts';
import wasmUrl from '../../thermal/target/wasm32-unknown-unknown/release/dayhouse_thermal.wasm?url';
import { createSolver, type AirCell, type AirField, type Snapshot, type Solver } from './solver.ts';
import { runIntervals, stepsPerDay, type Change } from './timeline.ts';

export interface Request {
  id: number;
  weatherId: number;
  houseId: HouseId;
  step: number;
  rewind: boolean;
  changes?: readonly Change[];
}

// The immutable grid travels with the first complete result only.
type Measurements = Omit<Snapshot, 'field'> & { field: Omit<AirField, 'cells'> };
export type Reply =
  | { id: number; snapshot: Measurements | null; cells?: readonly AirCell[] }
  | { id: number; error: string };

let solver: Solver | undefined;
let sentCells = false;
let changes: readonly Change[] = [];

async function load(weatherId: number, houseId: HouseId) {
  const response = await fetch(wasmUrl);
  if (!response.ok) throw new Error(`Thermal model request failed (${response.status})`);
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
  return createSolver(instance, weatherId, houseId);
}

// A scrub preview may still contain later events. Validate ordering and both
// endpoints before touching the house, including entries outside this batch.
function validateHistory(history: readonly Change[]) {
  if (!Array.isArray(history)) throw new TypeError('Invalid simulation history');
  let previousUs = 0;
  for (const change of history) {
    if (!change || !Number.isSafeInteger(change.atUs) || change.atUs < previousUs) {
      throw new RangeError('Invalid activation time');
    }
    if (typeof change.open !== 'boolean' || typeof change.ac !== 'boolean') {
      throw new TypeError('Invalid thermal model targets');
    }
    previousUs = change.atUs;
  }
}

async function simulate({
  id,
  weatherId,
  houseId,
  step,
  rewind,
  changes: history,
}: Request): Promise<Reply> {
  if (
    !Object.hasOwn(houses, houseId) ||
    !Number.isSafeInteger(weatherId) ||
    !Number.isSafeInteger(id) ||
    typeof rewind !== 'boolean'
  ) {
    throw new TypeError('Invalid simulation request');
  }
  if (!Number.isSafeInteger(step) || step < 0) throw new RangeError('Invalid simulation step');
  if (history !== undefined) validateHistory(history);
  const house = (solver ??= await load(weatherId, houseId));
  if (house.houseId !== houseId) throw new RangeError('House changed within a run');
  if (house.weatherId !== weatherId) throw new RangeError('Weather changed within a run');
  const midnight = house.step - (house.step % stepsPerDay);
  if (step < midnight) throw new RangeError('Seek before current day');
  if (step < house.step || (rewind && house.step > midnight)) house.rewind();
  if (history) changes = history;
  // Bound obsolete work. Let the client replace the destination between batches.
  const end = Math.min(step, house.step + 960);
  runIntervals(changes, house.step, end, (count, open, ac) => house.advance(count, open, ac));
  if (house.step !== step) return { id, snapshot: null };
  const { field, ...readings } = house.snapshot();
  const { cells, ...samples } = field;
  const snapshot = { ...readings, field: samples };
  if (sentCells) return { id, snapshot };
  sentCells = true;
  return { id, snapshot, cells };
}

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    self.postMessage(await simulate(data));
  } catch (error) {
    self.postMessage({ id: data?.id, error: String(error) } satisfies Reply);
  }
};
