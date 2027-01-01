import { houses, type HouseId } from '../plan.ts';
import { isRoomId, type RoomId } from '../rooms.ts';

interface Room {
  id: RoomId;
  capacityW: number;
}

interface Surface {
  id: string;
  insideId: RoomId;
  outsideId: RoomId | 'ground' | 'outside' | 'cy-r10' | 'cy-r11';
  /** Points from insideId to outsideId, including across shared walls and slabs. */
  normal: 'north' | 'south' | 'east' | 'west' | 'up' | 'down';
}

interface Cooling {
  /** Power during the last completed interval and sensible energy since startup. */
  coolingW: number | null;
  totalCoolingJ: number | null;
}

export interface RoomReading extends Room, Cooling {
  airC: number;
}

export interface SurfaceReading extends Surface {
  insideC: number;
  outsideC: number;
  areaM2: number;
}

/** Bounds in east and north metres and the air heat capacity in J/K. */
export interface AirCell {
  id: RoomId;
  west: number;
  south: number;
  east: number;
  north: number;
  capacity: number;
}

export interface AirField {
  step: number;
  /** One shared layout per session. Temperatures in °C follow this exact order. */
  cells: readonly AirCell[];
  temperatures: Float64Array;
}

interface HouseReadings extends Cooling {
  step: number;
  interval: { open: boolean; ac: boolean } | null;
  rooms: RoomReading[];
  surfaces: SurfaceReading[];
}

export interface Conditions {
  weatherId: number;
  outdoorC: number;
  east: number;
  north: number;
  up: number;
  sunrise: number;
  sunset: number;
  directNormal: number;
}

export interface Snapshot extends HouseReadings {
  houseId: HouseId;
  conditions: Conditions;
  field: AirField;
}

export interface Solver {
  readonly houseId: HouseId;
  readonly step: number;
  readonly weatherId: number;
  advance(steps: number, open: boolean, ac: boolean): void;
  rewind(): void;
  snapshot(): Snapshot;
}

function requireValid(condition: unknown, field: string): asserts condition {
  if (!condition) throw new Error(`Invalid thermal model ${field}`);
}

// The numeric report is positional. Two patches can share both sides and
// their normal, so the catalog must also match the order of the Rust arrays.
const courtyardFaces = `
hall-floor cy-r01 ground Down
kitchen-floor cy-r02 ground Down
living-floor cy-r03 ground Down
wc-floor cy-r04 ground Down
utility-floor cy-r05 ground Down
stair-floor cy-r06 ground Down
living-bedroom cy-r03 cy-r07 Up
living-shower cy-r03 cy-r08 Up
living-landing cy-r03 cy-r09 Up
utility-landing cy-r05 cy-r09 Up
hall-landing cy-r01 cy-r09 Up
kitchen-landing cy-r02 cy-r09 Up
living-balcony cy-r03 cy-r11 Up
hall-terrace cy-r01 cy-r10 Up
entry-terrace cy-r01 cy-r10 Up
wc-terrace cy-r04 cy-r10 Up
kitchen-terrace cy-r02 cy-r10 Up
stair-roof cy-r06 outside Up
bedroom-roof cy-r07 outside Up
shower-roof cy-r08 outside Up
landing-roof cy-r09 outside Up
hall-living cy-r01 cy-r03 West
hall-kitchen cy-r01 cy-r02 North
hall-wc cy-r01 cy-r04 South
entry-wc cy-r01 cy-r04 West
kitchen-utility cy-r02 cy-r05 West
living-stair cy-r03 cy-r06 East
living-cupboard cy-r03 cy-r06 North
living-utility cy-r03 cy-r05 North
stair-utility cy-r06 cy-r05 East
landing-bedroom cy-r09 cy-r07 West
stair-bedroom cy-r06 cy-r07 West
stair-shower cy-r06 cy-r08 West
bedroom-shower cy-r07 cy-r08 North
hall-south cy-r01 outside South
hall-east cy-r01 outside East
kitchen-north cy-r02 outside North
kitchen-east cy-r02 outside East
living-north cy-r03 outside North
living-west cy-r03 outside West
wc-south cy-r04 outside South
wc-west cy-r04 outside West
wc-return cy-r04 outside West
utility-north cy-r05 outside North
stair-lower-north cy-r06 outside North
stair-upper-north cy-r06 outside North
bedroom-west cy-r07 outside West
shower-west cy-r08 outside West
shower-north cy-r08 outside North
landing-north cy-r09 outside North
landing-east cy-r09 cy-r10 East
chimney-east cy-r09 cy-r10 East
chimney-north cy-r09 outside North
`
  .trim()
  .split('\n');

