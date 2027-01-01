import {
  AmbientLight,
  Color,
  ColorManagement,
  DirectionalLight,
  MathUtils,
  type Material,
  LineBasicMaterial,
  MeshStandardMaterial,
  type Scene,
} from 'three';
import type { Conditions } from '../simulation/solver.ts';
import { equinoxSun } from '../day.ts';

ColorManagement.legacyMode = false;

const nightSky = new Color(0x192641);
const twilight = new Color(0xf6d8b8);
const daySky = new Color(0xe9ede9);
const noonSun = new Color(0xfff0d7);
const daytimeAmbient = new Color(0xbfcbd9);
const interiorFill = new Color(0xffe6c6);

export type Lighting = ReturnType<typeof lightingAt>;

export function lightingAt(minutes: number, conditions?: Conditions) {
  const direction = conditions
    ? { east: conditions.east, up: conditions.up, south: -conditions.north }
    : equinoxSun(minutes, 38.72);
  const strength = conditions?.weatherId ? Math.min(1, conditions.directNormal / 600) : 1;
  const day = MathUtils.smoothstep(direction.up, -0.22, 0.22);
  const highSun = MathUtils.smoothstep(direction.up, 0, 0.5);
  const sky = new Color().lerpColors(nightSky, twilight, day).lerp(daySky, highSun);
  return { direction, day, highSun, strength, sky: sky.getStyle() };
}

export function createLighting(
  scene: Scene,
  glass: MeshStandardMaterial,
  water: MeshStandardMaterial,
  materials: Material[],
  river = false,
) {
  const ambient = new AmbientLight();
  const fill = new DirectionalLight(0xccdaff);
  fill.position.set(1, 2, -1);
  fill.shadow.autoUpdate = false;
  fill.shadow.mapSize.set(1024, 1024);
  Object.assign(fill.shadow.camera, {
    left: -8,
    right: 8,
    bottom: river ? -9 : -8,
    top: river ? 9 : 8,
    far: 20,
  });
  fill.shadow.normalBias = 0.008;
  fill.shadow.bias = -0.0002;
  const sun = new DirectionalLight();
  sun.castShadow = true;
  sun.shadow.autoUpdate = false;
  sun.shadow.needsUpdate = true;
  sun.shadow.mapSize.set(2048, 2048);
  const extent = river ? 17 : 14;
  Object.assign(sun.shadow.camera, {
    left: -extent,
    right: extent,
    bottom: -extent,
    top: extent,
    near: 1,
    far: 60,
  });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.00028;
  sun.shadow.normalBias = 0.017;
  scene.add(ambient, sun, fill);

  let interior = false;
  let mapped = false;
  let daylight = 1;

  // The plan uses unclipped stair clones as well as the original materials.
  // Keep the architecture's brightness but reserve hue for temperature.
  const colours = materials
    .filter(
      (material) =>
        material instanceof MeshStandardMaterial || material instanceof LineBasicMaterial,
    )
    .map(({ color }) => ({ color, original: color.clone() }));

  function setNeutral(mapped: boolean) {
    for (const { color, original } of colours) {
      if (mapped) color.setScalar(original.r * 0.2126 + original.g * 0.7152 + original.b * 0.0722);
      else color.copy(original);
    }
  }

  function updateFill() {
    // Keep architectural shading constant under the temperature scale.
    if (mapped && fill.castShadow) {
      ambient.color.set(0xd0d0d0);
      fill.color.set(0xffffff);
      fill.intensity = 0.43;
      return;
    }
    fill.color.set(fill.castShadow ? 0xfffbf3 : 0xccdaff);
    ambient.color.set(0x303d65).lerp(daytimeAmbient, daylight);
    if (interior) ambient.color.lerp(interiorFill, 0.23);
    if (fill.castShadow) {
      fill.intensity = 0.16 + 0.15 * daylight;
      return;
    }
    fill.intensity = interior ? 0.22 : 0.18 - 0.14 * daylight;
  }

  function setView(inside: boolean, planHeight: number | null) {
    interior = inside;
    fill.castShadow = planHeight !== null;
    ambient.intensity = fill.castShadow ? 0.74 : 1;
    if (planHeight === null) {
      fill.position.set(inside ? -2 : 1, 2, -1);
    } else {
      // Only the plan light starts below the ceiling. The sun still sees the roof.
      fill.position.set(-0.05, 1, -0.12).normalize().multiplyScalar(15);
      fill.shadow.camera.near = 15 - planHeight;
      fill.shadow.camera.updateProjectionMatrix();
      fill.shadow.needsUpdate = true;
    }
    updateFill();
  }

  function refreshShadows() {
    sun.shadow.needsUpdate = true;
    fill.shadow.needsUpdate = true;
  }

  function update({ direction, day, highSun, strength }: Lighting, mapVisible: boolean) {
    if (mapped !== mapVisible) setNeutral(mapVisible);
    mapped = mapVisible;
    const { east, up, south } = direction;
    sun.position.set(east, up, south).multiplyScalar(30);
    sun.intensity = strength * MathUtils.smoothstep(up, 0, 0.32);
    sun.visible = up > 0 && !mapped;
    sun.color.set(0xff9a54).lerp(noonSun, highSun);
    sun.shadow.needsUpdate = true;
    daylight = day;
    updateFill();
    glass.emissive.set(0xffb358).multiplyScalar(mapped ? 0 : 0.85 * (1 - day));
    water.emissive.set(0x167c8c).multiplyScalar(mapped ? 0 : (river ? 0.14 : 1) * (1 - day));
  }

  function dispose() {
    sun.dispose();
    fill.dispose();
  }

  return { update, setView, refreshShadows, dispose };
}
