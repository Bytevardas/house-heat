import {
  axes,
  component,
  indexOfCell,
  locate,
  probeHeight,
  sampleFlow,
  type Axis,
  type FlowField,
  type Point,
} from './flowField.ts';

/** Position in survey metres and travel time in seconds from a steady-field seed. */
export type StreamPoint = [number, number, number, number];
export type Slice = 'ground' | 'upper' | number;

const maxTraceSeconds = 90;

// Clip true 3D streamlines to one storey or to 20 cm on the retained side
// of the movable section. Do not join projections across a gap in space.
function extent(slice: Slice | null): [Axis, number, number] {
  if (slice === null) return [2, -Infinity, Infinity];
  if (typeof slice === 'number') return [0, slice, slice + 0.2];
  return slice === 'ground' ? [2, 0.46, 3.15] : [2, 3.59, 6.313];
}

function trace(field: FlowField, start: Point, slice: Slice | null, direction: number) {
  const [normal, low, high] = extent(slice);
  const points: StreamPoint[] = [];
  const cell = locate(field, start);
  const position: Point = [...start];
  const velocity: Point = [0, 0, 0];
  const gradient: Point = [0, 0, 0];
  let elapsed = 0;
  // Bound work near stagnation points, without speeding up slow air.
  for (let step = 0; step < 640 && elapsed < maxTraceSeconds; step++) {
    const index = indexOfCell(field, cell);
    if (!((field.rooms[index] ?? 0) >> 4)) break;
    let dt = Math.min(1, maxTraceSeconds - elapsed);
    let exit: Axis | null = null;
    let wall = 0;
    let clip = false;
    for (const a of axes) {
      const c = component(field, index, a, cell[a], position[a]);
      if (!c) return points;
      const speed = c.value * direction;
      const slope = c.slope * direction;
      velocity[a] = speed;
      gradient[a] = slope;
      if (speed === 0) {
        if (position[a] === c.lo || position[a] === c.hi) return points;
        continue;
      }
      const face = speed > 0 ? c.hi : c.lo;
      const end = a === normal ? Math.min(high, Math.max(low, face)) : face;
      const delta = end - position[a];
      // Pollock's cell solution. A zero or reversed face-normal velocity
      // is approached asymptotically and cannot be crossed.
      if (end === face && (speed > 0 ? c.right : c.left) * c.value <= 0) continue;
      const ratio = (slope * delta) / speed;
      if (ratio <= -1) continue;
      const time = slope === 0 ? delta / speed : Math.log1p(ratio) / slope;
      if (time >= 0 && time <= dt) {
        dt = time;
        exit = a;
        wall = end;
        clip = end !== face || (a === normal && (end === low || end === high));
      }
    }
    // A seed can lie exactly on a shared face. Start in the downwind
    // cell without introducing a zero-duration segment.
    if (dt === 0 && exit !== null && !clip) {
      cell[exit] += velocity[exit] > 0 ? 1 : -1;
      continue;
    }
    if (elapsed + dt === elapsed) break;
    // Each chord stays in one convex air cell. Limit its length and
    // curvature so that the display follows the resolved velocity.
    const limit = Math.min(0.075 / Math.hypot(...velocity), 0.25 / Math.hypot(...gradient));
    if (limit < dt) {
      dt = limit;
      exit = null;
    }
    let distance = 0;
    for (const a of axes) {
      const b = gradient[a];
      const delta = velocity[a] * (b === 0 ? dt : Math.expm1(b * dt) / b);
      position[a] += delta;
      distance += delta * delta;
    }
    if (distance === 0) break;
    elapsed += dt;
    if (exit !== null) position[exit] = wall;
    points.push([...position, direction * elapsed]);
    if (exit === null) continue;
    if (clip) break;
    cell[exit] += velocity[exit] > 0 ? 1 : -1;
  }
  return points;
}

export function streamline(field: FlowField, start: Point, slice: Slice): StreamPoint[] {
  return [
    ...trace(field, start, slice, -1).reverse(),
    [...start, 0],
    ...trace(field, start, slice, 1),
  ];
}

// Phase highlights by travel from upstream, including the part behind
// the cut. For a slow or stalled path the same tracing limits apply.
export function upstreamSeconds(field: FlowField, line: StreamPoint[]) {
  const seed = line.find((p) => p[3] === 0);
  if (!seed) throw new Error('Missing streamline seed');
  const [x, y, z] = seed;
  return -(trace(field, [x, y, z], null, -1).at(-1)?.[3] ?? 0);
}

export function streamlines(field: FlowField, slice: Slice) {
  const section = typeof slice === 'number';
  const lines: StreamPoint[][] = [];
  const seeds: { start: Point; speed: number }[] = [];
  const pitch = section ? 0.3 : 0.39;
  for (let y = section ? 0.61 : -2.34; y < (section ? 6.31 : 4.2); y += pitch) {
    for (let x = section ? -2.5 : -5.72; x < (section ? 4.18 : 5.94); x += pitch) {
      const start: Point = section ? [slice + 0.1, x, y] : [x, y, probeHeight[slice]];
      const sample = sampleFlow(field, true, start);
      if (!sample) continue;
      seeds.push({ start, speed: Math.hypot(...sample.velocity) });
    }
  }
  // Prefer faster routes, keeping a minimum projected separation. This
  // only culls visible segments. It never bends a line or changes its rate.
  seeds.sort((a, b) => b.speed - a.speed);
  const a = section ? 1 : 0,
    b = section ? 2 : 1;
  const occupied = new Set<number>();
  const spacing = section ? 0.18 : 0.26;
  const key = (p: Point | StreamPoint) =>
    Math.round(p[a] / spacing) + 256 * Math.round(p[b] / spacing);
  for (const { start } of seeds) {
    if (occupied.has(key(start))) continue;
    const points = streamline(field, start, slice);
    let left = points.findIndex((p) => p[3] === 0),
      right = left;
    while (left > 0 && !occupied.has(key(points[left - 1] ?? start))) left--;
    while (right + 1 < points.length && !occupied.has(key(points[right + 1] ?? start))) right++;
    const line = points.slice(left, right + 1);
    let length = 0;
    for (let i = 1; i < line.length; i++) {
      const p = line[i - 1],
        q = line[i];
      if (p && q) length += Math.hypot(p[a] - q[a], p[b] - q[b]);
    }
    if (length < (section ? 0.26 : 0.62)) continue;
    for (const p of line) {
      const k = key(p);
      for (const d of [0, 1, -1, 256, -256]) occupied.add(k + d);
    }
    lines.push(line);
  }
  return lines;
}
