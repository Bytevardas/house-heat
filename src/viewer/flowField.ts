import { plan } from '../plan.ts';
import { isRoomId, type RoomId } from '../rooms.ts';

/** East, north, up. The velocity components use the same axes in m/s. */
export type Point = [number, number, number];
export type FlowSample = { id: RoomId; velocity: Point };
export const axes = [0, 1, 2] as const;
export type Axis = (typeof axes)[number];

/** Open rates in litres per second, both relative to the first listed room. */
export interface OpeningFlow {
  id: string;
  room: string;
  other: string;
  inflowLs: number;
  outflowLs: number;
}

export interface FlowField {
  openings: OpeningFlow[];
  edges: [Float64Array, Float64Array, Float64Array];
  stride: Point;
  normals: [Int32Array, Int32Array, Int32Array];
  rooms: Uint8Array;
}

export const probeHeight = { ground: 2.26, upper: 5.66 };

// The build supplies a matching integrity digest for the compressed payload.
// The layout below is the fixed Courtyard House survey, version DH07.
export function decodeFlow(buffer: ArrayBuffer): FlowField {
  if (buffer.byteLength < 16) throw new Error('Missing airflow header');
  const view = new DataView(buffer);
  const nx = view.getUint32(4, true);
  const ny = view.getUint32(8, true);
  const nz = view.getUint32(12, true);
  const n = nx * ny * nz;
  const openings = plan.flatMap((level) => level.openings).sort(([a], [b]) => a.localeCompare(b));
  if (
    view.getUint32(0) !== 0x44483037 ||
    nx !== 77 ||
    ny !== 62 ||
    nz !== 55 ||
    buffer.byteLength !== 16 + 8 * (nx + ny + nz) + 13 * n + 16 * openings.length
  ) {
    throw new Error('Incompatible Courtyard House airflow');
  }
  let offset = 16;
  function edges(count: number) {
    const values = new Float64Array(buffer, offset, count);
    let previous = -Infinity;
    for (const value of values) {
      if (!Number.isFinite(value) || value <= previous) throw new Error('Invalid airflow grid');
      previous = value;
    }
    offset += 8 * count;
    return values;
  }
  function normals() {
    const data = new Int32Array(buffer, offset, n);
    offset += 4 * n;
    return data;
  }
  return {
    edges: [edges(nx), edges(ny), edges(nz)],
    stride: [1, nx, nx * ny],
    normals: [normals(), normals(), normals()],
    rooms: new Uint8Array(buffer, offset, n),
    openings: openings.map(([id, , room, other], i) => {
      const start = offset + n + 16 * i;
      const inflowLs = view.getFloat64(start, true),
        outflowLs = view.getFloat64(start + 8, true);
      if (!Number.isFinite(inflowLs + outflowLs) || inflowLs < 0 || outflowLs < 0)
        throw new Error('Invalid opening rates');
      return { id, room, other, inflowLs, outflowLs };
    }),
  };
}

function interval(edges: Float64Array, x: number) {
  let lo = 0;
  let hi = edges.length - 1;
  while (hi - lo > 1) {
    const m = Math.floor((lo + hi) / 2);
    if (x < (edges[m] ?? Infinity)) hi = m;
    else lo = m;
  }
  return lo;
}

export function locate(field: FlowField, [x, y, z]: Point): Point {
  return [interval(field.edges[0], x), interval(field.edges[1], y), interval(field.edges[2], z)];
}

export function indexOfCell(field: FlowField, [i, j, k]: Point) {
  return i + j * field.stride[1] + k * field.stride[2];
}

// Each component varies only between the two opposing face values. Its
// derivative is constant, so divergence equals the finite volume residual.
export function component(
  field: FlowField,
  index: number,
  axis: Axis,
  cell: number,
  position: number,
) {
  const edges = field.edges[axis];
  const lo = edges[cell],
    hi = edges[cell + 1];
  if (lo === undefined || hi === undefined || !(lo <= position && position <= hi)) return null;
  const normals = field.normals[axis];
  const left = (normals[index] ?? 0) * 1e-8;
  const right = (normals[index + field.stride[axis]] ?? 0) * 1e-8;
  const slope = (right - left) / (hi - lo);
  const value = position === hi ? right : left + slope * (position - lo);
  return { lo, hi, left, right, slope, value };
}

export function sampleFlow(field: FlowField, open: boolean, point: Point): FlowSample | null {
  const cell = locate(field, point);
  const index = indexOfCell(field, cell);
  function roomAt(i: number) {
    const mask = field.rooms[i] ?? 0;
    return open ? mask >> 4 : mask & 15;
  }
  const room = roomAt(index);
  if (!room) return null;
  const id = 'cy-r0' + room;
  if (!isRoomId(id)) return null;
  const velocity: Point = [0, 0, 0];
  const incident = [index];
  for (const a of axes) {
    const c = component(field, index, a, cell[a], point[a]);
    if (!c || point[a] === c.hi) return null;
    // At an exact face or corner, require air in every incident cell.
    // locate chooses the positive side except at the outermost edge.
    if (point[a] === c.lo) {
      if (cell[a] === 0) return null;
      for (let i = incident.length - 1; i >= 0; i--) {
        const adjacent = (incident[i] ?? index) - field.stride[a];
        if (!roomAt(adjacent)) return null;
        incident.push(adjacent);
      }
    }
    if (open) velocity[a] = c.value;
  }
  return { id, velocity };
}
