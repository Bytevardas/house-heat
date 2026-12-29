import { type BufferGeometry, type Material, Mesh, MeshStandardMaterial } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { prepareOpenings } from './openings.ts';

export async function readHouse(bytes: ArrayBuffer) {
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
      surfaces.set(material.name, material);
    }

    function surface(name: string) {
      const material = surfaces.get(name);
      if (!material) throw new Error(`Missing model material: ${name}`);
      return material;
    }

    const poseOpenings = prepareOpenings(site);
    return { site, glass: surface('Glazing'), water: surface('Pool water'), poseOpenings, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
