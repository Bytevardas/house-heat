import { type BufferGeometry, Mesh, MeshStandardMaterial } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export async function readHouse(bytes: ArrayBuffer) {
  const { scene: site } = await new GLTFLoader().parseAsync(bytes, '');
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<MeshStandardMaterial>();

  site.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    object.castShadow = true;
    object.receiveShadow = true;
    geometries.add(object.geometry);
    const surfaces = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of surfaces) {
      if (!(material instanceof MeshStandardMaterial)) {
        throw new Error(`Unsupported material on ${object.name}`);
      }
      materials.add(material);
    }
  });

  function surface(name: string) {
    const material = [...materials].find((candidate) => candidate.name === name);
    if (!material) throw new Error(`Missing model material: ${name}`);
    return material;
  }

  function dispose() {
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
  }

  return { site, glass: surface('Glazing'), water: surface('Pool water'), dispose };
}