const riverFaces = `
kitchen-floor rv-r01 outside Down
laundry-floor rv-r02 outside Down
bedroom-floor rv-r03 outside Down
passage-floor rv-r04 outside Down
bath-floor rv-r05 outside Down
work-floor rv-r06 outside Down
living-floor rv-r07 outside Down
kitchen-ceiling rv-r01 rv-attic Up
laundry-ceiling rv-r02 rv-attic Up
bedroom-ceiling rv-r03 rv-attic Up
passage-ceiling rv-r04 rv-attic Up
bath-ceiling rv-r05 rv-attic Up
work-ceiling rv-r06 rv-attic Up
living-ceiling rv-r07 rv-attic Up
kitchen-passage rv-r01 rv-r04 South
kitchen-laundry rv-r01 rv-r02 East
passage-bedroom rv-r04 rv-r03 West
passage-bath rv-r04 rv-r05 East
passage-work rv-r04 rv-r06 East
passage-living rv-r04 rv-r07 South
kitchen-bedroom rv-r01 rv-r03 South
kitchen-bath rv-r01 rv-r05 South
laundry-bath rv-r02 rv-r05 South
bath-work rv-r05 rv-r06 South
bedroom-living rv-r03 rv-r07 South
work-living rv-r06 rv-r07 South
living-entry rv-r07 outside South
kitchen-exit rv-r01 outside North
living-veranda-west rv-r07 outside South
living-veranda-east rv-r07 outside South
laundry-east rv-r02 outside East
bath-east rv-r05 outside East
work-east rv-r06 outside East
living-east rv-r07 outside East
kitchen-north rv-r01 outside North
laundry-north rv-r02 outside North
kitchen-west rv-r01 outside West
bedroom-west rv-r03 outside West
living-west rv-r07 outside West
roof-west rv-attic outside Up
roof-east rv-attic outside Up
gable-north rv-attic outside North
gable-south rv-attic outside South
attic-west rv-attic outside West
attic-east rv-attic outside East
`
  .trim()
  .split('\n');

const assemblyNormals: Record<string, string> = {
  'rv-d01': 'South',
  'rv-d02': 'North',
  'rv-w01': 'South',
  'rv-w02': 'South',
  'rv-w03': 'East',
  'rv-w04': 'East',
  'rv-w05': 'East',
  'rv-w06': 'East',
  'rv-w07': 'North',
  'rv-w08': 'North',
  'rv-w09': 'West',
  'rv-w10': 'West',
  'rv-w11': 'West',
  'cy-d01': 'South',
  'cy-d08': 'South',
  'cy-d09': 'South',
  'cy-d10': 'East',
  'cy-w01': 'South',
  'cy-w02': 'East',
  'cy-w03': 'North',
  'cy-w04': 'East',
  'cy-w05': 'West',
  'cy-w06': 'North',
  'cy-w07': 'North',
  'cy-w08': 'North',
  'cy-w09': 'West',
  'cy-w10': 'West',
  'cy-w11': 'North',
  'cy-w12': 'Up',
  'cy-w13': 'North',
};

