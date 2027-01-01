import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  OneFactor,
  SrcColorFactor,
  ZeroFactor,
  Float32BufferAttribute,
  Mesh,
  ShaderMaterial,
  Vector3,
} from 'three';
import { airStops, onPlan, type RoomId } from '../rooms.ts';
import type { AirCell, AirField } from '../simulation/solver.ts';

export type AirSample = (east: number, north: number) => { id: RoomId; airC: number } | null;
type Plan = 'ground' | 'upper';

interface Vertex {
  index: number;
  sources: { column: number; weight: number }[];
  value: number;
}

interface Tile {
  cell: AirCell;
  centre: Vertex;
  sw: Vertex;
  se: Vertex;
  ne: Vertex;
  nw: Vertex;
}

function contains(cell: AirCell, east: number, north: number) {
  return east >= cell.west && east <= cell.east && north >= cell.south && north <= cell.north;
}

// Solid furniture intersecting each plan cut, in east/north metres.
// These prevent probing the stencil fill without removing air from the solver.
const courtyardMasks = {
  ground: [[1.68, 0.88, 2.29, 1.55]],
  upper: [[-3.968, 3.37, -3.86, 4.055]],
} as const;
const riverMasks = [
  [-4.07, 2.225, -3.429, 2.89], // fridge
  [-4.04, -1.746, -1.89, -1.177], // wardrobe
  [1.27, 1, 1.33, 2.02], // bathroom return
  [3.119, 0.996, 4.097, 1.047], // shower
  [3.085, 2.007, 4.084, 2.03],
  [3.541, 2.16, 4.05, 2.99], // pantry
  [2.496, 0.16, 2.912, 0.198], // mirror
  [2.505, 0.01, 3.492, 0.04], // pinboard
] as const;

function sampler(tiles: Tile[], floor: Plan): AirSample {
  const masks = tiles[0]?.cell.id.startsWith('rv-') ? riverMasks : courtyardMasks[floor];
  return (east, north) => {
    for (const [x0, y0, x1, y1] of masks) {
      if (east >= x0 && east <= x1 && north >= y0 && north <= y1) return null;
    }
    const tile = tiles.find(({ cell }) => contains(cell, east, north));
    if (!tile) return null;
    const { cell, centre, sw, se, ne, nw } = tile;
    // At an exact grid edge or corner require air on every side, so a
    // wall boundary is never assigned the nearest column.
    const edgeX = east === cell.west || east === cell.east;
    const edgeY = north === cell.south || north === cell.north;
    if (edgeX || edgeY) {
      const incident = tiles.filter(({ cell: c }) => c.id === cell.id && contains(c, east, north));
      if (incident.length !== (edgeX && edgeY ? 4 : 2)) return null;
    }
    // Barycentric weights of the same four triangles as the GPU.
    const x = (2 * (east - cell.west)) / (cell.east - cell.west) - 1;
    const y = (2 * (north - cell.south)) / (cell.north - cell.south) - 1;
    const side = Math.max(Math.abs(x), Math.abs(y));
    function triangle(a: Vertex, b: Vertex, along: number) {
      return (1 - side) * centre.value + ((side - along) * a.value + (side + along) * b.value) / 2;
    }
    const airC =
      Math.abs(x) > Math.abs(y)
        ? x > 0
          ? triangle(se, ne, y)
          : triangle(sw, nw, y)
        : y > 0
          ? triangle(nw, ne, x)
          : triangle(sw, se, x);
    return { id: cell.id, airC };
  };
}

