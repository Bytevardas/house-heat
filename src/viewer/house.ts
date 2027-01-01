import { type BufferGeometry, DoubleSide, type Material, Mesh, MeshStandardMaterial } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { houses, type House } from '../plan.ts';
import { prepareHouse } from './openings.ts';

export async function readHouse(bytes: ArrayBuffer, design: House = houses.courtyard) {
  const { scene: site } = await new GLTFLoader().parseAsync(bytes, '');
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();

  site.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    object.castShadow = true;
    object.receiveShadow = true;
    geometries.add(object.geometry);
    const surfaces = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of surfaces) materials.add(material);
  });

  function dispose() {
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
  }

  try {
    const surfaces = new Map<string, MeshStandardMaterial>();
    for (const material of materials) {
      if (!(material instanceof MeshStandardMaterial)) {
        throw new Error(`Unsupported material: ${material.name}`);
      }
      if (!material.transparent && material.side !== DoubleSide) {
        throw new Error(`Section cuts require double-sided solids: ${material.name}`);
      }
      surfaces.set(material.name, material);
    }

    function surface(name: string) {
      const material = surfaces.get(name);
      if (!material) throw new Error(`Missing model material: ${name}`);
      return material;
    }

    return {
      ...prepareHouse(site, design),
      site,
      materials,
      glass: surface('Glazing'),
      water: surface(design.water),
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