function expectedCatalog(houseId: HouseId, opaqueFaces: string[]) {
  const { plan } = houses[houseId];
  const roomIds = plan.flatMap((level) => level.rooms).filter(isRoomId);
  if (houseId === 'river') roomIds.push('rv-attic');
  const openings = plan.flatMap((storey) => storey.openings).sort(([a], [b]) => a.localeCompare(b));
  const links: string[] = [];
  const patches = [...opaqueFaces];
  for (const [id, kind, a, b] of openings) {
    const type = kind.charAt(0).toUpperCase() + kind.slice(1);
    links.push(`${id} ${a} ${b} ${type}`);
    if (kind === 'open' || kind === 'pocket') continue;
    const sides = `${a} ${b} ${assemblyNormals[id]}`;
    if (kind !== 'hinge') patches.push(`${id}-glass ${sides}`);
    if (kind === 'slider') patches.push(`${id}-overlap ${sides}`);
    patches.push(`${id}-frame ${sides}`);
  }
  const surfaces: Surface[] = patches.map((row) => {
    const [id, insideId, outsideId, direction] = row.split(' ');
    requireValid(id, 'patch ID');
    const normal = direction?.toLowerCase();
    requireValid(insideId && isRoomId(insideId), 'inside face');
    requireValid(
      outsideId &&
        outsideId !== insideId &&
        (isRoomId(outsideId) ||
          outsideId === 'outside' ||
          outsideId === 'ground' ||
          outsideId === 'cy-r10' ||
          outsideId === 'cy-r11'),
      'outside face',
    );
    requireValid(
      normal === 'up' ||
        normal === 'down' ||
        normal === 'west' ||
        normal === 'east' ||
        normal === 'north' ||
        normal === 'south',
      'normal',
    );
    return { id, insideId, outsideId, normal };
  });
  // River's sliders align both panes completely when open.
  const open = surfaces.filter((s) => houseId !== 'river' || !s.id.endsWith('-glass'));
  const closed = surfaces.filter((s) => !s.id.endsWith('-overlap'));
  return { roomIds, links, patches, surfaces, open, closed };
}

const catalogs = {
  courtyard: expectedCatalog('courtyard', courtyardFaces),
  river: expectedCatalog('river', riverFaces),
};

function coolingCapacity(id: RoomId) {
  if (id === 'cy-r03' || id === 'rv-r07') return 3500;
  if (id === 'cy-r02' || id === 'cy-r07' || id === 'rv-r01' || id === 'rv-r03') return 2000;
  return 0;
}

function readCatalog(text: string, houseId: HouseId) {
  const catalog = catalogs[houseId];
  const { roomIds } = catalog;
  const rows = text.trimEnd().split('\n');
  requireValid(rows.shift() === `${houseId} 1`, 'survey revision');
  const rooms: Room[] = rows.splice(0, roomIds.length).map((row, i) => {
    const [id, watts, extra] = row.split(' ');
    const capacityW = Number(watts);
    requireValid(id && isRoomId(id) && id === roomIds[i], 'room ID');
    requireValid(watts && capacityW === coolingCapacity(id) && extra === undefined, 'capacity');
    return { id, capacityW };
  });
  requireValid(rooms.length === roomIds.length, 'room count');
  const links = rows.splice(0, catalog.links.length);
  requireValid(
    catalog.links.every((row, i) => links[i] === row),
    'opening',
  );
  requireValid(rows.length === catalog.patches.length, 'patch count');
  requireValid(
    catalog.patches.every((row, i) => rows[i] === row),
    'patch mapping',
  );
  return rooms;
}

function nonnegative(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value >= 0;
}

function validTemperature(celsius: number) {
  return Number.isFinite(celsius) && celsius >= -273.15;
}

// Survey totals check the incoming layout independently of its resolution.
const roomSizes: Record<Exclude<RoomId, 'rv-attic'>, [areaM2: number, volumeM3: number]> = {
  'rv-r01': [5.39 * 3.2, 5.39 * 3.2 * 2.9],
  'rv-r02': [2.69 * 3.2, 2.69 * 3.2 * 2.9],
  'rv-r03': [3.41 * 3.83, 3.41 * 3.83 * 2.9],
  'rv-r04': [1.24 * 3.83, 1.24 * 3.83 * 2.9],
  'rv-r05': [3.31 * 1.87, 3.31 * 1.87 * 2.9],
  'rv-r06': [3.31 * 1.84, 3.31 * 1.84 * 2.9],
  'rv-r07': [8.2 * 3.43, 8.2 * 3.43 * 2.9],
  'cy-r01': [9.4832, 25.470271],
  'cy-r02': [13.9775, 38.904823],
  'cy-r03': [23.64912, 66.305577],
  'cy-r04': [3.36545, 9.013213],
  'cy-r05': [3.67425, 9.934586],
  'cy-r06': [6.4539, 28.955752],
  'cy-r07': [10.64, 31.890538],
  'cy-r08': [5.453, 15.548903],
  'cy-r09': [8.5504525, 23.206046],
};
const airCapacityPerM3 = 1223.5700831303368; // Dry air density × specific heat

