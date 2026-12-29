import { MathUtils, Mesh, type Object3D, Vector3 } from 'three';

type Track = '+X' | '-X' | '+Y' | '-Y';
type Opening =
  | [id: string, kind: 'open' | 'fixed' | 'hinge', spaceA: string, spaceB: string]
  | [id: string, kind: 'pocket' | 'slider', spaceA: string, spaceB: string, track: Track];

// The expected connections identify missing nodes, including openings without
// a mesh. Dimensions and travel limits come from the model.
const plan: { storey: string; rooms: string[]; openings: Opening[] }[] = [
  { storey: 'cy-site', rooms: [], openings: [] },
  {
    storey: 'cy-ground',
    rooms: ['cy-r01', 'cy-r02', 'cy-r03', 'cy-r04', 'cy-r05', 'cy-r06'],
    openings: [
      ['cy-d01', 'hinge', 'cy-r01', 'outside'],
      ['cy-d02', 'open', 'cy-r01', 'cy-r03'],
      ['cy-d03', 'open', 'cy-r01', 'cy-r02'],
      ['cy-d04', 'open', 'cy-r03', 'cy-r05'],
      ['cy-d05', 'pocket', 'cy-r01', 'cy-r04', '-Y'],
      ['cy-d08', 'slider', 'cy-r03', 'outside', '-X'],
      ['cy-a01', 'open', 'cy-r03', 'cy-r06'],
      ['cy-w02', 'fixed', 'cy-r01', 'outside'],
      ['cy-w03', 'slider', 'cy-r02', 'outside', '+X'],
      ['cy-w04', 'slider', 'cy-r02', 'outside', '-Y'],
      ['cy-w05', 'slider', 'cy-r03', 'outside', '-Y'],
      ['cy-w06', 'slider', 'cy-r03', 'outside', '-X'],
      ['cy-w07', 'fixed', 'cy-r06', 'outside'],
      ['cy-w08', 'fixed', 'cy-r05', 'outside'],
    ],
  },
  {
    storey: 'cy-upper',
    rooms: ['cy-r07', 'cy-r08', 'cy-r09', 'cy-r10', 'cy-r11'],
    openings: [
      ['cy-d06', 'pocket', 'cy-r09', 'cy-r07', '-Y'],
      ['cy-d07', 'pocket', 'cy-r07', 'cy-r08', '+X'],
      ['cy-d09', 'slider', 'cy-r07', 'cy-r11', '-X'],
      ['cy-d10', 'slider', 'cy-r09', 'cy-r10', '-Y'],
      ['cy-a02', 'open', 'cy-r06', 'cy-r09'],
      ['cy-w01', 'fixed', 'cy-r09', 'cy-r11'],
      ['cy-w09', 'slider', 'cy-r07', 'outside', '+Y'],
      ['cy-w10', 'fixed', 'cy-r08', 'outside'],
      ['cy-w11', 'slider', 'cy-r08', 'outside', '+X'],
      ['cy-w13', 'slider', 'cy-r06', 'outside', '+X'],
    ],
  },
  { storey: 'cy-roof', rooms: [], openings: [['cy-w12', 'fixed', 'cy-r07', 'outside']] },
];

const identities = ['storeyId', 'roomId', 'openingId', 'partId'] as const;

function indexHouse(site: Object3D) {
  const nodes = new Map<string, Object3D>();
  site.traverse((node) => {
    const keys = identities.filter((key) => key in node.userData);
    const [key] = keys;
    if (!key) return;
    const id: unknown = node.userData[key];
    if (keys.length > 1 || typeof id !== 'string' || !id || node instanceof Mesh) {
      throw new Error(`Invalid model identity: ${keys.join(', ')} (${id})`);
    }
    if (nodes.has(id)) throw new Error(`Duplicate ${key}: ${id}`);
    nodes.set(id, node);
  });

  function take(key: (typeof identities)[number], id: string, parent: Object3D) {
    const node = nodes.get(id);
    if (!node || node.userData[key] !== id) throw new Error(`Missing ${key}: ${id}`);
    // Most openings are grouped under an untagged shell within their storey.
    const group = node.parent;
    const shell =
      key === 'openingId' &&
      group?.parent === parent &&
      !identities.some((field) => field in group.userData);
    if (node.parent !== parent && !shell) throw new Error(`Incorrect parent for ${id}`);
    nodes.delete(id);
    return node;
  }

  function carrier(opening: Object3D, number: number) {
    const { openingId, kind } = opening.userData;
    const partId = `${openingId}-s${number}`;
    const leaf = take('partId', partId, opening);
    // Each exported leaf carries its own terminal meshes, never a fixed assembly.
    if (
      leaf.children.length !== (kind === 'slider' ? 3 : 4) ||
      !leaf.children.every((child) => child instanceof Mesh && child.children.length === 0)
    ) {
      throw new Error(`${partId}: incomplete leaf or misplaced hardware`);
    }
    return leaf;
  }

  return { take, carrier, nodes };
}

function isPositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

// Only the metadata is still in Blender coordinates. The GLB transforms
// already use Three.js axes, with north along -Z and up along +Y.
const up = new Vector3(0, 1, 0);

function hinge(leaf: Object3D) {
  const { partId, axis, swingDeg, travelM } = leaf.userData;
  if (axis !== 'Z' || swingDeg !== -90 || travelM !== undefined) {
    throw new Error(`${partId}: expected inward swingDeg -90 about Z`);
  }
  const pivotError = leaf.position.distanceTo(new Vector3(5.66, 0.464, 2.51));
  if (!Number.isFinite(pivotError) || pivotError > 0.001) {
    throw new Error(`${partId}: hinge pivot is off the east jamb`);
  }
  const angle = MathUtils.degToRad(swingDeg);
  const closed = leaf.quaternion.clone();
  return (amount: number) => {
    leaf.quaternion.setFromAxisAngle(up, angle * amount).multiply(closed);
  };
}

function slide(leaf: Object3D, width: number, track: Track) {
  const { partId, axis, travelM, swingDeg } = leaf.userData;
  if (axis !== 'X' && axis !== 'Y') throw new Error(`${partId}: expected an X or Y track`);
  if (
    !Number.isFinite(travelM) ||
    travelM === 0 ||
    Math.abs(travelM) >= width ||
    swingDeg !== undefined
  ) {
    throw new Error(`${partId}: invalid travelM for a ${width} m track`);
  }
  if (`${travelM > 0 ? '+' : '-'}${axis}` !== track) {
    throw new Error(`${partId}: expected signed track ${track}`);
  }
  const offset = axis === 'X' ? new Vector3(travelM, 0, 0) : new Vector3(0, 0, -travelM);
  const closed = leaf.position.clone();
  return (amount: number) => {
    leaf.position.copy(closed).addScaledVector(offset, amount);
  };
}

export function prepareHouse(site: Object3D) {
  const { take, carrier, nodes } = indexHouse(site);
  const storeys = new Map<string, Object3D>();
  const moves: ((amount: number) => void)[] = [];

  for (const { storey, rooms, openings } of plan) {
    const root = take('storeyId', storey, site);
    storeys.set(storey, root);
    for (const room of rooms) take('roomId', room, root);
    for (const [id, kind, spaceA, spaceB, track] of openings) {
      const opening = take('openingId', id, root);
      const data = opening.userData;
      if (data.kind !== kind || data.spaceA !== spaceA || data.spaceB !== spaceB) {
        throw new Error(`${id}: expected ${kind} from ${spaceA} to ${spaceB}`);
      }
      if (!isPositive(data.widthM) || !isPositive(data.heightM)) {
        throw new Error(`${id}: expected positive widthM and heightM`);
      }
      if (kind === 'open' || kind === 'fixed') continue;

      const first = carrier(opening, 1);
      const move = track ? slide(first, data.widthM, track) : hinge(first);
      // Pocket travel describes closing a parked leaf, never ventilation.
      if (kind === 'pocket') continue;
      moves.push(move);
      if (id !== 'cy-d08') continue;

      const second = carrier(opening, 2);
      moves.push(slide(second, data.widthM, '+X'));
      if (second.userData.travelM !== -first.userData.travelM) {
        throw new Error(`${id}: pool leaves must separate equally along X`);
      }
    }
  }
  if (nodes.size) throw new Error(`Unexpected model IDs: ${[...nodes.keys()].join(', ')}`);

  function poseOpenings(amount: number) {
    for (const move of moves) move(amount);
  }

  return { storeys, poseOpenings };
}