// Fan each column from its centre to four shared corner estimates.
// Inverse area gives bilinear centre weights at a rectangular grid
// intersection. Renormalise over just the incident columns of this room.
function buildLayout(cells: readonly AirCell[]) {
  const tiles: Tile[] = [];
  const corners = new Map<string, Vertex>();
  const positions: number[] = [];
  const vertices: Vertex[] = [];
  const indices: number[] = [];

  function vertex(x: number, y: number): Vertex {
    positions.push(x, 0, -y);
    const point = { index: vertices.length, sources: [], value: 0 };
    vertices.push(point);
    return point;
  }

  for (const [column, cell] of cells.entries()) {
    const { west, south, east, north, id } = cell;
    const centre = vertex((west + east) / 2, (south + north) / 2);
    centre.sources.push({ column, weight: 1 });
    const weight = 1 / ((east - west) * (north - south));
    function corner(x: number, y: number) {
      const key = [id, x, y].join('/');
      const point = corners.get(key) ?? vertex(x, y);
      corners.set(key, point);
      point.sources.push({ column, weight });
      return point;
    }
    tiles.push({
      cell,
      centre,
      sw: corner(west, south),
      se: corner(east, south),
      ne: corner(east, north),
      nw: corner(west, north),
    });
  }
  for (const { sources } of vertices) {
    const total = sources.reduce((sum, item) => sum + item.weight, 0);
    for (const item of sources) item.weight /= total;
  }

  // Both floors reference the same vertices and values, including the stair.
  function plan(floor: Plan) {
    const local = tiles.filter(({ cell }) => onPlan(cell.id, floor));
    const start = indices.length;
    for (const { centre, sw, se, ne, nw } of local) {
      const c = centre.index;
      indices.push(
        c,
        sw.index,
        se.index,
        c,
        se.index,
        ne.index,
        c,
        ne.index,
        nw.index,
        c,
        nw.index,
        sw.index,
      );
    }
    return { start, count: indices.length - start, sample: sampler(local, floor) };
  }
  const plans = { ground: plan('ground'), upper: plan('upper') };
  const celsius = new BufferAttribute(new Float32Array(vertices.length), 1);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('celsius', celsius);
  geometry.setIndex(indices);
  let uploaded: Float64Array | undefined;

  function update(floor: Plan, temperatures: Float64Array) {
    const { start, count, sample } = plans[floor];
    geometry.setDrawRange(start, count);
    if (uploaded === temperatures) return sample;
    for (const point of vertices) {
      let value = 0;
      for (const { column, weight } of point.sources) {
        const reading = temperatures[column];
        if (reading === undefined) throw new RangeError('Missing air column');
        value += weight * reading;
      }
      point.value = value;
      celsius.setX(point.index, value);
    }
    celsius.needsUpdate = true;
    uploaded = temperatures;
    return sample;
  }
  return { geometry, cells, update };
}

export function createAirMap() {
  // The framebuffer and HTML legend are sRGB. Apply the same stops *after*
  // interpolating temperature, even where a triangle straddles a colour stop.
  const material = new ShaderMaterial({
    transparent: true,
    // key × 0.52 × (1 + neutral background) preserves hue and furniture
    // detail. The brightest stop is 244, so even white stays below clipping.
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: SrcColorFactor,
    blendSrcAlpha: OneFactor,
    blendDstAlpha: ZeroFactor,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      stops: { value: airStops.map(([r, g, b]) => new Vector3(r, g, b).divideScalar(255)) },
    },
    vertexShader: `
      attribute float celsius;
      varying float airC;
      void main() {
        airC = celsius;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform vec3 stops[${airStops.length}];
      varying float airC;
      void main() {
        float t = (airC - 20.) / 1.5;
        vec3 key = stops[0];
        // WebGL 1 requires constant or loop indices for uniform arrays.
        for (int i = 1; i < ${airStops.length}; i++) {
          key = mix(key, stops[i], clamp(t - float(i - 1), 0., 1.));
        }
        gl_FragColor = vec4(key * 0.52, 1.);
      }`,
  });
  const mesh = new Mesh(new BufferGeometry(), material);
  mesh.renderOrder = 0.5; // Above the furnishings and glazing, below the solid stencil cap.
  mesh.visible = false;
  let layout: ReturnType<typeof buildLayout> | undefined;

  function update(floor: Plan, field: AirField) {
    if (!layout || layout.cells !== field.cells) {
      layout = buildLayout(field.cells);
      mesh.geometry.dispose();
      mesh.geometry = layout.geometry;
    }
    mesh.visible = true;
    return layout.update(floor, field.temperatures);
  }

  function dispose() {
    mesh.geometry.dispose();
    material.dispose();
  }

  return { mesh, update, dispose };
}