function readCells(data: Float64Array, rooms: Room[]) {
  const cells: AirCell[] = [];
  let cursor = 0;
  function next() {
    const value = data[cursor++];
    requireValid(value !== undefined, 'cell layout');
    return value;
  }
  while (cursor < data.length) {
    const id = rooms[next()]?.id;
    requireValid(id, 'cell room');
    cells.push({ id, west: next(), south: next(), east: next(), north: next(), capacity: next() });
  }
  return cells;
}

// Equinox, warm and cool have the original uniform start and no initial report.
function constructed(weatherId: number) {
  return weatherId === 0 || weatherId === 1 || weatherId === 2;
}

function validateField(
  field: AirField,
  rooms: RoomReading[],
  step: number,
  weatherId: number,
  houseId: HouseId,
) {
  requireValid(field?.step === step, 'field step');
  const { cells, temperatures } = field;
  requireValid(
    Array.isArray(cells) &&
      temperatures instanceof Float64Array &&
      cells.length === temperatures.length,
    'field length',
  );
  // Area and capacity cannot detect a column shifted through a wall.
  // After verifying a grid change, run include() on each AirMap::cells()
  // entry in native order (west, south, east, north in metres). Record
  // the unsigned result (layout >>> 0).toString(16) here.
  const expectedBoundsHash = houseId === 'courtyard' ? 0x580c1cf9 : 0xbcc961cd;
  let layout = 2166136261;
  function include(metres: number) {
    layout = Math.imul(layout ^ Math.round(metres * 1e6), 16777619);
  }
  let index = 0;
  for (const room of rooms) {
    if (room.id === 'rv-attic') continue;
    const [areaM2, volumeM3] = roomSizes[room.id];
    const capacityPerM2 = (volumeM3 * airCapacityPerM3) / areaM2;
    let area = 0;
    let capacity = 0;
    let weighted = 0;
    let previous: AirCell | undefined;
    for (; index < cells.length; index++) {
      const cell: AirCell | undefined = cells[index];
      if (cell?.id !== room.id) break;
      const { west, south, east, north, capacity: weight } = cell;
      const size = (east - west) * (north - south);
      requireValid(
        Number.isFinite(west) &&
          Number.isFinite(south) &&
          Number.isFinite(east) &&
          Number.isFinite(north) &&
          west < east &&
          south < north &&
          Number.isFinite(weight) &&
          weight > 0 &&
          Math.abs(weight - size * capacityPerM2) <= 1e-6,
        'cell geometry',
      );
      // Rust emits rows south to north and columns west to east, allowing
      // gaps at cutouts. A swapped pair could preserve both zone totals.
      requireValid(
        !previous ||
          previous.north <= south ||
          (previous.south === south && previous.north === north && previous.east <= west),
        'cell order',
      );
      include(west);
      include(south);
      include(east);
      include(north);
      previous = cell;
      const temperature = temperatures[index];
      requireValid(
        temperature !== undefined &&
          validTemperature(temperature) &&
          (step !== 0 || !constructed(weatherId) || temperature === 25),
        'local air temperature',
      );
      area += size;
      capacity += weight;
      weighted += weight * temperature;
    }
    requireValid(
      Math.abs(area - areaM2) <= 1e-9 && Math.abs(capacity - volumeM3 * airCapacityPerM3) <= 1e-6,
      'room air cells',
    );
    requireValid(Math.abs(weighted / capacity - room.airC) <= 1e-9, 'room air mean');
  }
  requireValid(index === cells.length, 'unexpected cell');
  const boundsHash = layout >>> 0;
  requireValid(boundsHash === expectedBoundsHash, 'air column bounds');
}

// Use the same contract for the decoded Wasm report and the worker reply.
// Check every expected slot, including holes in a malformed array.
export function validateSnapshot(
  snapshot: Snapshot,
  step: number,
  weatherId: number,
  houseId: HouseId,
) {
  requireValid(snapshot.houseId === houseId, 'house');
  validateConditions(snapshot.conditions, weatherId);
  validateReadings(snapshot, step, weatherId, houseId);
  validateField(snapshot.field, snapshot.rooms, step, weatherId, houseId);
}

