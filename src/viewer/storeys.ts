import {
  BufferGeometry,
  EdgesGeometry,
  Float32BufferAttribute,
  LineBasicMaterial,
  LineSegments,
  type Material,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
} from 'three';
import type { HouseView } from './scene.ts';

interface MaterialOverride {
  mesh: Mesh;
  original: Mesh['material'];
  alternate: Mesh['material'];
}

export function createStoreyDisplay(storeys: ReadonlyMap<string, Object3D>) {
  const shadowOnly = new Map<number, Material>();
  const wholeStair = new Map<Material, Material>();
  const overrides = new Map<string, MaterialOverride[]>();
  const stairEdges = new LineSegments(
    new BufferGeometry(),
    new LineBasicMaterial({ color: 0x463529, transparent: true, opacity: 0.45, depthWrite: false }),
  );
  stairEdges.visible = false;

  // Hiding a mesh or changing its layers would also remove its solar shadow.
  function shadowMaterial(material: Material) {
    let replacement = shadowOnly.get(material.side);
    if (!replacement) {
      replacement = new MeshBasicMaterial({
        side: material.side,
        colorWrite: false,
        depthWrite: false,
      });
      shadowOnly.set(material.side, replacement);
    }
    return replacement;
  }

  function stairMaterial(material: Material) {
    let replacement = wholeStair.get(material);
    if (!replacement) {
      replacement = material.clone();
      wholeStair.set(material, replacement);
    }
    return replacement;
  }

  for (const [id, root] of storeys) {
    // Both flights belong to Ground and must remain uncut in either plan.
    if (id === 'rv-ground') continue;
    const stair = id === 'cy-ground';
    const group = stair ? root.children.find((child) => child.userData.roomId === 'cy-r06') : root;
    const replace = stair ? stairMaterial : shadowMaterial;
    const changes: MaterialOverride[] = [];
    group?.traverse((mesh) => {
      if (!(mesh instanceof Mesh)) return;
      const original = mesh.material;
      const alternate = Array.isArray(original) ? original.map(replace) : replace(original);
      changes.push({ mesh, original, alternate });
    });
    overrides.set(id, changes);
  }

  // Adjacent oak treads look like one surface from directly above.
  function traceStair(stair: MaterialOverride[]) {
    const points: number[] = [];
    for (const { mesh } of stair) {
      mesh.updateWorldMatrix(true, false);
      const edges = new EdgesGeometry(mesh.geometry, 45).applyMatrix4(mesh.matrixWorld);
      const positions = edges.getAttribute('position');
      for (let i = 0; i < positions.count; i++) {
        points.push(positions.getX(i), positions.getY(i), positions.getZ(i));
      }
      edges.dispose();
    }
    stairEdges.geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
    stairEdges.position.y = 0.001;
  }

  function update(mode: HouseView) {
    const plan = mode === 'ground' || mode === 'upper';
    stairEdges.visible = plan && storeys.has('cy-ground');
    for (const [id, changes] of overrides) {
      if (plan && id === 'cy-ground' && !stairEdges.geometry.hasAttribute('position')) {
        traceStair(changes);
      }
      const useAlternate =
        ((id === 'rv-site' || id === 'rv-roof') && plan) ||
        (id === 'cy-site' && mode !== 'exterior') ||
        (id === 'cy-upper' && mode === 'ground') ||
        ((id === 'cy-roof' || id === 'cy-ground') && plan);
      for (const { mesh, original, alternate } of changes) {
        mesh.material = useAlternate ? alternate : original;
      }
    }
  }

  function dispose() {
    stairEdges.geometry.dispose();
    stairEdges.material.dispose();
    for (const material of shadowOnly.values()) material.dispose();
    for (const material of wholeStair.values()) material.dispose();
  }

  const planMaterials = [...wholeStair.values(), stairEdges.material];
  return { update, dispose, stairEdges, planMaterials };
}
