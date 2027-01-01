import { MathUtils, Mesh, type Object3D, Vector3 } from 'three';
import { houses, type House, type Track } from '../plan.ts';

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

// Local GLB coordinates, east/up/south. The opening parents have identity transforms.
const hinges: Record<string, { pivot: Vector3; degrees: number }> = {
  'cy-d01-s1': { pivot: new Vector3(5.66, 0.464, 2.51), degrees: -90 },
  'rv-d01-s1': { pivot: new Vector3(-0.525, 2.184, 5.35), degrees: 90 },
  'rv-d02-s1': { pivot: new Vector3(-0.425, 2.184, -5.35), degrees: -90 },
};

function hinge(leaf: Object3D) {
  const { partId, axis, swingDeg, travelM } = leaf.userData;
  const expected = hinges[partId];
  if (!expected || axis !== 'Z' || swingDeg !== expected.degrees || travelM !== undefined) {
    throw new Error(`${partId}: expected inward swingDeg about Z`);
  }
  const pivotError = leaf.position.distanceTo(expected.pivot);
  if (!Number.isFinite(pivotError) || pivotError > 0.001) {
    throw new Error(`${partId}: hinge pivot is off the jamb`);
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

export function prepareHouse(site: Object3D, design: House = houses.courtyard) {
  const { take, carrier, nodes } = indexHouse(site);
  const storeys = new Map<string, Object3D>();
  const moves: ((amount: number) => void)[] = [];

  for (const { storey, rooms, openings } of design.plan) {
    const root = take('storeyId', storey, site);
    if (storey === 'rv-ground' && root.userData.houseId !== design.id)
      throw new Error('Missing river house identity');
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