function validateReadings(
  snapshot: HouseReadings,
  step: number,
  weatherId: number,
  houseId: HouseId,
) {
  const catalog = catalogs[houseId];
  const { roomIds } = catalog;
  const initialEnergy = constructed(weatherId) ? null : 0;
  requireValid(snapshot?.step === step, 'step');
  const { rooms, surfaces, interval } = snapshot;
  requireValid(Array.isArray(rooms) && rooms.length === roomIds.length, 'room count');
  requireValid(Array.isArray(surfaces), 'surfaces');
  if (step === 0) {
    requireValid(interval === null && surfaces.length === 0, 'initial interval');
    requireValid(
      snapshot.coolingW === null && snapshot.totalCoolingJ === initialEnergy,
      'initial cooling',
    );
  } else {
    requireValid(
      typeof interval?.open === 'boolean' && typeof interval.ac === 'boolean',
      'interval',
    );
  }

  let deliveredW = 0;
  let energyJ = 0;
  for (const [i, id] of roomIds.entries()) {
    const room = rooms[i];
    requireValid(room?.id === id && room.capacityW === coolingCapacity(id), 'room');
    requireValid(validTemperature(room.airC), 'air temperature');
    const { coolingW, totalCoolingJ } = room;
    if (!interval) {
      requireValid(coolingW === null && totalCoolingJ === initialEnergy, 'initial room cooling');
      continue;
    }
    const limitW = interval.ac ? room.capacityW : 0;
    requireValid(
      nonnegative(coolingW) && coolingW <= limitW && nonnegative(totalCoolingJ),
      'cooling',
    );
    deliveredW += coolingW;
    energyJ += totalCoolingJ;
  }
  if (!interval) return;
  requireValid(
    Number.isFinite(deliveredW) &&
      Number.isFinite(energyJ) &&
      deliveredW === snapshot.coolingW &&
      energyJ === snapshot.totalCoolingJ,
    'house cooling',
  );

  const active = interval.open ? catalog.open : catalog.closed;
  requireValid(surfaces.length === active.length, 'active patch count');
  active.forEach(({ id, insideId, outsideId, normal }, i) => {
    const face = surfaces[i];
    requireValid(
      face?.id === id &&
        face.insideId === insideId &&
        face.outsideId === outsideId &&
        face.normal === normal,
      'patch mapping',
    );
    requireValid(Number.isFinite(face.areaM2) && face.areaM2 > 0, 'surface area');
    requireValid(
      validTemperature(face.insideC) && validTemperature(face.outsideC),
      'surface temperature',
    );
  });
}

function readSnapshot(
  rooms: Room[],
  data: Float64Array,
  step: number,
  weatherId: number,
  houseId: HouseId,
): HouseReadings {
  const catalog = catalogs[houseId];
  requireValid(data[0] === step * 10 && data.every(Number.isFinite), 'readings');
  function value(index: number) {
    const entry = data[index];
    requireValid(entry !== undefined, 'reading index');
    return entry;
  }
  if (step === 0) {
    requireValid(data.length === 1 + rooms.length, 'initial air');
    const empty = { coolingW: null, totalCoolingJ: constructed(weatherId) ? null : 0 };
    return {
      step,
      interval: null,
      ...empty,
      rooms: rooms.map((room, i) => ({ ...room, airC: value(i + 1), ...empty })),
      surfaces: [],
    };
  }

  // The full-precision report has eight header fields, ten per room and three
  // per patch. The UI needs only air, delivery, integrated energy and both faces.
  const start = 8 + rooms.length * 10;
  requireValid(data.length === start + catalog.surfaces.length * 3, 'report length');
  const open = value(1);
  const ac = value(2);
  requireValid((open === 0 || open === 1) && (ac === 0 || ac === 1), 'controls');
  const roomReadings = rooms.map((room, i) => {
    const offset = 8 + 10 * i;
    return {
      ...room,
      airC: value(offset),
      coolingW: value(offset + 7),
      totalCoolingJ: value(offset + 8),
    };
  });
  const active: SurfaceReading[] = [];
  catalog.surfaces.forEach((surface, i) => {
    const offset = start + 3 * i;
    const areaM2 = value(offset);
    const inactive = open
      ? houseId === 'river' && surface.id.endsWith('-glass')
      : surface.id.endsWith('-overlap');
    if (inactive) {
      requireValid(areaM2 === 0, 'inactive glazing');
      return;
    }
    active.push({ ...surface, areaM2, outsideC: value(offset + 1), insideC: value(offset + 2) });
  });
  return {
    step,
    interval: { open: open === 1, ac: ac === 1 },
    rooms: roomReadings,
    surfaces: active,
    coolingW: value(5),
    totalCoolingJ: value(7),
  };
}

function validateConditions(value: Conditions, weatherId: number) {
  const { east, north, up, sunrise, sunset, outdoorC, directNormal } = value;
  requireValid(
    value.weatherId === weatherId &&
      Number.isFinite(outdoorC) &&
      outdoorC >= -90 &&
      outdoorC <= 60 &&
      [east, north, up, sunrise, sunset].every(Number.isFinite) &&
      Math.abs(Math.hypot(east, north, up) - 1) < 1e-9 &&
      sunrise > 0 &&
      sunrise < sunset &&
      sunset < 24 &&
      nonnegative(directNormal),
    'weather',
  );
}

function readConditions(values: Float64Array, id: number): Conditions {
  requireValid(values.length === 8, 'weather report');
  function value(index: number) {
    const entry = values[index];
    requireValid(entry !== undefined, 'weather index');
    return entry;
  }
  const conditions = {
    weatherId: value(0),
    outdoorC: value(1),
    east: value(2),
    north: value(3),
    up: value(4),
    sunrise: value(5),
    sunset: value(6),
    directNormal: value(7),
  };
  validateConditions(conditions, id);
  return conditions;
}

export function createSolver(
  instance: WebAssembly.Instance,
  weatherId = 0,
  houseId: HouseId = 'courtyard',
): Solver {
  const {
    memory,
    dayhouse_start_house: start,
    dayhouse_catalog_len: catalogLength,
    dayhouse_advance: advance,
    dayhouse_rewind: rewind,
    dayhouse_conditions: conditions,
    dayhouse_snapshot: snapshot,
    dayhouse_cells: cells,
    dayhouse_field: field,
    dayhouse_snapshot_len: snapshotLength,
  } = instance.exports;
  requireValid(
    memory instanceof WebAssembly.Memory &&
      typeof start === 'function' &&
      typeof catalogLength === 'function' &&
      typeof advance === 'function' &&
      typeof rewind === 'function' &&
      typeof conditions === 'function' &&
      typeof snapshot === 'function' &&
      typeof cells === 'function' &&
      typeof field === 'function' &&
      typeof snapshotLength === 'function',
    'exports',
  );

  const pointer = start(weatherId, houseId === 'river' ? 1 : 0);
  requireValid(pointer > 0, 'initialization');
  const bytes = new Uint8Array(memory.buffer, pointer, catalogLength());
  const rooms = readCatalog(new TextDecoder('utf-8', { fatal: true }).decode(bytes), houseId);
  let layout: readonly AirCell[] | undefined;
  let step = 0;

  // Every report reuses the same Rust buffer. Copy its contents before
  // requesting the next one and reacquire memory after possible growth.
  const values = (offset: number) => {
    requireValid(offset > 0, 'snapshot');
    return new Float64Array(memory.buffer, offset, snapshotLength());
  };

  return {
    weatherId,
    houseId,
    get step() {
      return step;
    },
    advance(count, open, ac) {
      requireValid(Number.isInteger(count) && count > 0 && count <= 8640, 'step count');
      requireValid(typeof open === 'boolean' && typeof ac === 'boolean', 'targets');
      requireValid(advance(count, Number(open), Number(ac)) === step + count, 'advance');
      step += count;
    },
    rewind() {
      const midnight = step - (step % 8640);
      requireValid(rewind() === midnight, 'rewind');
      step = midnight;
    },
    snapshot() {
      const report = readSnapshot(rooms, values(snapshot()), step, weatherId, houseId);
      validateReadings(report, step, weatherId, houseId);
      layout ??= readCells(values(cells()), rooms);
      const samples = values(field());
      requireValid(samples[0] === step, 'field step');
      const air = { step, cells: layout, temperatures: samples.slice(1) };
      validateField(air, report.rooms, step, weatherId, houseId);
      return {
        ...report,
        houseId,
        field: air,
        conditions: readConditions(values(conditions()), weatherId),
      };
    },
  };
}
